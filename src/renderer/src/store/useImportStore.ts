import { create } from 'zustand'
import { useAppStore } from '@renderer/store/useAppStore'

export type ImportPlatform =
  | 'youtube'
  | 'youtube_music'
  | 'soundcloud'
  | 'spotify'
  | 'apple_music'
  | 'vk'

export type QueueItemStatus =
  | 'queued'
  | 'inspecting'
  | 'downloading'
  | 'converting'
  | 'done'
  | 'skipped'
  | 'error'

export interface QueueItem {
  id: string
  url: string
  platform: ImportPlatform
  title: string
  artist: string
  playlist_id: number | null
  playlist_name: string | null
  position: number | null
  status: QueueItemStatus
  stage: string
  progress: number
  error: string | null
  track_id: number | null
}

export interface BackendSettings {
  music_dir: string
  proxy: string
  vk_token: string
}

interface ImportResultPayload {
  kind: 'track' | 'playlist'
  platform: ImportPlatform
  playlist_id: number | null
  playlist_name: string | null
  total_tracks: number
  skipped_tracks: number
  queued_items: QueueItem[]
}

interface ImportState {
  backendUrl: string
  backendOnline: boolean
  ffmpegAvailable: boolean
  ffmpegPath: string | null
  settings: BackendSettings
  items: QueueItem[]
  isSubmitting: boolean
  isSavingSettings: boolean
  initialized: boolean

  initBackend: () => Promise<void>
  checkHealth: () => Promise<boolean>
  loadSettings: () => Promise<void>
  saveSettings: (updates: Partial<BackendSettings>) => Promise<void>
  importUrl: (url: string) => Promise<ImportResultPayload>
  clearCompleted: () => Promise<void>
}

let ws: WebSocket | null = null
let reconnectTimer: ReturnType<typeof setTimeout> | null = null
let healthPollTimer: ReturnType<typeof setTimeout> | null = null

export const useImportStore = create<ImportState>((set, get) => {
  const connectWebSocket = (baseUrl: string): void => {
    if (typeof WebSocket === 'undefined') return
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      return
    }

    const wsUrl = baseUrl.replace(/^http/, 'ws') + '/ws/progress'
    try {
      const socket = new WebSocket(wsUrl)
      ws = socket

      socket.onopen = () => {
        set({ backendOnline: true })
      }

      socket.onmessage = (event) => {
        try {
          const data = JSON.parse(String(event.data))
          if (data.type === 'queue_snapshot' && Array.isArray(data.items)) {
            set({ items: data.items as QueueItem[] })
          } else if (data.type === 'item_update' && data.item) {
            const incoming = data.item as QueueItem
            set((state) => {
              const idx = state.items.findIndex((i) => i.id === incoming.id)
              if (idx === -1) return { items: [incoming, ...state.items] }
              const next = state.items.slice()
              next[idx] = incoming
              return { items: next }
            })
          } else if (data.type === 'track_imported') {
            void useAppStore.getState().refreshTracks()
            void useAppStore.getState().refreshPlaylists()
            const selId = useAppStore.getState().selectedPlaylistId
            if (selId !== null && data.playlist_id === selId) {
              void useAppStore.getState().selectPlaylist(selId)
            }
          } else if (data.type === 'playlist_created') {
            void useAppStore.getState().refreshPlaylists()
          }
        } catch {
          // Ignore malformed WS messages
        }
      }

      socket.onclose = () => {
        if (ws === socket) ws = null
        set({ backendOnline: false })
        if (reconnectTimer) clearTimeout(reconnectTimer)
        reconnectTimer = setTimeout(() => {
          void get().checkHealth().then((online) => {
            if (online) connectWebSocket(get().backendUrl)
          })
        }, 2500)
      }

      socket.onerror = () => {
        try {
          socket.close()
        } catch {
          // Ignore
        }
      }
    } catch {
      set({ backendOnline: false })
    }
  }

  return {
    backendUrl: 'http://127.0.0.1:18473',
    backendOnline: false,
    ffmpegAvailable: false,
    ffmpegPath: null,
    settings: {
      music_dir: '',
      proxy: '',
      vk_token: ''
    },
    items: [],
    isSubmitting: false,
    isSavingSettings: false,
    initialized: false,

    initBackend: async () => {
      if (get().initialized) return
      set({ initialized: true })

      try {
        if (typeof window !== 'undefined' && window.api?.backend?.getUrl) {
          const url = await window.api.backend.getUrl()
          if (url) set({ backendUrl: url })
        }
      } catch {
        // Keep default URL
      }

      const attemptConnect = async (retriesLeft: number): Promise<void> => {
        const online = await get().checkHealth()
        if (online) {
          await get().loadSettings()
          connectWebSocket(get().backendUrl)
          return
        }
        if (retriesLeft > 0) {
          healthPollTimer = setTimeout(() => {
            void attemptConnect(retriesLeft - 1)
          }, 1200)
        }
      }

      await attemptConnect(10)
      if (!get().backendOnline) {
        connectWebSocket(get().backendUrl)
      }
    },

    checkHealth: async () => {
      try {
        const res = await fetch(`${get().backendUrl}/api/health`)
        if (!res.ok) {
          set({ backendOnline: false })
          return false
        }
        const data = (await res.json()) as {
          ffmpeg_available?: boolean
          ffmpeg_path?: string | null
          music_dir?: string
        }
        set((state) => ({
          backendOnline: true,
          ffmpegAvailable: Boolean(data.ffmpeg_available),
          ffmpegPath: data.ffmpeg_path ?? null,
          settings: state.settings.music_dir
            ? state.settings
            : { ...state.settings, music_dir: data.music_dir ?? '' }
        }))
        return true
      } catch {
        set({ backendOnline: false })
        return false
      }
    },

    loadSettings: async () => {
      try {
        const res = await fetch(`${get().backendUrl}/api/settings`)
        if (!res.ok) return
        const data = (await res.json()) as BackendSettings
        set({ settings: data })
      } catch {
        // Backend offline
      }
    },

    saveSettings: async (updates) => {
      set({ isSavingSettings: true })
      try {
        const res = await fetch(`${get().backendUrl}/api/settings`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(updates)
        })
        if (!res.ok) {
          const err = (await res.json().catch(() => ({}))) as { detail?: string }
          throw new Error(err.detail || 'Не удалось сохранить настройки')
        }
        const data = (await res.json()) as BackendSettings
        set({ settings: data })
        useAppStore.getState().showToast('Настройки бэкенда сохранены', 'success')
      } finally {
        set({ isSavingSettings: false })
      }
    },

    importUrl: async (url) => {
      set({ isSubmitting: true })
      try {
        const res = await fetch(`${get().backendUrl}/api/import`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: url.trim() })
        })
        const data = (await res.json().catch(() => ({}))) as ImportResultPayload & {
          detail?: string
        }
        if (!res.ok) {
          throw new Error(data.detail || 'Ошибка импорта ссылки')
        }

        if (Array.isArray(data.queued_items) && data.queued_items.length > 0) {
          set((state) => {
            const byId = new Map(state.items.map((i) => [i.id, i]))
            for (const item of data.queued_items) byId.set(item.id, item)
            return { items: Array.from(byId.values()) }
          })
        }

        if (data.kind === 'playlist') {
          void useAppStore.getState().refreshPlaylists()
          useAppStore
            .getState()
            .showToast(
              `Плейлист «${data.playlist_name ?? 'Плейлист'}»: ${data.total_tracks} трек(ов)` +
                (data.skipped_tracks > 0 ? ` (${data.skipped_tracks} уже в базе)` : ''),
              'success'
            )
        } else if (data.skipped_tracks > 0) {
          useAppStore.getState().showToast('Трек уже есть в локальной базе', 'info')
        } else {
          useAppStore.getState().showToast('Трек добавлен в очередь загрузки', 'success')
        }

        return data
      } finally {
        set({ isSubmitting: false })
      }
    },

    clearCompleted: async () => {
      try {
        await fetch(`${get().backendUrl}/api/queue/clear`, { method: 'POST' })
      } catch {
        // Fallback local cleanup
      }
      set((state) => ({
        items: state.items.filter(
          (i) => i.status !== 'done' && i.status !== 'skipped' && i.status !== 'error'
        )
      }))
    }
  }
})

export function stopImportTimers(): void {
  if (reconnectTimer) clearTimeout(reconnectTimer)
  if (healthPollTimer) clearTimeout(healthPollTimer)
}
