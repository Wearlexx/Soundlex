import { create } from 'zustand'
import type { AddUrlTrackInput, AppInfo, Playlist, Track } from '@shared/types'
import { usePlayerStore } from '@renderer/store/usePlayerStore'

export type ActiveView =
  | 'home'
  | 'favorites'
  | 'tracks'
  | 'import-url'
  | 'wrapped'
  | 'settings'
  | 'playlist'

export interface ToastMessage {
  id: number
  message: string
  type: 'success' | 'info' | 'error'
}

interface AppState {
  tracks: Track[]
  playlists: Playlist[]
  playlistTracks: Track[]
  activeView: ActiveView
  selectedPlaylistId: number | null
  searchQuery: string
  isMaximized: boolean
  isImporting: boolean
  toast: ToastMessage | null
  toasts: ToastMessage[]
  appInfo: AppInfo | null

  initialize: () => Promise<void>
  refreshTracks: () => Promise<void>
  refreshPlaylists: () => Promise<void>
  importFiles: () => Promise<void>
  importFolder: () => Promise<void>
  importDroppedPaths: (paths: string[]) => Promise<void>
  addTrackFromUrl: (input: AddUrlTrackInput) => Promise<Track>
  deleteTrack: (id: number) => Promise<void>
  toggleTrackFavorite: (id: number) => Promise<void>
  createPlaylist: (name: string) => Promise<Playlist>
  deletePlaylist: (id: number) => Promise<void>
  setActiveView: (view: Exclude<ActiveView, 'playlist'>) => void
  selectPlaylist: (playlistId: number) => Promise<void>
  addTrackToPlaylist: (playlistId: number, trackId: number) => Promise<void>
  removeTrackFromPlaylist: (playlistId: number, trackId: number) => Promise<void>
  setPlaylistAutoSync: (playlistId: number, autoSync: boolean) => Promise<void>
  setSearchQuery: (query: string) => Promise<void>
  setIsMaximized: (maximized: boolean) => void
  showToast: (message: string, type?: ToastMessage['type']) => void
  dismissToast: (id: number) => void
  clearToast: () => void
}

const toastTimers = new Map<number, ReturnType<typeof setTimeout>>()
let nextToastSeq = 1

async function triggerBackendLoudnessScan(): Promise<void> {
  try {
    const baseUrl =
      typeof window !== 'undefined' && window.api?.backend?.getUrl
        ? await window.api.backend.getUrl()
        : 'http://127.0.0.1:18473'
    void fetch(`${baseUrl}/api/loudness/analyze`, { method: 'POST' }).catch(() => {
      // Ignore if backend is offline
    })
    void fetch(`${baseUrl}/api/waveform/analyze`, { method: 'POST' }).catch(() => {
      // Ignore if backend is offline
    })
  } catch {
    // Ignore errors
  }
}

export const useAppStore = create<AppState>((set, get) => ({
  tracks: [],
  playlists: [],
  playlistTracks: [],
  activeView: 'home',
  selectedPlaylistId: null,
  searchQuery: '',
  isMaximized: false,
  isImporting: false,
  toast: null,
  toasts: [],
  appInfo: null,

  showToast: (message, type = 'info') => {
    const id = Date.now() * 100 + (nextToastSeq++ % 100)
    const entry: ToastMessage = { id, message, type }
    set((state) => {
      const next = [...state.toasts.slice(-2), entry]
      return { toasts: next, toast: next[next.length - 1] ?? null }
    })
    const timer = setTimeout(() => {
      get().dismissToast(id)
    }, type === 'error' ? 5000 : 3500)
    toastTimers.set(id, timer)
  },

  dismissToast: (id) => {
    const timer = toastTimers.get(id)
    if (timer) {
      clearTimeout(timer)
      toastTimers.delete(id)
    }
    set((state) => {
      const next = state.toasts.filter((t) => t.id !== id)
      return { toasts: next, toast: next[next.length - 1] ?? null }
    })
  },

  clearToast: () => {
    for (const timer of toastTimers.values()) clearTimeout(timer)
    toastTimers.clear()
    set({ toasts: [], toast: null })
  },

  initialize: async () => {
    const [tracks, playlists, isMaximized, appInfo] = await Promise.all([
      window.api.tracks.getAll(),
      window.api.playlists.getAll(),
      window.api.window.isMaximized(),
      window.api.app.getInfo()
    ])
    set({ tracks, playlists, isMaximized, appInfo })
  },

  refreshTracks: async () => {
    const query = get().searchQuery.trim()
    const tracks = query
      ? await window.api.tracks.search(query)
      : await window.api.tracks.getAll()
    set({ tracks })
  },

  refreshPlaylists: async () => {
    const playlists = await window.api.playlists.getAll()
    set({ playlists })
  },

  importFiles: async () => {
    if (get().isImporting) return
    set({ isImporting: true })
    try {
      const result = await window.api.tracks.importFiles()
      const query = get().searchQuery.trim()
      if (query) {
        const filtered = await window.api.tracks.search(query)
        set({ tracks: filtered })
      } else {
        set({ tracks: result.tracks })
      }
      await get().refreshPlaylists()
      if (result.importedCount > 0) {
        get().showToast(`Импортировано треков: ${result.importedCount}`, 'success')
        void triggerBackendLoudnessScan()
      }
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : 'Ошибка импорта файлов', 'error')
    } finally {
      set({ isImporting: false })
    }
  },

  importFolder: async () => {
    if (get().isImporting) return
    set({ isImporting: true })
    try {
      const result = await window.api.tracks.importFolder()
      const query = get().searchQuery.trim()
      if (query) {
        const filtered = await window.api.tracks.search(query)
        set({ tracks: filtered })
      } else {
        set({ tracks: result.tracks })
      }
      await get().refreshPlaylists()
      if (result.importedCount > 0) {
        get().showToast(`Добавлено из папки: ${result.importedCount}`, 'success')
        void triggerBackendLoudnessScan()
      } else {
        get().showToast('Поддерживаемые аудиофайлы в папке не найдены', 'info')
      }
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : 'Ошибка импорта папки', 'error')
    } finally {
      set({ isImporting: false })
    }
  },

  importDroppedPaths: async (paths) => {
    if (paths.length === 0 || get().isImporting) return
    set({ isImporting: true })
    try {
      const result = await window.api.tracks.importPaths(paths)
      const query = get().searchQuery.trim()
      if (query) {
        const filtered = await window.api.tracks.search(query)
        set({ tracks: filtered })
      } else {
        set({ tracks: result.tracks })
      }
      await get().refreshPlaylists()
      if (result.importedCount > 0) {
        get().showToast(`Добавлено треков: ${result.importedCount}`, 'success')
        void triggerBackendLoudnessScan()
      } else {
        get().showToast('Не найдено файлов MP3, FLAC, WAV, M4A, OGG', 'info')
      }
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : 'Ошибка импорта перетаскиванием', 'error')
    } finally {
      set({ isImporting: false })
    }
  },

  addTrackFromUrl: async (input) => {
    const track = await window.api.tracks.addFromUrl(input)
    await get().refreshTracks()
    get().showToast(`Трек «${track.title}» добавлен по ссылке`, 'success')
    return track
  },

  deleteTrack: async (id) => {
    await window.api.tracks.delete(id)
    const allTracks = await window.api.tracks.getAll()
    usePlayerStore.getState().syncQueueWithLibrary(allTracks)

    const query = get().searchQuery.trim()
    set({ tracks: query ? await window.api.tracks.search(query) : allTracks })
    await get().refreshPlaylists()

    const { selectedPlaylistId } = get()
    if (selectedPlaylistId !== null) {
      const playlistTracks = await window.api.playlists.getTracks(selectedPlaylistId)
      set({ playlistTracks })
    }
    get().showToast('Трек удалён из медиатеки', 'info')
  },

  toggleTrackFavorite: async (id) => {
    const updated = await window.api.tracks.toggleFavorite(id)
    if (!updated) return
    set((state) => ({
      tracks: state.tracks.map((t) => (t.id === updated.id ? updated : t)),
      playlistTracks: state.playlistTracks.map((t) => (t.id === updated.id ? updated : t))
    }))
    usePlayerStore.setState((ps) => ({
      currentTrack: ps.currentTrack?.id === updated.id ? updated : ps.currentTrack,
      queue: ps.queue.map((t) => (t.id === updated.id ? updated : t))
    }))
    get().showToast(
      updated.is_favorite ? `«${updated.title}» добавлен в избранное` : `«${updated.title}» убран из избранного`,
      'info'
    )
  },

  createPlaylist: async (name) => {
    const created = await window.api.playlists.create(name)
    await get().refreshPlaylists()
    get().showToast(`Плейлист «${created.name}» создан`, 'success')
    return created
  },

  deletePlaylist: async (id) => {
    await window.api.playlists.delete(id)
    const { selectedPlaylistId } = get()
    if (selectedPlaylistId === id) {
      set({ activeView: 'tracks', selectedPlaylistId: null, playlistTracks: [] })
    }
    await get().refreshPlaylists()
    get().showToast('Плейлист удалён', 'info')
  },

  setActiveView: (view) => {
    set({ activeView: view, selectedPlaylistId: null })
  },

  selectPlaylist: async (playlistId) => {
    const playlistTracks = await window.api.playlists.getTracks(playlistId)
    set({
      activeView: 'playlist',
      selectedPlaylistId: playlistId,
      playlistTracks
    })
  },

  addTrackToPlaylist: async (playlistId, trackId) => {
    await window.api.playlists.addTrack(playlistId, trackId)
    await get().refreshPlaylists()
    if (get().selectedPlaylistId === playlistId) {
      const playlistTracks = await window.api.playlists.getTracks(playlistId)
      set({ playlistTracks })
    }
    get().showToast('Трек добавлен в плейлист', 'success')
  },

  removeTrackFromPlaylist: async (playlistId, trackId) => {
    await window.api.playlists.removeTrack(playlistId, trackId)
    await get().refreshPlaylists()
    if (get().selectedPlaylistId === playlistId) {
      const playlistTracks = await window.api.playlists.getTracks(playlistId)
      set({ playlistTracks })
    }
  },

  setPlaylistAutoSync: async (playlistId, autoSync) => {
    const updated = await window.api.playlists.setAutoSync(playlistId, autoSync)
    set((state) => ({
      playlists: state.playlists.map((p) => (p.id === playlistId ? updated : p))
    }))
    get().showToast(
      autoSync
        ? `Автообновление «${updated.name}» включено (раз в сутки)`
        : `Автообновление «${updated.name}» выключено`,
      'info'
    )
  },

  setSearchQuery: async (query) => {
    set({ searchQuery: query })
    const tracks = query.trim()
      ? await window.api.tracks.search(query)
      : await window.api.tracks.getAll()
    set({ tracks })
  },

  setIsMaximized: (maximized) => {
    set({ isMaximized: maximized })
  }
}))
