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

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 15000
): Promise<Response> {
  const ctrl = new AbortController()
  const onExtAbort = (): void => ctrl.abort()
  if (init.signal) {
    if (init.signal.aborted) ctrl.abort()
    else init.signal.addEventListener('abort', onExtAbort, { once: true })
  }
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    return await fetch(url, { ...init, signal: ctrl.signal })
  } finally {
    clearTimeout(timer)
    if (init.signal) init.signal.removeEventListener('abort', onExtAbort)
  }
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

const DISLIKES_STORAGE_KEY = 'soundlex.discoverDislikes'

interface DislikeStore {
  keys: string[]
  artists: string[]
}

function readStoredDislikes(): DislikeStore {
  try {
    if (typeof localStorage === 'undefined') return { keys: [], artists: [] }
    const raw = localStorage.getItem(DISLIKES_STORAGE_KEY)
    if (!raw) return { keys: [], artists: [] }
    const parsed = JSON.parse(raw) as Partial<DislikeStore>
    return {
      keys: Array.isArray(parsed.keys) ? parsed.keys.filter((x) => typeof x === 'string') : [],
      artists: Array.isArray(parsed.artists) ? parsed.artists.filter((x) => typeof x === 'string') : []
    }
  } catch {
    return { keys: [], artists: [] }
  }
}

function writeStoredDislikes(data: DislikeStore): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(DISLIKES_STORAGE_KEY, JSON.stringify(data))
    }
  } catch {
    // Ignore storage errors
  }
}

function normArtist(s: string): string {
  return (s || '').split(',')[0].toLowerCase().replace(/ё/g, 'е').trim().replace(/\s+/g, ' ')
}

interface TasteProfilePayload {
  seeds: Array<[string, string]>
  top_artists: Array<[string, string]>
  dominant_mode: string
  time_bucket: string
}

async function fetchLocalTasteProfile(): Promise<TasteProfilePayload> {
  const fallback = getLocalSeedPairs()
  const hour = new Date().getHours()
  const timeBucket = hour >= 5 && hour <= 11 ? 'morning' : hour >= 12 && hour <= 17 ? 'day' : hour >= 18 && hour <= 22 ? 'evening' : 'night'
  try {
    const localUrl = await getBackendUrl()
    const res = await fetch(`${localUrl}/api/discover/taste-profile`)
    if (res.ok) {
      const data = (await res.json()) as Partial<TasteProfilePayload>
      return {
        seeds: Array.isArray(data.seeds) && data.seeds.length > 0 ? data.seeds : fallback.seeds,
        top_artists:
          Array.isArray(data.top_artists) && data.top_artists.length > 0
            ? data.top_artists
            : fallback.topArtists,
        dominant_mode: data.dominant_mode || 'Normal',
        time_bucket: data.time_bucket || timeBucket
      }
    }
  } catch {
    // Fallback to in-memory library seeds
  }
  return {
    seeds: fallback.seeds,
    top_artists: fallback.topArtists,
    dominant_mode: 'Normal',
    time_bucket: timeBucket
  }
}

interface DiscoverState {
  query: string
  source: DiscoverSource
  cloudOnline: boolean
  dislikedKeys: string[]
  dislikedArtists: string[]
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
  refreshingMixIds: Record<string, boolean>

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
  refreshMix: (pl: DiscoverPlaylist) => Promise<void>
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
  dislikeTrack: (item: DiscoverTrack) => void
  dislikeArtist: (artist: string) => void
  clearDislikes: () => void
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
  dislikedKeys: readStoredDislikes().keys,
  dislikedArtists: readStoredDislikes().artists,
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
  refreshingMixIds: {},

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
    if (qOverride !== undefined && qOverride.trim() !== get().query.trim()) {
      set({ query: qOverride })
    }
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
      const res = await fetchWithTimeout(
        `${base}/api/discover/search?q=${encodeURIComponent(q)}&source=${encodeURIComponent(source)}&limit=24`,
        { signal: ctrl.signal },
        14000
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
      const res = await fetchWithTimeout(`${base}/api/discover/charts?region=${region}&limit=30`, {}, 14000)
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
      const taste = await fetchLocalTasteProfile()
      const res = await fetchWithTimeout(`${base}/api/discover/recommendations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mood,
          limit: 24,
          force_refresh: forceRefresh,
          seeds: mood === 'personal' ? taste.seeds : [],
          disliked_keys: get().dislikedKeys,
          disliked_artists: get().dislikedArtists
        }),
        signal: ctrl.signal
      }, 16000)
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
      const taste = await fetchLocalTasteProfile()
      const res = await fetchWithTimeout(`${base}/api/discover/mixes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          force: forceRefresh,
          top_artists: taste.top_artists,
          seeds: taste.seeds,
          dominant_mode: taste.dominant_mode,
          time_bucket: taste.time_bucket,
          disliked_keys: get().dislikedKeys,
          disliked_artists: get().dislikedArtists
        })
      }, 16000)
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

  refreshMix: async (pl) => {
    if (get().refreshingMixIds[pl.id]) return
    set((s) => ({ refreshingMixIds: { ...s.refreshingMixIds, [pl.id]: true } }))
    try {
      const { baseUrl: base, isCloud } = await getOnlineBase()
      if (isCloud !== get().cloudOnline) set({ cloudOnline: isCloud })
      const excludeKeys = (pl.tracks ?? []).map((t) => t.key).filter(Boolean)
      const res = await fetchWithTimeout(`${base}/api/discover/refresh-mix`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mix_id: pl.id,
          title: pl.title,
          tag: pl.tag ?? 'Микс',
          kind: pl.kind ?? 'mood',
          exclude_keys: excludeKeys,
          disliked_keys: get().dislikedKeys,
          disliked_artists: get().dislikedArtists
        })
      }, 16000)
      if (!res.ok) throw new Error('Не удалось подобрать другие треки')
      const data = (await res.json()) as { playlist?: DiscoverPlaylist }
      const updated = data.playlist
      if (!updated || !updated.tracks || updated.tracks.length === 0) {
        useAppStore.getState().showToast('Не удалось подобрать другие треки', 'info')
        return
      }
      set((s) => ({
        mixes: s.mixes.map((m) => (m.id === pl.id ? { ...updated, id: pl.id } : m)),
        selectedPlaylist:
          s.selectedPlaylist && s.selectedPlaylist.id === pl.id
            ? { ...updated, id: pl.id }
            : s.selectedPlaylist
      }))
      useAppStore.getState().showToast(`Подобраны новые треки для «${pl.title}»`, 'success')
    } catch (err) {
      useAppStore
        .getState()
        .showToast(
          err instanceof Error ? err.message : 'Ошибка обновления подборки',
          'error'
        )
    } finally {
      set((s) => {
        const next = { ...s.refreshingMixIds }
        delete next[pl.id]
        return { refreshingMixIds: next }
      })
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

  dislikeTrack: (item) => {
    const prev = get().dislikedKeys
    const nextKeys = prev.includes(item.key) ? prev : [...prev, item.key]
    writeStoredDislikes({ keys: nextKeys, artists: get().dislikedArtists })
    const keep = (t: DiscoverTrack): boolean => t.key !== item.key
    set((s) => ({
      dislikedKeys: nextKeys,
      waveTracks: s.waveTracks.filter(keep),
      charts: s.charts.filter(keep),
      mixes: s.mixes.map((pl) => {
        const nextTr = (pl.tracks ?? []).filter(keep)
        return { ...pl, tracks: nextTr, track_count: nextTr.length }
      }),
      selectedPlaylist: s.selectedPlaylist
        ? {
            ...s.selectedPlaylist,
            tracks: (s.selectedPlaylist.tracks ?? []).filter(keep),
            track_count: (s.selectedPlaylist.tracks ?? []).filter(keep).length
          }
        : null
    }))
    useAppStore.getState().showToast(`«${item.title}» скрыт из рекомендаций`, 'info')
  },

  dislikeArtist: (artist) => {
    const clean = normArtist(artist)
    if (!clean) return
    const prev = get().dislikedArtists
    const nextArtists = prev.includes(clean) ? prev : [...prev, clean]
    writeStoredDislikes({ keys: get().dislikedKeys, artists: nextArtists })
    const keep = (t: DiscoverTrack): boolean => normArtist(t.artist) !== clean
    set((s) => ({
      dislikedArtists: nextArtists,
      waveTracks: s.waveTracks.filter(keep),
      charts: s.charts.filter(keep),
      mixes: s.mixes.map((pl) => {
        const nextTr = (pl.tracks ?? []).filter(keep)
        return { ...pl, tracks: nextTr, track_count: nextTr.length }
      })
    }))
    useAppStore.getState().showToast(`Исполнитель «${artist}» скрыт из рекомендаций`, 'info')
  },

  clearDislikes: () => {
    writeStoredDislikes({ keys: [], artists: [] })
    set({ dislikedKeys: [], dislikedArtists: [] })
    useAppStore.getState().showToast('Список скрытых треков очищен', 'success')
    void get().loadWave(get().waveMood, true)
    void get().loadMixes(true)
  },

  downloadDiscoverTrack: async (item) => {
    if (get().downloadingKeys[item.key]) return
    set((s) => ({ downloadingKeys: { ...s.downloadingKeys, [item.key]: true } }))
    try {
      const backendUrl = useImportStore.getState().backendUrl
      const res = await fetchWithTimeout(`${backendUrl}/api/discover/download-track`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: item.title,
          artist: item.artist,
          album: item.album,
          duration: item.duration,
          cover_url: item.cover_url,
          download_url: item.download_url,
          ym_id: item.ym_id
        })
      })
      if (!res.ok) {
        let msg = 'Не удалось поставить трек в загрузку'
        try {
          const errData = (await res.json()) as { detail?: string }
          if (errData?.detail) msg = errData.detail
        } catch {
          // ignore
        }
        throw new Error(msg)
      }
      const data = (await res.json()) as { status?: string }
      if (data.status === 'exists') {
        useAppStore.getState().showToast(`«${item.title}» уже в медиатеке`, 'info')
      } else {
        useAppStore
          .getState()
          .showToast(`Добавлено в очередь загрузки: «${item.title}»`, 'success')
      }
    } catch (err) {
      useAppStore
        .getState()
        .showToast(
          err instanceof Error && err.message ? err.message : 'Не удалось поставить трек в загрузку',
          'error'
        )
    } finally {
      set((s) => {
        const next = { ...s.downloadingKeys }
        delete next[item.key]
        return { downloadingKeys: next }
      })
    }
  }
}))
