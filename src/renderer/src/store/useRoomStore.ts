import { create } from 'zustand'
import type {
  RoomPlaybackState,
  RoomQueueItem,
  RoomStateSnapshot,
  ShareTrackInfo,
  Track,
  TunnelStatus
} from '@shared/types'
import { useAppStore } from '@renderer/store/useAppStore'
import { usePlayerStore } from '@renderer/store/usePlayerStore'
import { audioEngine } from '@renderer/audio/audioEngine'
import { getOnlineApiBase } from '@renderer/services/cloudApi'
import { toMediaUrl } from '@renderer/utils/format'

function isCloudRoomBase(url: string | null | undefined): boolean {
  if (!url) return false
  return !url.includes('127.0.0.1') && !url.includes('localhost')
}

const NICKNAME_STORAGE_KEY = 'soundlex.roomNickname'

function readStoredNickname(): string {
  try {
    if (typeof localStorage === 'undefined') return 'Soundlex User'
    const raw = localStorage.getItem(NICKNAME_STORAGE_KEY)
    return raw && raw.trim() ? raw.trim().slice(0, 28) : 'Soundlex User'
  } catch {
    return 'Soundlex User'
  }
}

function saveStoredNickname(name: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(NICKNAME_STORAGE_KEY, name)
    }
  } catch {
    // Ignore storage error
  }
}

function parseRoomInput(raw: string): { baseUrl: string; code: string } | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  // Format: CODE@http://host:port
  if (trimmed.includes('@')) {
    const [codePart, hostPart] = trimmed.split('@')
    const code = codePart.trim().toUpperCase()
    const baseUrl = hostPart.trim().replace(/\/+$/, '')
    if (/^[A-Z0-9]{4,12}$/.test(code) && /^https?:\/\//i.test(baseUrl)) {
      return { baseUrl, code }
    }
  }

  // Format: https://xxx.trycloudflare.com/room/CODE or http://192.168.1.5:18473/room/CODE
  try {
    const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
    const parsed = new URL(candidate)
    const m = /\/room\/([A-Za-z0-9]{4,12})/i.exec(parsed.pathname)
    if (m) {
      return { baseUrl: `${parsed.protocol}//${parsed.host}`, code: m[1].toUpperCase() }
    }
  } catch {
    // Invalid URL
  }
  return null
}

function toAbsoluteUrl(baseUrl: string, maybeRelative: string | null | undefined): string | null {
  if (!maybeRelative) return null
  if (maybeRelative.startsWith('http://') || maybeRelative.startsWith('https://')) {
    return maybeRelative
  }
  const cleanBase = baseUrl.replace(/\/+$/, '')
  return `${cleanBase}${maybeRelative.startsWith('/') ? '' : '/'}${maybeRelative}`
}

function toSyntheticTrack(baseUrl: string, item: RoomQueueItem): Track {
  const audioUrl = toAbsoluteUrl(baseUrl, item.audio_url) ?? item.audio_url
  const coverUrl = toAbsoluteUrl(baseUrl, item.cover_url) ?? item.public_cover_url ?? null
  return {
    id: -Math.abs(item.item_id),
    title: item.title,
    artist: item.artist,
    album: item.album,
    duration: item.duration,
    file_path: null,
    cover_path: coverUrl,
    public_cover_url: item.public_cover_url ?? null,
    source_url: audioUrl,
    created_at: new Date(item.added_at || Date.now()).toISOString()
  }
}

async function getLocalBackendUrl(): Promise<string> {
  try {
    if (typeof window !== 'undefined' && window.api?.backend?.getUrl) {
      return await window.api.backend.getUrl()
    }
  } catch {
    // Fallback
  }
  return 'http://127.0.0.1:18473'
}

export interface FloatingReaction {
  id: number
  emoji: string
  sender: string
}

interface RoomStoreState {
  mode: 'idle' | 'host' | 'guest'
  nickname: string
  roomBaseUrl: string | null
  roomCode: string | null
  inviteUrl: string | null
  lanInviteUrl: string | null
  tunnelStatus: TunnelStatus | null
  roomState: RoomStateSnapshot | null
  wsConnected: boolean
  clockOffsetMs: number
  latencyMs: number | null
  isBusy: boolean
  error: string | null
  floatingReactions: FloatingReaction[]
  savingItemIds: Record<number, boolean>

  sharingTrack: Track | null
  shareInfo: ShareTrackInfo | null
  shareLoading: boolean
  shareError: string | null

  setNickname: (name: string) => void
  refreshTunnelStatus: () => Promise<TunnelStatus | null>
  createRoom: (options: {
    name: string
    hostName?: string
    allowGuestQueue: boolean
    allowGuestControl: boolean
    enablePublicTunnel: boolean
    initialPlaylistId?: number | null
    initialPlaylistName?: string
  }) => Promise<boolean>
  joinRoom: (rawInput: string, customNickname?: string) => Promise<boolean>
  leaveRoom: () => Promise<void>
  addLocalTrackToRoom: (track: Track) => Promise<void>
  addPlaylistToRoom: (
    playlistId: number,
    playlistName: string,
    options?: { playFirst?: boolean }
  ) => Promise<number>
  playRoomItem: (itemId: number) => Promise<void>
  removeRoomItem: (itemId: number) => Promise<void>
  updateRoomSettings: (patch: {
    name?: string
    allow_guest_queue?: boolean
    allow_guest_control?: boolean
  }) => Promise<void>
  sendGuestControl: (action: string, payload?: Record<string, unknown>) => void
  sendChat: (text: string) => void
  sendReaction: (emoji: string) => void
  saveRemoteTrack: (item: RoomQueueItem) => Promise<void>
  saveSharedTrackUrl: (shareUrl: string) => Promise<Track | null>

  openShareModal: (track: Track) => Promise<void>
  closeShareModal: () => void
}

let roomWs: WebSocket | null = null
let pingTimer: ReturnType<typeof setInterval> | null = null
let hostHeartbeatTimer: ReturnType<typeof setInterval> | null = null
let tunnelPollTimer: ReturnType<typeof setInterval> | null = null
let hostPlayerUnsub: (() => void) | null = null
let reactionSeq = 1
let lastHostSyncedTrackId: number | null = null
let lastHostItemIdByTrackId = new Map<number, number>()
let hostSyncPaused = false
let prevGuestEffect: {
  preset: 'normal' | 'slowed' | 'nightcore' | 'custom'
  speed: number
  reverb: number
} | null = null

const STANDARD_ROOM_PRESETS = {
  normal: { speed: 1.0, reverb: 0 },
  slowed: { speed: 0.85, reverb: 35 },
  nightcore: { speed: 1.22, reverb: 5 }
} as const

function applyEffectToPlayer(
  player: ReturnType<typeof usePlayerStore.getState>,
  speedRaw: number,
  reverbRaw: number,
  presetRaw?: string | null
): void {
  const speed = Math.round(Math.max(0.7, Math.min(1.4, Number(speedRaw) || 1.0)) * 100) / 100
  const reverb = Math.round(Math.max(0, Math.min(80, Number(reverbRaw) || 0)))
  if (
    Math.abs(player.audioEffect.speed - speed) <= 0.005 &&
    Math.abs(player.audioEffect.reverb - reverb) <= 0.5
  ) {
    return
  }
  const candidate =
    presetRaw === 'normal' || presetRaw === 'slowed' || presetRaw === 'nightcore'
      ? presetRaw
      : null
  if (
    candidate &&
    Math.abs(speed - STANDARD_ROOM_PRESETS[candidate].speed) <= 0.005 &&
    Math.abs(reverb - STANDARD_ROOM_PRESETS[candidate].reverb) <= 0.5
  ) {
    player.setEffectPreset(candidate)
  } else {
    player.setEffectParams({ speed, reverb })
  }
}

function restoreGuestEffect(): void {
  if (!prevGuestEffect) return
  const saved = prevGuestEffect
  prevGuestEffect = null
  const player = usePlayerStore.getState()
  applyEffectToPlayer(player, saved.speed, saved.reverb, saved.preset)
}

function clearRoomTimers(): void {
  if (pingTimer) {
    clearInterval(pingTimer)
    pingTimer = null
  }
  if (hostHeartbeatTimer) {
    clearInterval(hostHeartbeatTimer)
    hostHeartbeatTimer = null
  }
  if (tunnelPollTimer) {
    clearInterval(tunnelPollTimer)
    tunnelPollTimer = null
  }
  if (hostPlayerUnsub) {
    hostPlayerUnsub()
    hostPlayerUnsub = null
  }
}

function closeRoomSocket(): void {
  if (roomWs) {
    try {
      roomWs.onclose = null
      roomWs.close()
    } catch {
      // Ignore
    }
    roomWs = null
  }
}

export const useRoomStore = create<RoomStoreState>((set, get) => {
  const pushReaction = (sender: string, emoji: string): void => {
    const id = reactionSeq++
    set((s) => ({
      floatingReactions: [...s.floatingReactions.slice(-8), { id, sender, emoji }]
    }))
    setTimeout(() => {
      set((s) => ({
        floatingReactions: s.floatingReactions.filter((r) => r.id !== id)
      }))
    }, 2600)
  }

  const sendWs = (payload: Record<string, unknown>): boolean => {
    if (!roomWs || roomWs.readyState !== WebSocket.OPEN) return false
    try {
      roomWs.send(JSON.stringify(payload))
      return true
    } catch {
      return false
    }
  }

  const applyGuestPlayback = (baseUrl: string, queue: RoomQueueItem[], pb: RoomPlaybackState): void => {
    if (get().mode !== 'guest') return
    const player = usePlayerStore.getState()
    const item = queue.find((q) => q.item_id === pb.current_item_id) ?? null

    // Mirror exact speed/reverb/preset from host (including Slowed + Reverb, Nightcore, or custom)
    applyEffectToPlayer(player, pb.speed, pb.reverb, pb.preset)

    if (!item) {
      if (player.isPlaying) player.pause()
      return
    }

    const synQueue = queue.map((q) => toSyntheticTrack(baseUrl, q))
    const synTrack = synQueue.find((t) => t.id === -Math.abs(item.item_id))
    if (!synTrack) return

    const speed = Math.max(0.7, Math.min(1.4, Number(pb.speed) || 1))
    const serverNow = Date.now() + get().clockOffsetMs
    const elapsed = pb.is_playing
      ? Math.max(0, (serverNow - (pb.updated_at_ms || serverNow)) / 1000) * speed
      : 0
    const rawTarget = Math.max(0, (Number(pb.position) || 0) + elapsed)
    const dur = item.duration > 0 ? item.duration : player.duration
    const targetPos = dur > 0 ? Math.min(dur, rawTarget) : rawTarget

    if (player.currentTrack?.id !== synTrack.id) {
      const idx = synQueue.findIndex((t) => t.id === synTrack.id)
      player.playQueue(synQueue, Math.max(0, idx), `Комната ${get().roomCode ?? ''}`)
      // Re-apply effect right after playQueue starts loading the new track
      setTimeout(() => {
        if (get().mode === 'guest') {
          applyEffectToPlayer(usePlayerStore.getState(), pb.speed, pb.reverb, pb.preset)
        }
      }, 60)
      if (targetPos > 0.6) {
        setTimeout(() => {
          if (get().mode === 'guest') {
            usePlayerStore.getState().seek(targetPos)
            applyEffectToPlayer(usePlayerStore.getState(), pb.speed, pb.reverb, pb.preset)
            if (!pb.is_playing) usePlayerStore.getState().pause()
          }
        }, 250)
      } else if (!pb.is_playing) {
        setTimeout(() => {
          if (get().mode === 'guest') usePlayerStore.getState().pause()
        }, 120)
      }
      return
    }

    const currentPos = audioEngine.getEffectiveCurrentTime()
    if (Math.abs(currentPos - targetPos) > 0.45) {
      player.seek(targetPos)
    }

    if (pb.is_playing && !player.isPlaying) {
      player.play()
    } else if (!pb.is_playing && player.isPlaying) {
      player.pause()
    }
  }

  const pushHostPlayback = async (force = false): Promise<void> => {
    const { mode, roomCode, roomBaseUrl, roomState } = get()
    if (mode !== 'host' || !roomCode || !roomBaseUrl || hostSyncPaused) return

    const player = usePlayerStore.getState()
    const curTrack = player.currentTrack
    let currentItemId = roomState?.playback.current_item_id ?? null

    if (curTrack && curTrack.id > 0 && curTrack.file_path) {
      let mappedItemId = lastHostItemIdByTrackId.get(curTrack.id) ?? null
      const existingInQueue = roomState?.queue.find((q) => q.track_id === curTrack.id)
      if (existingInQueue) {
        mappedItemId = existingInQueue.item_id
        lastHostItemIdByTrackId.set(curTrack.id, existingInQueue.item_id)
      } else if (curTrack.id !== lastHostSyncedTrackId || force) {
        lastHostSyncedTrackId = curTrack.id
        try {
          const localBase = await getLocalBackendUrl()
          const res = isCloudRoomBase(roomBaseUrl)
            ? await fetch(`${localBase}/api/rooms/push-to-cloud`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  cloud_url: roomBaseUrl,
                  code: roomCode,
                  track_id: curTrack.id,
                  added_by: get().nickname
                })
              })
            : await fetch(`${roomBaseUrl}/api/rooms/${roomCode}/queue/local`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ track_id: curTrack.id, added_by: get().nickname })
              })
          if (res.ok) {
            const data = (await res.json()) as { item?: RoomQueueItem; state?: RoomStateSnapshot }
            if (data.item) {
              mappedItemId = data.item.item_id
              lastHostItemIdByTrackId.set(curTrack.id, data.item.item_id)
            }
            if (data.state) set({ roomState: data.state })
          }
        } catch {
          // Ignore sync failure
        }
      }
      if (mappedItemId !== null) currentItemId = mappedItemId
    }

    try {
      await fetch(`${roomBaseUrl}/api/rooms/${roomCode}/playback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          current_item_id: currentItemId,
          is_playing: player.isPlaying,
          position: audioEngine.getEffectiveCurrentTime(),
          speed: player.audioEffect.speed,
          reverb: player.audioEffect.reverb,
          preset: player.audioEffect.preset
        })
      })
    } catch {
      // Ignore transient network errors
    }
  }

  const handleHostControlRequest = async (
    action: string,
    payload: Record<string, unknown>
  ): Promise<void> => {
    const state = get()
    if (state.mode !== 'host' || !state.roomState) return
    const player = usePlayerStore.getState()
    const library = useAppStore.getState().tracks
    hostSyncPaused = true
    try {
      if (action === 'toggle_play') {
        player.togglePlay()
      } else if (action === 'seek' && typeof payload.position === 'number') {
        player.seek(payload.position)
      } else if (action === 'play_item' && typeof payload.item_id === 'number') {
        const item = state.roomState.queue.find((q) => q.item_id === payload.item_id)
        if (item) {
          if (item.track_id) {
            const local = library.find((t) => t.id === item.track_id)
            if (local) {
              player.playTrack(local, library)
              return
            }
          }
          if (state.roomBaseUrl) {
            const syn = toSyntheticTrack(state.roomBaseUrl, item)
            player.playTrack(syn, [syn], `Комната ${state.roomCode ?? ''}`)
          }
        }
      } else if (action === 'next') {
        player.nextTrack(false)
      } else if (action === 'prev') {
        player.prevTrack()
      } else if (action === 'effect') {
        const preset = payload.preset
        if (preset === 'normal' || preset === 'slowed' || preset === 'nightcore') {
          player.setEffectPreset(preset)
        } else {
          player.setEffectParams({
            speed: typeof payload.speed === 'number' ? payload.speed : undefined,
            reverb: typeof payload.reverb === 'number' ? payload.reverb : undefined
          })
        }
      }
    } finally {
      setTimeout(() => {
        hostSyncPaused = false
      }, 250)
    }
  }

  const connectWs = (baseUrl: string, code: string, role: 'host' | 'guest', name: string): void => {
    closeRoomSocket()
    const wsBase = baseUrl.replace(/^http/i, 'ws').replace(/\/+$/, '')
    const url = `${wsBase}/ws/room/${encodeURIComponent(code)}?name=${encodeURIComponent(name)}&role=${role}`
    const ws = new WebSocket(url)
    roomWs = ws

    ws.onopen = () => {
      if (roomWs !== ws) return
      set({ wsConnected: true })
      sendWs({ type: 'ping', client_ts: Date.now() })
    }

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as Record<string, unknown>
        const mtype = msg.type
        if (mtype === 'room_state' && msg.state) {
          const snap = msg.state as RoomStateSnapshot
          set({ roomState: snap })
          if (get().mode === 'guest') {
            applyGuestPlayback(baseUrl, snap.queue, snap.playback)
          }
        } else if (mtype === 'playback' && msg.playback) {
          const pb = msg.playback as RoomPlaybackState
          const cur = get().roomState
          if (cur) {
            set({ roomState: { ...cur, playback: pb } })
            if (get().mode === 'guest') {
              applyGuestPlayback(baseUrl, cur.queue, pb)
            }
          }
        } else if (mtype === 'participants' && Array.isArray(msg.participants)) {
          const cur = get().roomState
          if (cur) {
            set({ roomState: { ...cur, participants: msg.participants } })
          }
        } else if (mtype === 'chat' && msg.message) {
          const cur = get().roomState
          if (cur) {
            set({
              roomState: {
                ...cur,
                messages: [...cur.messages, msg.message as RoomStateSnapshot['messages'][number]].slice(-80)
              }
            })
          }
        } else if (mtype === 'reaction') {
          pushReaction(String(msg.sender ?? 'Гость'), String(msg.emoji ?? '🔥'))
        } else if (mtype === 'pong') {
          const clientTs = Number(msg.client_ts ?? 0)
          const serverTs = Number(msg.server_ts ?? 0)
          const rtt = Math.max(0, Date.now() - clientTs)
          const offset = serverTs - (clientTs + rtt / 2)
          set({ latencyMs: Math.round(rtt), clockOffsetMs: offset })
        } else if (mtype === 'control_request' && get().mode === 'host') {
          void handleHostControlRequest(
            String(msg.action ?? ''),
            (msg.payload as Record<string, unknown>) ?? {}
          )
        } else if (mtype === 'room_closed') {
          useAppStore.getState().showToast('Хост закрыл комнату', 'info')
          const wasGuest = get().mode === 'guest'
          clearRoomTimers()
          closeRoomSocket()
          if (wasGuest) restoreGuestEffect()
          set({
            mode: 'idle',
            roomBaseUrl: null,
            roomCode: null,
            inviteUrl: null,
            lanInviteUrl: null,
            roomState: null,
            wsConnected: false
          })
        }
      } catch {
        // Ignore malformed WS message
      }
    }

    ws.onclose = () => {
      if (roomWs !== ws) return
      set({ wsConnected: false })
      if (get().mode !== 'idle' && get().roomCode && get().roomBaseUrl) {
        setTimeout(() => {
          const s = get()
          if (s.mode !== 'idle' && s.roomCode && s.roomBaseUrl && !s.wsConnected) {
            connectWs(s.roomBaseUrl, s.roomCode, s.mode, s.nickname)
          }
        }, 3000)
      }
    }
  }

  return {
    mode: 'idle',
    nickname: readStoredNickname(),
    roomBaseUrl: null,
    roomCode: null,
    inviteUrl: null,
    lanInviteUrl: null,
    tunnelStatus: null,
    roomState: null,
    wsConnected: false,
    clockOffsetMs: 0,
    latencyMs: null,
    isBusy: false,
    error: null,
    floatingReactions: [],
    savingItemIds: {},

    sharingTrack: null,
    shareInfo: null,
    shareLoading: false,
    shareError: null,

    setNickname: (name) => {
      const clean = name.trim().slice(0, 28) || 'Soundlex User'
      saveStoredNickname(clean)
      set({ nickname: clean })
    },

    refreshTunnelStatus: async () => {
      try {
        const base = await getLocalBackendUrl()
        const res = await fetch(`${base}/api/tunnel/status`)
        if (!res.ok) return null
        const status = (await res.json()) as TunnelStatus
        set({ tunnelStatus: status })
        return status
      } catch {
        return null
      }
    },

    createRoom: async (options) => {
      set({ isBusy: true, error: null })
      try {
        const localBase = await getLocalBackendUrl()
        let base = localBase
        const hostName = (options.hostName ?? get().nickname).trim().slice(0, 28) || 'Host'
        saveStoredNickname(hostName)

        let publicBase: string | null = null
        let lanBase = `http://127.0.0.1:18473`
        let usingCloud = false

        // Prefer permanent Cloud DE server for public rooms (zero Cloudflare Error 1033!)
        if (options.enablePublicTunnel) {
          const online = await getOnlineApiBase(localBase)
          if (online.isCloud) {
            base = online.baseUrl
            publicBase = online.baseUrl
            usingCloud = true
            set({
              tunnelStatus: {
                status: 'ready',
                download_progress: 100,
                public_url: online.baseUrl,
                lan_url: online.baseUrl,
                error: null,
                binary_available: true
              }
            })
          } else {
            if (tunnelPollTimer) clearInterval(tunnelPollTimer)
            tunnelPollTimer = setInterval(() => {
              void get().refreshTunnelStatus()
            }, 700)
            try {
              const tRes = await fetch(`${localBase}/api/tunnel/start`, { method: 'POST' })
              if (tRes.ok) {
                const tStatus = (await tRes.json()) as TunnelStatus
                set({ tunnelStatus: tStatus })
                publicBase = tStatus.public_url
                lanBase = tStatus.lan_url || lanBase
                if (!publicBase && tStatus.error) {
                  useAppStore.getState().showToast(
                    `Туннель не запущен (${tStatus.error}). Создана локальная LAN-комната.`,
                    'info'
                  )
                }
              }
            } finally {
              if (tunnelPollTimer) {
                clearInterval(tunnelPollTimer)
                tunnelPollTimer = null
              }
            }
          }
        } else {
          const st = await get().refreshTunnelStatus()
          if (st?.lan_url) lanBase = st.lan_url
        }

        const res = await fetch(`${base}/api/rooms/create`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: options.name.trim() || 'Комната Soundlex',
            host_name: hostName,
            allow_guest_queue: options.allowGuestQueue,
            allow_guest_control: options.allowGuestControl
          })
        })
        if (!res.ok) {
          throw new Error('Не удалось создать комнату')
        }
        const snap = (await res.json()) as RoomStateSnapshot
        const lanInvite = usingCloud ? null : `${lanBase}/room/${snap.code}`
        const publicInvite = publicBase ? `${publicBase}/room/${snap.code}` : `${lanBase}/room/${snap.code}`

        clearRoomTimers()
        lastHostItemIdByTrackId = new Map()
        lastHostSyncedTrackId = null

        set({
          mode: 'host',
          nickname: hostName,
          roomBaseUrl: base,
          roomCode: snap.code,
          inviteUrl: publicInvite,
          lanInviteUrl: lanInvite,
          roomState: snap,
          isBusy: false
        })

        connectWs(base, snap.code, 'host', hostName)

        // Push initial playlist OR currently playing track
        if (options.initialPlaylistId) {
          await get().addPlaylistToRoom(
            options.initialPlaylistId,
            options.initialPlaylistName ?? 'Плейлист',
            { playFirst: true }
          )
        } else {
          await pushHostPlayback(true)
        }

        // Subscribe to host player store for real-time sync
        let lastSentAt = 0
        hostPlayerUnsub = usePlayerStore.subscribe((next, prev) => {
          const important =
            next.currentTrack?.id !== prev.currentTrack?.id ||
            next.isPlaying !== prev.isPlaying ||
            next.audioEffect.preset !== prev.audioEffect.preset ||
            Math.abs(next.audioEffect.speed - prev.audioEffect.speed) > 0.01 ||
            Math.abs(next.audioEffect.reverb - prev.audioEffect.reverb) > 0.5
          const seekJumped = Math.abs(next.currentTime - prev.currentTime) > 1.3
          const now = Date.now()
          if (important || seekJumped || now - lastSentAt >= 3000) {
            lastSentAt = now
            void pushHostPlayback(false)
          }
        })

        hostHeartbeatTimer = setInterval(() => {
          void pushHostPlayback(false)
        }, 3000)
        pingTimer = setInterval(() => {
          sendWs({ type: 'ping', client_ts: Date.now() })
        }, 10000)

        useAppStore.getState().showToast(`Комната ${snap.code} создана!`, 'success')
        return true
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Ошибка создания комнаты'
        set({ isBusy: false, error: msg })
        useAppStore.getState().showToast(msg, 'error')
        return false
      }
    },

    joinRoom: async (rawInput, customNickname) => {
      const parsed = parseRoomInput(rawInput)
      if (!parsed) {
        useAppStore
          .getState()
          .showToast('Вставьте полную ссылку комнаты (https://.../room/CODE)', 'error')
        return false
      }
      const nick = (customNickname ?? get().nickname).trim().slice(0, 28) || 'Гость'
      saveStoredNickname(nick)
      set({ isBusy: true, error: null })

      try {
        const res = await fetch(`${parsed.baseUrl}/api/rooms/${parsed.code}/state`)
        if (!res.ok) {
          throw new Error('Комната не найдена или закрыта')
        }
        const snap = (await res.json()) as RoomStateSnapshot
        clearRoomTimers()
        if (!prevGuestEffect) {
          const eff = usePlayerStore.getState().audioEffect
          prevGuestEffect = {
            preset: eff.preset,
            speed: eff.speed,
            reverb: eff.reverb
          }
        }
        set({
          mode: 'guest',
          nickname: nick,
          roomBaseUrl: parsed.baseUrl,
          roomCode: snap.code,
          inviteUrl: `${parsed.baseUrl}/room/${snap.code}`,
          lanInviteUrl: null,
          roomState: snap,
          isBusy: false
        })

        connectWs(parsed.baseUrl, snap.code, 'guest', nick)
        pingTimer = setInterval(() => {
          sendWs({ type: 'ping', client_ts: Date.now() })
        }, 10000)
        applyGuestPlayback(parsed.baseUrl, snap.queue, snap.playback)
        useAppStore.getState().showToast(`Вы подключились к «${snap.name}»`, 'success')
        return true
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Не удалось подключиться к комнате'
        set({ isBusy: false, error: msg })
        useAppStore.getState().showToast(msg, 'error')
        return false
      }
    },

    leaveRoom: async () => {
      const { mode, roomBaseUrl, roomCode } = get()
      clearRoomTimers()
      closeRoomSocket()
      if (mode === 'host' && roomBaseUrl && roomCode) {
        try {
          await fetch(`${roomBaseUrl}/api/rooms/close?code=${encodeURIComponent(roomCode)}`, {
            method: 'POST'
          })
        } catch {
          // Ignore
        }
      }
      lastHostItemIdByTrackId = new Map()
      lastHostSyncedTrackId = null
      if (mode === 'guest') restoreGuestEffect()
      set({
        mode: 'idle',
        roomBaseUrl: null,
        roomCode: null,
        inviteUrl: null,
        lanInviteUrl: null,
        roomState: null,
        wsConnected: false,
        latencyMs: null
      })
    },

    addLocalTrackToRoom: async (track) => {
      const { mode, roomBaseUrl, roomCode, nickname } = get()
      if (mode === 'idle' || !roomBaseUrl || !roomCode) {
        useAppStore.getState().showToast('Сначала создайте комнату или подключитесь к ней', 'info')
        return
      }
      try {
        if (mode === 'host') {
          const localBase = await getLocalBackendUrl()
          const res = isCloudRoomBase(roomBaseUrl)
            ? await fetch(`${localBase}/api/rooms/push-to-cloud`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  cloud_url: roomBaseUrl,
                  code: roomCode,
                  track_id: track.id,
                  added_by: nickname
                })
              })
            : await fetch(`${roomBaseUrl}/api/rooms/${roomCode}/queue/local`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ track_id: track.id, added_by: nickname })
              })
          if (!res.ok) throw new Error('Не удалось добавить трек')
          const data = (await res.json()) as { item?: RoomQueueItem; state?: RoomStateSnapshot }
          if (data.item) lastHostItemIdByTrackId.set(track.id, data.item.item_id)
          if (data.state) set({ roomState: data.state })
          useAppStore.getState().showToast(`«${track.title}» добавлен в комнату`, 'success')
          return
        }

        // Guest uploads local audio bytes via media:// to host's /queue/upload endpoint
        if (!track.file_path) {
          useAppStore.getState().showToast('Этот трек нельзя загрузить (нет локального файла)', 'error')
          return
        }
        const mediaUrl = toMediaUrl(track.file_path)
        if (!mediaUrl) throw new Error('Нет пути к файлу')
        const fileResp = await fetch(mediaUrl)
        const blob = await fileResp.blob()
        const ext = track.file_path.split('.').pop() || 'mp3'
        const fd = new FormData()
        fd.append('file', blob, `${track.artist} - ${track.title}.${ext}`)
        fd.append('added_by', nickname)
        const upRes = await fetch(`${roomBaseUrl}/api/rooms/${roomCode}/queue/upload`, {
          method: 'POST',
          body: fd
        })
        if (!upRes.ok) {
          const errData = (await upRes.json().catch(() => ({}))) as { detail?: string }
          throw new Error(errData.detail || 'Не удалось загрузить трек в комнату')
        }
        useAppStore.getState().showToast(`«${track.title}» загружен в очередь комнаты`, 'success')
      } catch (err) {
        useAppStore.getState().showToast(
          err instanceof Error ? err.message : 'Ошибка добавления в комнату',
          'error'
        )
      }
    },

    addPlaylistToRoom: async (playlistId, playlistName, options) => {
      const { mode, roomBaseUrl, roomCode, nickname, roomState } = get()
      if (mode === 'idle' || !roomBaseUrl || !roomCode) {
        useAppStore.getState().showToast('Сначала создайте комнату или подключитесь к ней', 'info')
        return 0
      }

      try {
        const plTracks = await window.api.playlists.getTracks(playlistId)
        const validTracks = plTracks.filter((t) => Boolean(t.file_path))
        if (validTracks.length === 0) {
          useAppStore
            .getState()
            .showToast(`В плейлисте «${playlistName}» нет локальных аудиофайлов`, 'info')
          return 0
        }

        const wasEmpty = (roomState?.queue.length ?? 0) === 0

        if (mode === 'host') {
          if (isCloudRoomBase(roomBaseUrl)) {
            const localBase = await getLocalBackendUrl()
            const batch = validTracks.slice(0, 15)
            let addedCount = 0
            let lastState: RoomStateSnapshot | null = null
            for (const t of batch) {
              const upRes = await fetch(`${localBase}/api/rooms/push-to-cloud`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  cloud_url: roomBaseUrl,
                  code: roomCode,
                  track_id: t.id,
                  added_by: nickname
                })
              })
              if (upRes.ok) {
                const d = (await upRes.json()) as { item?: RoomQueueItem; state?: RoomStateSnapshot }
                if (d.item) lastHostItemIdByTrackId.set(t.id, d.item.item_id)
                if (d.state) lastState = d.state
                addedCount += 1
              }
            }
            if (lastState) set({ roomState: lastState })
            if (addedCount > 0 && (options?.playFirst || wasEmpty)) {
              await usePlayerStore.getState().playTrack(batch[0], batch)
              await pushHostPlayback(true)
            }
            useAppStore
              .getState()
              .showToast(`Плейлист «${playlistName}» добавлен (${addedCount} треков)`, 'success')
            return addedCount
          }

          const res = await fetch(`${roomBaseUrl}/api/rooms/${roomCode}/queue/local-batch`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              track_ids: validTracks.map((t) => t.id),
              added_by: nickname
            })
          })
          if (!res.ok) throw new Error('Не удалось добавить плейлист в комнату')
          const data = (await res.json()) as {
            items?: RoomQueueItem[]
            added_count?: number
            state?: RoomStateSnapshot
          }
          const addedItems = data.items ?? []
          for (const item of addedItems) {
            if (item.track_id) lastHostItemIdByTrackId.set(item.track_id, item.item_id)
          }
          if (data.state) set({ roomState: data.state })

          const addedCount = data.added_count ?? addedItems.length
          if (addedCount > 0 && (options?.playFirst || wasEmpty)) {
            await usePlayerStore.getState().playTrack(validTracks[0], validTracks)
            await pushHostPlayback(true)
          }

          useAppStore
            .getState()
            .showToast(`Плейлист «${playlistName}» добавлен (${addedCount} треков)`, 'success')
          return addedCount
        }

        // Guest: upload tracks sequentially (capped at 15 per batch to keep tunnel snappy)
        const batch = validTracks.slice(0, 15)
        let uploaded = 0
        for (const t of batch) {
          if (!t.file_path) continue
          const mediaUrl = toMediaUrl(t.file_path)
          if (!mediaUrl) continue
          const fileResp = await fetch(mediaUrl)
          const blob = await fileResp.blob()
          const ext = t.file_path.split('.').pop() || 'mp3'
          const fd = new FormData()
          fd.append('file', blob, `${t.artist} - ${t.title}.${ext}`)
          fd.append('added_by', nickname)
          const upRes = await fetch(`${roomBaseUrl}/api/rooms/${roomCode}/queue/upload`, {
            method: 'POST',
            body: fd
          })
          if (upRes.ok) uploaded += 1
        }
        const suffix =
          validTracks.length > 15 ? ` (первые ${uploaded} из ${validTracks.length})` : ` (${uploaded})`
        useAppStore
          .getState()
          .showToast(`Плейлист «${playlistName}» загружен в комнату${suffix}`, 'success')
        return uploaded
      } catch (err) {
        useAppStore.getState().showToast(
          err instanceof Error ? err.message : 'Ошибка добавления плейлиста',
          'error'
        )
        return 0
      }
    },

    playRoomItem: async (itemId) => {
      const { mode, roomState } = get()
      if (!roomState) return
      const item = roomState.queue.find((q) => q.item_id === itemId)
      if (!item) return

      if (mode === 'host') {
        const player = usePlayerStore.getState()
        const library = useAppStore.getState().tracks
        if (item.track_id) {
          const local = library.find((t) => t.id === item.track_id)
          if (local) {
            player.playTrack(local, library)
            return
          }
        }
        if (get().roomBaseUrl) {
          const syn = toSyntheticTrack(get().roomBaseUrl!, item)
          player.playTrack(syn, [syn], `Комната ${get().roomCode ?? ''}`)
          await fetch(`${get().roomBaseUrl}/api/rooms/${get().roomCode}/playback`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ current_item_id: item.item_id, position: 0, is_playing: true })
          })
        }
      } else {
        sendWs({ type: 'control', action: 'play_item', payload: { item_id: itemId } })
      }
    },

    removeRoomItem: async (itemId) => {
      const { mode, roomBaseUrl, roomCode } = get()
      if (mode !== 'host' || !roomBaseUrl || !roomCode) return
      const res = await fetch(`${roomBaseUrl}/api/rooms/${roomCode}/queue/${itemId}`, {
        method: 'DELETE'
      })
      if (res.ok) {
        set({ roomState: (await res.json()) as RoomStateSnapshot })
      }
    },

    updateRoomSettings: async (patch) => {
      const { mode, roomBaseUrl, roomCode } = get()
      if (mode !== 'host' || !roomBaseUrl || !roomCode) return
      const res = await fetch(`${roomBaseUrl}/api/rooms/${roomCode}/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch)
      })
      if (res.ok) {
        set({ roomState: (await res.json()) as RoomStateSnapshot })
      }
    },

    sendGuestControl: (action, payload = {}) => {
      sendWs({ type: 'control', action, payload })
    },

    sendChat: (text) => {
      const clean = text.trim()
      if (!clean) return
      sendWs({ type: 'chat', text: clean })
    },

    sendReaction: (emoji) => {
      sendWs({ type: 'reaction', emoji })
    },

    saveRemoteTrack: async (item) => {
      const baseUrl = get().roomBaseUrl
      if (!baseUrl) return
      const audioUrl = toAbsoluteUrl(baseUrl, item.audio_url)
      const coverUrl = toAbsoluteUrl(baseUrl, item.cover_url)
      if (!audioUrl) return

      set((s) => ({ savingItemIds: { ...s.savingItemIds, [item.item_id]: true } }))
      try {
        const localBase = await getLocalBackendUrl()
        const res = await fetch(`${localBase}/api/rooms/save-track`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            audio_url: audioUrl,
            cover_url: coverUrl,
            title: item.title,
            artist: item.artist,
            album: item.album,
            source_url: item.source_url ?? null
          })
        })
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { detail?: string }
          throw new Error(data.detail || 'Не удалось сохранить трек')
        }
        await useAppStore.getState().refreshTracks()
        useAppStore.getState().showToast(`«${item.title}» сохранён в вашу медиатеку!`, 'success')
      } catch (err) {
        useAppStore.getState().showToast(
          err instanceof Error ? err.message : 'Ошибка сохранения трека',
          'error'
        )
      } finally {
        set((s) => {
          const next = { ...s.savingItemIds }
          delete next[item.item_id]
          return { savingItemIds: next }
        })
      }
    },

    saveSharedTrackUrl: async (shareUrl) => {
      try {
        const localBase = await getLocalBackendUrl()
        const res = await fetch(`${localBase}/api/rooms/save-track`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ share_url: shareUrl.trim() })
        })
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { detail?: string }
          throw new Error(data.detail || 'Не удалось импортировать трек друга')
        }
        const data = (await res.json()) as { track?: Track }
        await useAppStore.getState().refreshTracks()
        if (data.track) {
          useAppStore
            .getState()
            .showToast(`«${data.track.title}» сохранён в вашу медиатеку!`, 'success')
          return data.track
        }
        return null
      } catch (err) {
        useAppStore.getState().showToast(
          err instanceof Error ? err.message : 'Ошибка загрузки трека друга',
          'error'
        )
        return null
      }
    },

    openShareModal: async (track) => {
      set({
        sharingTrack: track,
        shareInfo: null,
        shareLoading: true,
        shareError: null
      })

      try {
        const localBase = await getLocalBackendUrl()

        // Prefer permanent Cloud DE server for instant share links (no Cloudflare tunnel!)
        const online = await getOnlineApiBase(localBase)
        if (online.isCloud && track.id > 0 && track.file_path) {
          const cRes = await fetch(`${localBase}/api/share/push-to-cloud`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              cloud_url: online.baseUrl,
              track_id: track.id,
              ttl_hours: 24
            })
          })
          if (cRes.ok) {
            const cInfo = (await cRes.json()) as ShareTrackInfo
            set({ shareInfo: cInfo, shareLoading: false })
            return
          }
        }

        // Fallback: local backend + Cloudflare quick tunnel
        if (tunnelPollTimer) clearInterval(tunnelPollTimer)
        tunnelPollTimer = setInterval(() => {
          void get().refreshTunnelStatus()
        }, 700)

        let publicBase: string | null = null
        let lanBase = 'http://127.0.0.1:18473'
        try {
          const tRes = await fetch(`${localBase}/api/tunnel/start`, { method: 'POST' })
          if (tRes.ok) {
            const tStatus = (await tRes.json()) as TunnelStatus
            set({ tunnelStatus: tStatus })
            publicBase = tStatus.public_url
            lanBase = tStatus.lan_url || lanBase
          }
        } finally {
          if (tunnelPollTimer) {
            clearInterval(tunnelPollTimer)
            tunnelPollTimer = null
          }
        }

        const res = await fetch(`${localBase}/api/share/create`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ track_id: track.id, ttl_hours: 24 })
        })
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { detail?: string }
          throw new Error(data.detail || 'Не удалось создать ссылку на трек')
        }
        const info = (await res.json()) as ShareTrackInfo
        const enriched: ShareTrackInfo = {
          ...info,
          public_url: publicBase ? `${publicBase}/share/${info.token}` : null,
          lan_url: `${lanBase}/share/${info.token}`
        }
        set({ shareInfo: enriched, shareLoading: false })
      } catch (err) {
        set({
          shareLoading: false,
          shareError: err instanceof Error ? err.message : 'Ошибка создания ссылки'
        })
      }
    },

    closeShareModal: () => {
      set({
        sharingTrack: null,
        shareInfo: null,
        shareLoading: false,
        shareError: null
      })
    }
  }
})
