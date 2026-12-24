import { create } from 'zustand'
import type { DiscoverSource, DiscoverTrack, Track } from '@shared/types'
import { useAppStore } from '@renderer/store/useAppStore'
import { useImportStore } from '@renderer/store/useImportStore'
import { usePlayerStore } from '@renderer/store/usePlayerStore'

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

interface DiscoverState {
  query: string
  source: DiscoverSource
  searchResults: DiscoverTrack[]
  searching: boolean
  searchError: string | null

  chartRegion: 'ru' | 'global'
  charts: DiscoverTrack[]
  chartsLoading: boolean

  waveTracks: DiscoverTrack[]
  waveMood: string
  waveBasedOn: string[]
  waveLoading: boolean

  resolvingKey: string | null
  downloadingKeys: Record<string, boolean>

  setQuery: (q: string) => void
  setSource: (source: DiscoverSource) => void
  search: (q?: string, source?: DiscoverSource) => Promise<void>
  loadCharts: (region?: 'ru' | 'global') => Promise<void>
  loadWave: (mood?: string) => Promise<void>
  playDiscoverTrack: (
    item: DiscoverTrack,
    contextList?: DiscoverTrack[],
    contextLabel?: string
  ) => void
  downloadDiscoverTrack: (item: DiscoverTrack) => Promise<void>
  setResolvingKey: (key: string | null) => void
}

export const useDiscoverStore = create<DiscoverState>((set, get) => ({
  query: '',
  source: 'yandex',
  searchResults: [],
  searching: false,
  searchError: null,

  chartRegion: 'ru',
  charts: [],
  chartsLoading: false,

  waveTracks: [],
  waveMood: 'personal',
  waveBasedOn: [],
  waveLoading: false,

  resolvingKey: null,
  downloadingKeys: {},

  setQuery: (q) => set({ query: q }),
  setResolvingKey: (key) => set({ resolvingKey: key }),

  setSource: (source) => {
    set({ source })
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
      set({ searchResults: [], searching: false, searchError: null })
      return
    }
    set({ searching: true, searchError: null })
    try {
      const base = await getBackendUrl()
      const res = await fetch(
        `${base}/api/discover/search?q=${encodeURIComponent(q)}&source=${encodeURIComponent(source)}&limit=24`
      )
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { detail?: string }
        throw new Error(err.detail || 'Ошибка онлайн-поиска')
      }
      const data = (await res.json()) as { tracks?: DiscoverTrack[] }
      // Ignore stale search if query changed while loading
      if (get().query.trim() === q && get().source === source) {
        set({ searchResults: data.tracks ?? [] })
      }
    } catch (err) {
      set({ searchError: err instanceof Error ? err.message : 'Нет связи с бэкендом' })
    } finally {
      set({ searching: false })
    }
  },

  loadCharts: async (regionOverride) => {
    const region = regionOverride ?? get().chartRegion
    set({ chartRegion: region, chartsLoading: true })
    try {
      const base = await getBackendUrl()
      const res = await fetch(`${base}/api/discover/charts?region=${region}&limit=30`)
      if (!res.ok) throw new Error('Не удалось загрузить чарт')
      const data = (await res.json()) as { tracks?: DiscoverTrack[] }
      set({ charts: data.tracks ?? [] })
    } catch {
      // Keep previous list on transient failure
    } finally {
      set({ chartsLoading: false })
    }
  },

  loadWave: async (moodOverride) => {
    const mood = moodOverride ?? get().waveMood
    set({ waveMood: mood, waveLoading: true })
    try {
      const base = await getBackendUrl()
      const res = await fetch(`${base}/api/discover/recommendations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mood, limit: 24 })
      })
      if (!res.ok) throw new Error('Не удалось загрузить рекомендации')
      const data = (await res.json()) as { tracks?: DiscoverTrack[]; based_on?: string[] }
      set({ waveTracks: data.tracks ?? [], waveBasedOn: data.based_on ?? [] })
    } catch {
      // Keep previous list
    } finally {
      set({ waveLoading: false })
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
