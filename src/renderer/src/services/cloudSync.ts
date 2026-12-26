import type { Track } from '@shared/types'
import { supabase } from '@renderer/services/supabase'
import { useAppStore } from '@renderer/store/useAppStore'

export interface SyncTrackItem {
  key: string
  title: string
  artist: string
  album: string
  duration: number
  cover_url: string | null
  download_url: string | null
  source: string
  ym_id?: string | null
}

export interface SyncPlaylistItem {
  id: string
  name: string
  createdAt: string
  tracks: SyncTrackItem[]
}

export interface CloudSyncPayload {
  updated_at: string
  library?: SyncTrackItem[]
  favorites: SyncTrackItem[]
  playlists: SyncPlaylistItem[]
  seeds: Array<[string, string]>
}

const MAX_SYNC_LIBRARY = 120
const MAX_SYNC_FAV = 80
const MAX_SYNC_PLAYLISTS = 15
const MAX_SYNC_PLAYLIST_TRACKS = 40
const MAX_SYNC_SEEDS = 6

function toSyncTrack(t: Track): SyncTrackItem {
  const sourceUrl = t.source_url || null
  const key = sourceUrl || `pc:${(t.artist || '').toLowerCase()}:${(t.title || '').toLowerCase()}`
  return {
    key,
    title: String(t.title || '').slice(0, 140),
    artist: String(t.artist || '').slice(0, 120),
    album: String(t.album || '').slice(0, 100),
    duration: Number(t.duration || 0),
    cover_url:
      t.public_cover_url && t.public_cover_url.startsWith('http')
        ? String(t.public_cover_url).slice(0, 400)
        : null,
    download_url: sourceUrl ? String(sourceUrl).slice(0, 400) : null,
    source: sourceUrl ? 'url' : 'pc',
    ym_id: null
  }
}

function sanitizeSyncTrack(t: SyncTrackItem): SyncTrackItem {
  return {
    key: String(t.key || `${t.source || 'url'}:${t.artist}:${t.title}`),
    title: String(t.title || '').slice(0, 140),
    artist: String(t.artist || '').slice(0, 120),
    album: String(t.album || '').slice(0, 100),
    duration: Number(t.duration || 0),
    cover_url: t.cover_url && t.cover_url.startsWith('http') ? String(t.cover_url).slice(0, 400) : null,
    download_url: t.download_url ? String(t.download_url).slice(0, 400) : null,
    source: String(t.source || 'url'),
    ym_id: t.ym_id ? String(t.ym_id) : null
  }
}

function mergeTracksByKey(
  primary: SyncTrackItem[],
  secondary: SyncTrackItem[],
  max: number
): SyncTrackItem[] {
  const seen = new Set<string>()
  const out: SyncTrackItem[] = []
  for (const t of [...primary, ...secondary]) {
    if (!t || !t.title) continue
    const ct = sanitizeSyncTrack(t)
    if (seen.has(ct.key)) continue
    seen.add(ct.key)
    out.push(ct)
    if (out.length >= max) break
  }
  return out
}

function mergePlaylists(local: SyncPlaylistItem[], remote: SyncPlaylistItem[]): SyncPlaylistItem[] {
  const byName = new Map<string, SyncPlaylistItem>()
  const norm = (s: string): string => (s || '').trim().toLowerCase()

  for (const pl of remote) {
    if (!pl || !pl.name) continue
    byName.set(norm(pl.name) || pl.id, {
      id: pl.id || `pl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: pl.name.trim(),
      createdAt: pl.createdAt || new Date().toISOString(),
      tracks: mergeTracksByKey(pl.tracks ?? [], [], MAX_SYNC_PLAYLIST_TRACKS)
    })
  }
  for (const pl of local) {
    if (!pl || !pl.name) continue
    const k = norm(pl.name) || pl.id
    const existing = byName.get(k)
    if (existing) {
      existing.tracks = mergeTracksByKey(pl.tracks ?? [], existing.tracks, MAX_SYNC_PLAYLIST_TRACKS)
    } else {
      byName.set(k, {
        id: pl.id,
        name: pl.name.trim(),
        createdAt: pl.createdAt || new Date().toISOString(),
        tracks: mergeTracksByKey(pl.tracks ?? [], [], MAX_SYNC_PLAYLIST_TRACKS)
      })
    }
  }
  return Array.from(byName.values()).slice(0, MAX_SYNC_PLAYLISTS)
}

export async function syncLibraryWithCloud(): Promise<{
  ok: boolean
  updatedAt?: string
  libraryCount?: number
  favoritesCount?: number
  playlistsCount?: number
  reason?: string
}> {
  try {
    const { data: userRes, error: userErr } = await supabase.auth.getUser()
    if (userErr || !userRes.user) {
      return { ok: false, reason: 'not_logged_in' }
    }

    const remote = (userRes.user.user_metadata?.soundlex_sync ??
      null) as Partial<CloudSyncPayload> | null

    const appState = useAppStore.getState()
    // Guard against startup race where useSocialStore initializes before useAppStore.initialize()
    let allTracks = appState.tracks
    let allPlaylists = appState.playlists
    if (allTracks.length === 0) {
      try {
        allTracks = await window.api.tracks.getAll()
      } catch {
        allTracks = []
      }
    }
    if (allPlaylists.length === 0) {
      try {
        allPlaylists = await window.api.playlists.getAll()
      } catch {
        allPlaylists = []
      }
    }

    const localLibrary = allTracks.slice(0, MAX_SYNC_LIBRARY).map(toSyncTrack)
    const favTracks = allTracks.filter((t) => t.is_favorite === 1)
    const localFavs = favTracks.slice(0, MAX_SYNC_FAV).map(toSyncTrack)

    const localPlaylists: SyncPlaylistItem[] = []
    for (const pl of allPlaylists.slice(0, MAX_SYNC_PLAYLISTS)) {
      let plTracks: Track[] = []
      try {
        plTracks = await window.api.playlists.getTracks(pl.id)
      } catch {
        plTracks = []
      }
      localPlaylists.push({
        id: `pc-pl-${pl.id}`,
        name: pl.name,
        createdAt: pl.created_at || new Date().toISOString(),
        tracks: plTracks.slice(0, MAX_SYNC_PLAYLIST_TRACKS).map(toSyncTrack)
      })
    }

    // Derive seeds from favorites + recent tracks
    const sortedForTaste = [...favTracks, ...allTracks]
    const seenSeed = new Set<string>()
    const seeds: Array<[string, string]> = []
    for (const t of sortedForTaste) {
      const a = (t.artist || '').trim()
      const ti = (t.title || '').trim()
      if (!a || !ti || a.toLowerCase() === 'unknown artist') continue
      const k = `${a.toLowerCase()}::${ti.toLowerCase()}`
      if (seenSeed.has(k)) continue
      seenSeed.add(k)
      seeds.push([a, ti])
      if (seeds.length >= MAX_SYNC_SEEDS) break
    }
    if (seeds.length < MAX_SYNC_SEEDS && Array.isArray(remote?.seeds)) {
      for (const s of remote.seeds) {
        if (!Array.isArray(s) || s.length < 2) continue
        const a = String(s[0] || '').trim()
        const ti = String(s[1] || '').trim()
        if (!a || !ti) continue
        const k = `${a.toLowerCase()}::${ti.toLowerCase()}`
        if (seenSeed.has(k)) continue
        seenSeed.add(k)
        seeds.push([a, ti])
        if (seeds.length >= MAX_SYNC_SEEDS) break
      }
    }

    const mergedFavorites = mergeTracksByKey(
      localFavs,
      Array.isArray(remote?.favorites) ? remote.favorites : [],
      MAX_SYNC_FAV
    )
    const mergedPlaylists = mergePlaylists(
      localPlaylists,
      Array.isArray(remote?.playlists) ? remote.playlists : []
    )

    // Ensure any brand-new Android playlists exist on PC too (empty shell or with URL tracks later)
    const existingPlNames = new Set(appState.playlists.map((p) => p.name.trim().toLowerCase()))
    let createdAny = false
    for (const rpl of Array.isArray(remote?.playlists) ? remote.playlists : []) {
      const rname = (rpl?.name || '').trim()
      if (!rname || existingPlNames.has(rname.toLowerCase())) continue
      try {
        await appState.createPlaylist(rname)
        existingPlNames.add(rname.toLowerCase())
        createdAny = true
      } catch {
        // Non-fatal
      }
    }
    if (createdAny) {
      await appState.refreshPlaylists()
    }

    const payload: CloudSyncPayload = {
      updated_at: new Date().toISOString(),
      library: localLibrary,
      favorites: mergedFavorites,
      playlists: mergedPlaylists,
      seeds
    }

    const { error: updErr } = await supabase.auth.updateUser({
      data: { soundlex_sync: payload }
    })
    if (updErr) {
      return { ok: false, reason: updErr.message }
    }

    return {
      ok: true,
      updatedAt: payload.updated_at,
      libraryCount: localLibrary.length,
      favoritesCount: mergedFavorites.length,
      playlistsCount: mergedPlaylists.length
    }
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : 'sync_error' }
  }
}
