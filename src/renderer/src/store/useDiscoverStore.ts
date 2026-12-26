import { create } from 'zustand'
import type { DiscoverPlaylist, DiscoverSource, DiscoverTrack, Track } from '@shared/types'
import { useAppStore } from '@renderer/store/useAppStore'
import { useImportStore } from '@renderer/store/useImportStore'
import { usePlayerStore } from '@renderer/store/usePlayerStore'
import { getOnlineApiBase } from '@renderer/services/cloudApi'

export const DISCOVER_MOODS: Array<{ id: string; label: string }> = [
  { id: 'personal', label: 'Для тебя' },
  { id: 'phonk', label: 'Phonk' },
  { id: 'slowed', label: 'Slowed' },
  { id: 'lofi', label: 'Lo-Fi' },
  { id: 'hiphop', label: 'Hip-Hop' },
  { id: 'nightcore', label: 'Nightcore' },
  { id: 'electronic', label: 'Electronic' },
  { id: 'rock', label: 'Rock' },
  { id: 'chill', label: 'Chill' }
]

function stableNegId(key: string): number {
  let h = 2166136261
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  const pos = (Math.abs(h) % 900000000) + 100000
  return -pos
}

export function toDiscoverPlayerTrack(item: DiscoverTrack): Track {
  const payload = {
    title: item.title,
    artist: item.artist,
    source_url: item.download_url,
    ym_id: item.ym_id ?? null
  }
  return {
    id: stableNegId(item.key),
    title: item.title,
    artist: item.artist,
    album: item.album,
    duration: item.duration || 0,
    file_path: null,
    cover_path: item.cover_url,
    public_cover_url: item.cover_url && item.cover_url.startsWith('https://') ? item.cover_url : null,
    source_url: `discover://${encodeURIComponent(JSON.stringify(payload))}`,
    created_at: new Date().toISOString()
  }
}

async function getBackendUrl(): Promise<string> {
  try {
    if (typeof window !== 'undefined' && window.api?.backend?.getUrl) {
      return await window.api.backend.getUrl()
    }
  } catch {
    // Fallback
  }
  return 'http://127.0.0.1:18473'
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  )
}

let searchAbort: AbortController | null = null
let searchReqId = 0
let plSearchAbort: AbortController | null = null
let plSearchReqId = 0
let waveAbort: AbortController | null = null
let waveReqId = 0
let mixesReqId = 0
let plOpenReqId = 0

async function getOnlineBase(): Promise<{ baseUrl: string; isCloud: boolean }> {
  const localUrl = await getBackendUrl()
  return getOnlineApiBase(localUrl)
}

function getLocalSeedPairs(): { seeds: Array<[string, string]>; topArtists: Array<[string, string]> } {
  const tracks = useAppStore.getState().tracks
  const seeds: Array<[string, string]> = []
  const artistMap = new Map<string, { artist: string; sampleTitle: string; count: number }>()
  for (const t of tracks) {
    const a = (t.artist || '').trim()
    const ti = (t.title || '').trim()
    if (!a || !ti || a.toLowerCase() === 'unknown artist') continue
    if (seeds.length < 3) seeds.push([a, ti])
    const key = a.toLowerCase()
    const prev = artistMap.get(key)
    if (prev) prev.count += 1
    else artistMap.set(key, { artist: a, sampleTitle: ti, count: 1 })
  }
  const topArtists = Array.from(artistMap.values())
    .sort((x, y) => y.count - x.count)
    .slice(0, 3)
    .map((x) => [x.artist, x.sampleTitle] as [string, string])
  return { seeds, topArtists }
}

interface DiscoverState {
  query: string
  source: DiscoverSource
  cloudOnline: boolean
  searchResults: DiscoverTrack[]
  searching: boolean
  searchError: string | null

  playlistSearchResults: DiscoverPlaylist[]
  playlistSearching: boolean

  chartRegion: 'ru' | 'global'
  charts: DiscoverTrack[]
  chartsLoading: boolean

  waveTracks: DiscoverTrack[]
  waveMood: string
  waveBasedOn: string[]
  waveLoading: boolean

  mixes: DiscoverPlaylist[]
  mixesLoading: boolean

  selectedPlaylist: DiscoverPlaylist | null
  selectedPlaylistLoading: boolean
  savingPlaylistIds: Record<string, boolean>

  resolvingKey: string | null
  downloadingKeys: Record<string, boolean>

  setQuery: (q: string) => void
  setSource: (source: DiscoverSource) => void
  search: (q?: string, source?: DiscoverSource) => Promise<void>
  searchPlaylists: (q?: string) => Promise<void>
  loadCharts: (region?: 'ru' | 'global') => Promise<void>
  loadWave: (mood?: string, forceRefresh?: boolean) => Promise<void>
  loadMixes: (forceRefresh?: boolean) => Promise<void>
  openPlaylist: (pl: DiscoverPlaylist) => Promise<void>
  closePlaylist: () => void
  playPlaylist: (pl: DiscoverPlaylist) => Promise<void>
  savePlaylistToLibrary: (pl: DiscoverPlaylist) => Promise<void>
  playDiscoverTrack: (
    item: DiscoverTrack,
    contextList?: DiscoverTrack[],
    contextLabel?: string
  ) => void
  downloadDiscoverTrack: (item: DiscoverTrack) => Promise<void>
  setResolvingKey: (key: string | null) => void
}

async function fetchPlaylistFullTracks(pl: DiscoverPlaylist): Promise<DiscoverTrack[]> {
  if (pl.tracks && pl.tracks.length > 0) return pl.tracks
  if (!pl.owner_uid || !pl.playlist_kind) return []
  const { baseUrl: base } = await getOnlineBase()
  const res = await fetch(
    `${base}/api/discover/playlist-tracks?owner=${encodeURIComponent(pl.owner_uid)}&kind=${encodeURIComponent(pl.playlist_kind)}`
  )
  if (!res.ok) throw new Error('Не удалось загрузить треки плейлиста')
  const data = (await res.json()) as { tracks?: DiscoverTrack[] }
  return data.tracks ?? []
}

export const useDiscoverStore = create<DiscoverState>((set, get) => ({
  query: '',
  source: 'yandex',
  cloudOnline: false,
  searchResults: [],
  searching: false,
  searchError: null,

  playlistSearchResults: [],
  playlistSearching: false,

  chartRegion: 'ru',
  charts: [],
  chartsLoading: false,

  waveTracks: [],
  waveMood: 'personal',
  waveBasedOn: [],
  waveLoading: false,

  mixes: [],
  mixesLoading: false,

  selectedPlaylist: null,
  selectedPlaylistLoading: false,
  savingPlaylistIds: {},

  resolvingKey: null,
  downloadingKeys: {},

  setQuery: (q) => {
    if (q.trim().length < 2) {
      if (searchAbort) {
        searchAbort.abort()
        searchAbort = null
      }
      if (plSearchAbort) {
        plSearchAbort.abort()
        plSearchAbort = null
      }
      searchReqId++
      plSearchReqId++
      set({
        query: q,
        searchResults: [],
        playlistSearchResults: [],
        searching: false,
        playlistSearching: false,
        searchError: null
      })
      return
    }
    set({ query: q })
  },

  setResolvingKey: (key) => set({ resolvingKey: key }),

  setSource: (source) => {
    if (searchAbort) {
      searchAbort.abort()
      searchAbort = null
    }
    searchReqId++
    set({ source, searching: false, searchError: null })
    const q = get().query.trim()
    if (q.length >= 2) {
      void get().search(q, source)
    }
  },

  search: async (qOverride, sourceOverride) => {
    const q = (qOverride ?? get().query).trim()
    const source = sourceOverride ?? get().source
    if (qOverride !== undefined) set({ query: qOverride })
    if (q.length < 2) {
      if (searchAbort) {
        searchAbort.abort()
        searchAbort = null
      }
      searchReqId++
      set({ searchResults: [], searching: false, searchError: null })
      return
    }

    if (searchAbort) searchAbort.abort()
    const ctrl = new AbortController()
    searchAbort = ctrl
    const myReqId = ++searchReqId

    set({ searching: true, searchError: null })
    try {
      const { baseUrl: base, isCloud } = await getOnlineBase()
      set({ cloudOnline: isCloud })
      const res = await fetch(
        `${base}/api/discover/search?q=${encodeURIComponent(q)}&source=${encodeURIComponent(source)}&limit=24`,
        { signal: ctrl.signal }
      )
      if (myReqId !== searchReqId) return
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { detail?: string }
        throw new Error(err.detail || 'Ошибка онлайн-поиска')
      }
      const data = (await res.json()) as { tracks?: DiscoverTrack[] }
      if (myReqId !== searchReqId) return
      set({ searchResults: data.tracks ?? [] })
    } catch (err) {
      if (isAbortError(err) || myReqId !== searchReqId) return
      set({
        searchResults: [],
        searchError: err instanceof Error ? err.message : 'Нет связи с бэкендом'
      })
    } finally {
      if (myReqId === searchReqId) {
        set({ searching: false })
        if (searchAbort === ctrl) searchAbort = null
      }
    }
  },

  searchPlaylists: async (qOverride) => {
    const q = (qOverride ?? get().query).trim()
    if (q.length < 2) {
      if (plSearchAbort) {
        plSearchAbort.abort()
        plSearchAbort = null
      }
      plSearchReqId++
      set({ playlistSearchResults: [], playlistSearching: false })
      return
    }

    if (plSearchAbort) plSearchAbort.abort()
    const ctrl = new AbortController()
    plSearchAbort = ctrl
    const myReqId = ++plSearchReqId

    set({ playlistSearching: true })
    try {
      const { baseUrl: base, isCloud } = await getOnlineBase()
      set({ cloudOnline: isCloud })
      const res = await fetch(
        `${base}/api/discover/search-playlists?q=${encodeURIComponent(q)}&limit=12`,
        { signal: ctrl.signal }
      )
      if (myReqId !== plSearchReqId) return
      if (!res.ok) throw new Error('Ошибка поиска плейлистов')
      const data = (await res.json()) as { playlists?: DiscoverPlaylist[] }
      if (myReqId !== plSearchReqId) return
      set({ playlistSearchResults: data.playlists ?? [] })
    } catch (err) {
      if (isAbortError(err) || myReqId !== plSearchReqId) return
      set({ playlistSearchResults: [] })
    } finally {
      if (myReqId === plSearchReqId) {
        set({ playlistSearching: false })
        if (plSearchAbort === ctrl) plSearchAbort = null
      }
    }
  },

  loadCharts: async (regionOverride) => {
    const region = regionOverride ?? get().chartRegion
    set({ chartRegion: region, chartsLoading: true })
    try {
      const { baseUrl: base, isCloud } = await getOnlineBase()
      set({ cloudOnline: isCloud })
      const res = await fetch(`${base}/api/discover/charts?region=${region}&limit=30`)
      if (!res.ok) throw new Error('Не удалось загрузить чарт')
      const data = (await res.json()) as { tracks?: DiscoverTrack[] }
      if (get().chartRegion === region) {
        set({ charts: data.tracks ?? [] })
      }
    } catch {
      // Keep previous list on transient failure
    } finally {
      set({ chartsLoading: false })
    }
  },

  loadWave: async (moodOverride, forceRefresh = false) => {
    const mood = moodOverride ?? get().waveMood
    const prevMood = get().waveMood

    if (waveAbort) waveAbort.abort()
    const ctrl = new AbortController()
    waveAbort = ctrl
    const myReqId = ++waveReqId

    set({
      waveMood: mood,
      waveLoading: true,
      waveBasedOn: mood !== prevMood ? [] : get().waveBasedOn
    })
    try {
      const { baseUrl: base, isCloud } = await getOnlineBase()
      set({ cloudOnline: isCloud })
      const { seeds } = isCloud && mood === 'personal' ? getLocalSeedPairs() : { seeds: [] }
      const res = await fetch(`${base}/api/discover/recommendations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mood, limit: 24, force_refresh: forceRefresh, seeds }),
        signal: ctrl.signal
      })
      if (myReqId !== waveReqId) return
      if (!res.ok) throw new Error('Не удалось загрузить рекомендации')
      const data = (await res.json()) as { tracks?: DiscoverTrack[]; based_on?: string[] }
      if (myReqId !== waveReqId) return
      set({ waveTracks: data.tracks ?? [], waveBasedOn: data.based_on ?? [] })
    } catch (err) {
      if (isAbortError(err) || myReqId !== waveReqId) return
    } finally {
      if (myReqId === waveReqId) {
        set({ waveLoading: false })
        if (waveAbort === ctrl) waveAbort = null
      }
    }
  },

  loadMixes: async (forceRefresh = false) => {
    const myReqId = ++mixesReqId
    set({ mixesLoading: true })
    try {
      const { baseUrl: base, isCloud } = await getOnlineBase()
      set({ cloudOnline: isCloud })
      let res: Response
      if (isCloud) {
        const { topArtists, seeds } = getLocalSeedPairs()
        res = await fetch(`${base}/api/discover/mixes`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ force: forceRefresh, top_artists: topArtists, seeds })
        })
      } else {
        res = await fetch(`${base}/api/discover/mixes?force=${forceRefresh ? 1 : 0}`)
      }
      if (myReqId !== mixesReqId) return
      if (!res.ok) throw new Error('Не удалось загрузить миксы')
      const data = (await res.json()) as { playlists?: DiscoverPlaylist[] }
      if (myReqId !== mixesReqId) return
      set({ mixes: data.playlists ?? [] })
    } catch {
      // Keep previous list on transient failure
    } finally {
      if (myReqId === mixesReqId) {
        set({ mixesLoading: false })
      }
    }
  },

  openPlaylist: async (pl) => {
    const myReqId = ++plOpenReqId
    set({ selectedPlaylist: pl, selectedPlaylistLoading: false })
    if (pl.tracks && pl.tracks.length > 0) return
    if (!pl.owner_uid || !pl.playlist_kind) return

    set({ selectedPlaylistLoading: true })
    try {
      const tracks = await fetchPlaylistFullTracks(pl)
      if (myReqId !== plOpenReqId) return
      const totalDur = tracks.reduce((acc, t) => acc + (t.duration || 0), 0)
      set((s) => {
        if (!s.selectedPlaylist || s.selectedPlaylist.id !== pl.id) return {}
        return {
          selectedPlaylist: {
            ...s.selectedPlaylist,
            tracks,
            track_count: tracks.length || s.selectedPlaylist.track_count,
            total_duration: totalDur || s.selectedPlaylist.total_duration
          }
        }
      })
    } catch {
      if (myReqId === plOpenReqId) {
        useAppStore.getState().showToast('Не удалось загрузить треки плейлиста', 'error')
      }
    } finally {
      if (myReqId === plOpenReqId) {
        set({ selectedPlaylistLoading: false })
      }
    }
  },

  closePlaylist: () => {
    plOpenReqId++
    set({ selectedPlaylist: null, selectedPlaylistLoading: false })
  },

  playPlaylist: async (pl) => {
    try {
      const tracks = await fetchPlaylistFullTracks(pl)
      if (tracks.length === 0) {
        useAppStore.getState().showToast('В этом плейлисте нет доступных треков', 'info')
        return
      }
      get().playDiscoverTrack(tracks[0], tracks, pl.title)
    } catch {
      useAppStore.getState().showToast('Не удалось запустить плейлист', 'error')
    }
  },

  savePlaylistToLibrary: async (pl) => {
    if (get().savingPlaylistIds[pl.id]) return
    set((s) => ({ savingPlaylistIds: { ...s.savingPlaylistIds, [pl.id]: true } }))
    try {
      const tracks = await fetchPlaylistFullTracks(pl)
      if (tracks.length === 0) {
        useAppStore.getState().showToast('В плейлисте нет треков для сохранения', 'info')
        return
      }
      const base = await getBackendUrl()
      const res = await fetch(`${base}/api/discover/save-playlist`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: pl.title,
          cover_url: pl.covers[0] ?? null,
          source_url: pl.source_url ?? null,
          tracks
        })
      })
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { detail?: string }
        throw new Error(err.detail || 'Не удалось сохранить плейлист')
      }
      const data = (await res.json()) as {
        queued_count?: number
        existing_count?: number
        total?: number
      }
      await useAppStore.getState().refreshPlaylists()
      const queued = data.queued_count ?? 0
      const existing = data.existing_count ?? 0
      const extra = existing > 0 ? ` (${existing} уже было в библиотеке)` : ''
      useAppStore
        .getState()
        .showToast(`Плейлист «${pl.title}» создан: скачивается ${queued} треков${extra}`, 'success')
    } catch (err) {
      useAppStore
        .getState()
        .showToast(err instanceof Error ? err.message : 'Ошибка сохранения плейлиста', 'error')
    } finally {
      set((s) => {
        const next = { ...s.savingPlaylistIds }
        delete next[pl.id]
        return { savingPlaylistIds: next }
      })
    }
  },

  playDiscoverTrack: (item, contextList, contextLabel = 'Обзор') => {
    const targetTrack = toDiscoverPlayerTrack(item)
    const queue =
      contextList && contextList.length > 0
        ? contextList.map(toDiscoverPlayerTrack)
        : [targetTrack]
    set({ resolvingKey: item.key })
    usePlayerStore.getState().playTrack(targetTrack, queue, contextLabel)
  },

  downloadDiscoverTrack: async (item) => {
    if (get().downloadingKeys[item.key]) return
    set((s) => ({ downloadingKeys: { ...s.downloadingKeys, [item.key]: true } }))
    try {
      await useImportStore.getState().importUrl(item.download_url)
      useAppStore
        .getState()
        .showToast(`Добавлено в очередь загрузки: «${item.title}»`, 'success')
    } catch {
      useAppStore.getState().showToast('Не удалось поставить трек в загрузку', 'error')
    } finally {
      set((s) => {
        const next = { ...s.downloadingKeys }
        delete next[item.key]
        return { downloadingKeys: next }
      })
    }
  }
}))
