import { create } from 'zustand'
import { useAppStore } from '@renderer/store/useAppStore'
import { usePlayerStore } from '@renderer/store/usePlayerStore'

export type ImportPlatform =
  | 'youtube'
  | 'youtube_music'
  | 'soundcloud'
  | 'spotify'
  | 'apple_music'
  | 'vk'
  | 'telegram'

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
  telegram_api_id: string
  telegram_api_hash: string
}

export interface TelegramUserInfo {
  id: number
  first_name: string
  last_name: string
  username: string | null
  phone: string | null
}

export interface TelegramStatus {
  telethon_available: boolean
  has_credentials: boolean
  authorized: boolean
  user: TelegramUserInfo | null
}

export interface ChannelProgressState {
  playlist_id: number
  playlist_name: string
  platform: ImportPlatform
  completed: number
  total: number
  message: string
}

export interface DependencyInfo {
  name: string
  available: boolean
  version: string | null
  path: string | null
}

export interface DependenciesMap {
  ffmpeg: DependencyInfo
  yt_dlp: DependencyInfo
  spotdl: DependencyInfo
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

const DEFAULT_DEPS: DependenciesMap = {
  ffmpeg: { name: 'ffmpeg', available: false, version: null, path: null },
  yt_dlp: { name: 'yt_dlp', available: false, version: null, path: null },
  spotdl: { name: 'spotdl', available: false, version: null, path: null }
}

interface ImportState {
  backendUrl: string
  backendOnline: boolean
  ffmpegAvailable: boolean
  ffmpegPath: string | null
  dependencies: DependenciesMap
  missingDependencies: string[]
  isInstallingDeps: boolean
  depsInstallStage: string
  depsBannerDismissed: boolean
  settings: BackendSettings
  telegramStatus: TelegramStatus
  channelProgress: ChannelProgressState | null
  items: QueueItem[]
  syncingPlaylistIds: Record<number, boolean>
  isSubmitting: boolean
  isSavingSettings: boolean
  initialized: boolean

  initBackend: () => Promise<void>
  checkHealth: () => Promise<boolean>
  checkDependencies: () => Promise<void>
  installMissingDependencies: (packages?: string[]) => Promise<void>
  dismissDepsBanner: () => void
  loadSettings: () => Promise<void>
  saveSettings: (updates: Partial<BackendSettings>) => Promise<void>
  fetchTelegramStatus: () => Promise<TelegramStatus>
  sendTelegramCode: (
    apiId: string,
    apiHash: string,
    phone: string
  ) => Promise<{ status: string; phone_code_hash?: string; authorized?: boolean; user?: TelegramUserInfo | null }>
  verifyTelegramCode: (
    phone: string,
    code: string,
    phoneCodeHash: string,
    password?: string
  ) => Promise<{ status: string; authorized?: boolean; user?: TelegramUserInfo | null }>
  logoutTelegram: () => Promise<void>
  importUrl: (url: string, limit?: number | null) => Promise<ImportResultPayload>
  syncPlaylist: (playlistId: number) => Promise<void>
  clearCompleted: () => Promise<void>
}

let ws: WebSocket | null = null
let reconnectTimer: ReturnType<typeof setTimeout> | null = null
let healthPollTimer: ReturnType<typeof setTimeout> | null = null
let channelProgressClearTimer: ReturnType<typeof setTimeout> | null = null
const notifiedErrorIds = new Set<string>()

export const useImportStore = create<ImportState>((set, get) => {
  const applyDepsPayload = (payload: {
    missing?: string[]
    dependencies?: Partial<DependenciesMap>
  }): void => {
    const deps: DependenciesMap = {
      ffmpeg: payload.dependencies?.ffmpeg ?? get().dependencies.ffmpeg,
      yt_dlp: payload.dependencies?.yt_dlp ?? get().dependencies.yt_dlp,
      spotdl: payload.dependencies?.spotdl ?? get().dependencies.spotdl
    }
    const missing = Array.isArray(payload.missing)
      ? payload.missing
      : Object.values(deps)
          .filter((d) => !d.available)
          .map((d) => d.name)
    set({
      dependencies: deps,
      missingDependencies: missing,
      ffmpegAvailable: deps.ffmpeg.available,
      ffmpegPath: deps.ffmpeg.path
    })
  }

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
            if (incoming.status === 'error' && !notifiedErrorIds.has(incoming.id)) {
              notifiedErrorIds.add(incoming.id)
              const reason = incoming.error || 'Не удалось загрузить трек'
              useAppStore
                .getState()
                .showToast(`Ошибка «${incoming.title}»: ${reason}. Переходим дальше.`, 'error')
            }
          } else if (data.type === 'item_error') {
            const id = String(data.item_id ?? '')
            if (id && !notifiedErrorIds.has(id)) {
              notifiedErrorIds.add(id)
              const title = String(data.title ?? 'Трек')
              const msg = String(data.message ?? 'Ошибка загрузки')
              useAppStore
                .getState()
                .showToast(`Ошибка «${title}»: ${msg}. Переходим дальше.`, 'error')
            }
          } else if (data.type === 'deps_install_status') {
            set({ depsInstallStage: String(data.message ?? '') })
          } else if (data.type === 'channel_progress') {
            const cp: ChannelProgressState = {
              playlist_id: Number(data.playlist_id ?? 0),
              playlist_name: String(data.playlist_name ?? ''),
              platform: (data.platform as ImportPlatform) ?? 'telegram',
              completed: Number(data.completed ?? 0),
              total: Number(data.total ?? 0),
              message: String(data.message ?? '')
            }
            if (channelProgressClearTimer) {
              clearTimeout(channelProgressClearTimer)
              channelProgressClearTimer = null
            }
            set({ channelProgress: cp })
            if (cp.total > 0 && cp.completed >= cp.total) {
              channelProgressClearTimer = setTimeout(() => {
                set((state) =>
                  state.channelProgress?.playlist_id === cp.playlist_id
                    ? { channelProgress: null }
                    : state
                )
              }, 4500)
            }
          } else if (data.type === 'track_imported') {
            void useAppStore.getState().refreshTracks()
            void useAppStore.getState().refreshPlaylists()
            const selId = useAppStore.getState().selectedPlaylistId
            if (selId !== null && data.playlist_id === selId) {
              void useAppStore.getState().selectPlaylist(selId)
            }
          } else if (data.type === 'playlist_created') {
            void useAppStore.getState().refreshPlaylists()
          } else if (
            data.type === 'track_lufs_updated' &&
            typeof data.track_id === 'number' &&
            typeof data.lufs === 'number'
          ) {
            const tid = data.track_id
            const lufs = data.lufs
            useAppStore.setState((state) => ({
              tracks: state.tracks.map((t) => (t.id === tid ? { ...t, lufs } : t)),
              playlistTracks: state.playlistTracks.map((t) => (t.id === tid ? { ...t, lufs } : t))
            }))
            usePlayerStore.getState().updateTrackLufs(tid, lufs)
          } else if (
            data.type === 'track_waveform_updated' &&
            typeof data.track_id === 'number' &&
            typeof data.waveform_json === 'string'
          ) {
            const tid = data.track_id
            const waveformJson = data.waveform_json
            useAppStore.setState((state) => ({
              tracks: state.tracks.map((t) =>
                t.id === tid ? { ...t, waveform_json: waveformJson } : t
              ),
              playlistTracks: state.playlistTracks.map((t) =>
                t.id === tid ? { ...t, waveform_json: waveformJson } : t
              )
            }))
            usePlayerStore.getState().updateTrackWaveform(tid, waveformJson)
          } else if (data.type === 'playlist_sync_started' && typeof data.playlist_id === 'number') {
            const pid = data.playlist_id
            set((state) => ({
              syncingPlaylistIds: { ...state.syncingPlaylistIds, [pid]: true }
            }))
          } else if (
            data.type === 'playlist_sync_completed' &&
            typeof data.playlist_id === 'number'
          ) {
            const pid = data.playlist_id
            const name = String(data.playlist_name ?? 'Плейлист')
            const added = Number(data.added_count ?? 0)
            const failed = Number(data.failed_count ?? 0)
            const isScheduled = Boolean(data.is_scheduled)

            set((state) => {
              const nextSyncing = { ...state.syncingPlaylistIds }
              delete nextSyncing[pid]
              return { syncingPlaylistIds: nextSyncing }
            })

            void useAppStore.getState().refreshPlaylists()
            void useAppStore.getState().refreshTracks()
            if (useAppStore.getState().selectedPlaylistId === pid) {
              void useAppStore.getState().selectPlaylist(pid)
            }

            if (added > 0) {
              const suffix = failed > 0 ? ` (ошибок: ${failed})` : ''
              useAppStore
                .getState()
                .showToast(`Плейлист «${name}» обновлён: +${added} новых трека(ов)${suffix}`, 'success')
            } else if (!isScheduled) {
              useAppStore
                .getState()
                .showToast(
                  failed > 0
                    ? `Плейлист «${name}»: новых треков не добавлено (ошибок: ${failed})`
                    : `Плейлист «${name}» актуален — новых треков нет`,
                  failed > 0 ? 'error' : 'info'
                )
            }
          } else if (data.type === 'playlist_sync_error' && typeof data.playlist_id === 'number') {
            const pid = data.playlist_id
            set((state) => {
              const nextSyncing = { ...state.syncingPlaylistIds }
              delete nextSyncing[pid]
              return { syncingPlaylistIds: nextSyncing }
            })
            if (!data.is_scheduled) {
              const name = String(data.playlist_name ?? 'Плейлист')
              const msg = String(data.message ?? 'Ошибка синхронизации')
              useAppStore.getState().showToast(`Ошибка синхронизации «${name}»: ${msg}`, 'error')
            }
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
    dependencies: DEFAULT_DEPS,
    missingDependencies: [],
    isInstallingDeps: false,
    depsInstallStage: '',
    depsBannerDismissed: false,
    settings: {
      music_dir: '',
      proxy: '',
      vk_token: '',
      telegram_api_id: '',
      telegram_api_hash: ''
    },
    telegramStatus: {
      telethon_available: true,
      has_credentials: false,
      authorized: false,
      user: null
    },
    channelProgress: null,
    items: [],
    syncingPlaylistIds: {},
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
          await get().checkDependencies()
          void get().fetchTelegramStatus()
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
          missing_dependencies?: string[]
          dependencies?: Partial<DependenciesMap>
        }
        set((state) => ({
          backendOnline: true,
          ffmpegAvailable: Boolean(data.ffmpeg_available),
          ffmpegPath: data.ffmpeg_path ?? null,
          settings: state.settings.music_dir
            ? state.settings
            : { ...state.settings, music_dir: data.music_dir ?? '' }
        }))
        if (data.dependencies) {
          applyDepsPayload({
            missing: data.missing_dependencies,
            dependencies: data.dependencies
          })
        }
        return true
      } catch {
        set({ backendOnline: false })
        return false
      }
    },

    checkDependencies: async () => {
      try {
        const res = await fetch(`${get().backendUrl}/api/dependencies`)
        if (!res.ok) return
        const data = (await res.json()) as {
          missing?: string[]
          dependencies?: Partial<DependenciesMap>
        }
        applyDepsPayload(data)
      } catch {
        // Backend offline
      }
    },

    installMissingDependencies: async (packages) => {
      if (get().isInstallingDeps) return
      set({ isInstallingDeps: true, depsInstallStage: 'Установка зависимостей...' })
      try {
        const res = await fetch(`${get().backendUrl}/api/dependencies/install`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ packages: packages ?? null })
        })
        const data = (await res.json().catch(() => ({}))) as {
          all_ok?: boolean
          missing?: string[]
          dependencies?: Partial<DependenciesMap>
          detail?: string
        }
        if (!res.ok) {
          throw new Error(data.detail || 'Не удалось установить зависимости')
        }
        applyDepsPayload(data)
        if (data.all_ok) {
          set({ depsBannerDismissed: true })
          useAppStore.getState().showToast('Все зависимости (ffmpeg, yt-dlp, spotdl) установлены!', 'success')
        } else {
          useAppStore
            .getState()
            .showToast(`Не удалось установить: ${(data.missing ?? []).join(', ')}`, 'error')
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Ошибка установки зависимостей'
        useAppStore.getState().showToast(msg, 'error')
      } finally {
        set({ isInstallingDeps: false, depsInstallStage: '' })
      }
    },

    dismissDepsBanner: () => {
      set({ depsBannerDismissed: true })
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

    fetchTelegramStatus: async () => {
      try {
        const res = await fetch(`${get().backendUrl}/api/telegram/status`)
        if (res.ok) {
          const data = (await res.json()) as TelegramStatus
          set({ telegramStatus: data })
          return data
        }
      } catch {
        // Backend offline
      }
      return get().telegramStatus
    },

    sendTelegramCode: async (apiId, apiHash, phone) => {
      const res = await fetch(`${get().backendUrl}/api/telegram/auth/send-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          api_id: apiId.trim(),
          api_hash: apiHash.trim(),
          phone: phone.trim()
        })
      })
      const data = (await res.json().catch(() => ({}))) as {
        status?: string
        phone_code_hash?: string
        authorized?: boolean
        user?: TelegramUserInfo | null
        detail?: string
      }
      if (!res.ok) {
        throw new Error(data.detail || 'Не удалось отправить код Telegram')
      }
      void get().loadSettings()
      if (data.authorized) {
        set({
          telegramStatus: {
            telethon_available: true,
            has_credentials: true,
            authorized: true,
            user: data.user ?? null
          }
        })
      }
      return {
        status: data.status || 'code_sent',
        phone_code_hash: data.phone_code_hash,
        authorized: data.authorized,
        user: data.user ?? null
      }
    },

    verifyTelegramCode: async (phone, code, phoneCodeHash, password) => {
      const res = await fetch(`${get().backendUrl}/api/telegram/auth/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: phone.trim(),
          code: code.trim(),
          phone_code_hash: phoneCodeHash.trim(),
          password: password?.trim() || null
        })
      })
      const data = (await res.json().catch(() => ({}))) as {
        status?: string
        authorized?: boolean
        user?: TelegramUserInfo | null
        detail?: string
      }
      if (!res.ok) {
        throw new Error(data.detail || 'Неверный код или пароль Telegram')
      }
      if (data.authorized) {
        set({
          telegramStatus: {
            telethon_available: true,
            has_credentials: true,
            authorized: true,
            user: data.user ?? null
          }
        })
      }
      return {
        status: data.status || 'authorized',
        authorized: data.authorized,
        user: data.user ?? null
      }
    },

    logoutTelegram: async () => {
      const res = await fetch(`${get().backendUrl}/api/telegram/auth/logout`, { method: 'POST' })
      if (res.ok) {
        const data = (await res.json()) as TelegramStatus
        set({ telegramStatus: data })
        useAppStore.getState().showToast('Аккаунт Telegram отключён', 'info')
      }
    },

    importUrl: async (url, limit) => {
      set({ isSubmitting: true })
      try {
        const res = await fetch(`${get().backendUrl}/api/import`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            url: url.trim(),
            limit: typeof limit === 'number' && limit > 0 ? limit : null
          })
        })
        const data = (await res.json().catch(() => ({}))) as ImportResultPayload & {
          detail?: string
        }
        if (!res.ok) {
          const message = data.detail || 'Ошибка импорта ссылки'
          useAppStore.getState().showToast(message, 'error')
          throw new Error(message)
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
      } catch (err) {
        if (err instanceof TypeError) {
          const msg = 'Нет соединения с локальным сервером загрузки (FastAPI)'
          useAppStore.getState().showToast(msg, 'error')
          throw new Error(msg)
        }
        throw err
      } finally {
        set({ isSubmitting: false })
      }
    },

    syncPlaylist: async (playlistId) => {
      if (get().syncingPlaylistIds[playlistId]) return
      set((state) => ({
        syncingPlaylistIds: { ...state.syncingPlaylistIds, [playlistId]: true }
      }))
      try {
        const res = await fetch(`${get().backendUrl}/api/sync-playlist/${playlistId}`, {
          method: 'POST'
        })
        const data = (await res.json().catch(() => ({}))) as { detail?: string }
        if (!res.ok) {
          throw new Error(data.detail || 'Не удалось синхронизировать плейлист')
        }
      } catch (err) {
        const msg =
          err instanceof TypeError
            ? 'Нет соединения с локальным сервером загрузки (FastAPI)'
            : err instanceof Error
              ? err.message
              : 'Ошибка синхронизации плейлиста'
        useAppStore.getState().showToast(msg, 'error')
      } finally {
        set((state) => {
          const next = { ...state.syncingPlaylistIds }
          delete next[playlistId]
          return { syncingPlaylistIds: next }
        })
      }
    },

    clearCompleted: async () => {
      try {
        await fetch(`${get().backendUrl}/api/queue/clear`, { method: 'POST' })
      } catch {
        // Fallback local cleanup
      }
      notifiedErrorIds.clear()
      if (channelProgressClearTimer) {
        clearTimeout(channelProgressClearTimer)
        channelProgressClearTimer = null
      }
      set((state) => ({
        channelProgress: null,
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
