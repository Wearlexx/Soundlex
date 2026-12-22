import { app, type BrowserWindow } from 'electron'
import DiscordRPC, { type Presence } from 'discord-rpc'
import fs from 'fs'
import path from 'path'
import type { DiscordConfig, DiscordStatus, PlayerSyncState } from '@shared/types'

export const DEFAULT_DISCORD_CLIENT_ID = '1347892154602242129'

const DEFAULT_CONFIG: DiscordConfig = {
  enabled: true,
  clientId: DEFAULT_DISCORD_CLIENT_ID
}

const RECONNECT_DELAY_MS = 15000

let config: DiscordConfig = { ...DEFAULT_CONFIG }
let client: DiscordRPC.Client | null = null
let connected = false
let connecting = false
let lastError: string | null = null
let reconnectTimer: ReturnType<typeof setTimeout> | null = null
let mainWindowGetter: (() => BrowserWindow | null) | null = null
let latestState: PlayerSyncState | null = null
let lastSentSignature = ''
let lastSentEndSec: number | null = null
let isDestroyed = false

function getConfigPath(): string {
  return path.join(app.getPath('userData'), 'discord-config.json')
}

function loadConfig(): DiscordConfig {
  try {
    const file = getConfigPath()
    if (!fs.existsSync(file)) return { ...DEFAULT_CONFIG }
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as Partial<DiscordConfig>
    const clientId =
      typeof raw.clientId === 'string' && raw.clientId.trim().length > 0
        ? raw.clientId.trim()
        : DEFAULT_DISCORD_CLIENT_ID
    return {
      enabled: typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_CONFIG.enabled,
      clientId
    }
  } catch {
    return { ...DEFAULT_CONFIG }
  }
}

function saveConfig(next: DiscordConfig): void {
  try {
    const file = getConfigPath()
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify(next, null, 2), 'utf-8')
  } catch {
    // Ignore persistence errors
  }
}

function sanitizeField(value: string | undefined | null, fallback: string): string {
  const cleaned = (value ?? '').trim() || fallback
  const bounded = cleaned.length > 128 ? `${cleaned.slice(0, 125)}...` : cleaned
  return bounded.length < 2 ? `${bounded} ` : bounded
}

function formatModeLabel(state: PlayerSyncState): string {
  const effect = state.audioEffect
  if (!effect) return 'Normal'
  if (effect.preset === 'slowed') return 'Slowed'
  if (effect.preset === 'nightcore') return 'Nightcore'
  if (effect.preset === 'custom') return `Custom ${effect.speed.toFixed(2)}x`
  return 'Normal'
}

export function buildDiscordActivity(
  state: PlayerSyncState,
  nowMs = Date.now()
): Presence | null {
  if (!state.track) return null

  const title = sanitizeField(state.track.title, 'SoundWave')
  const artistRaw = (state.track.artist || 'Unknown Artist').trim() || 'Unknown Artist'
  const stateLine = state.isPlaying
    ? sanitizeField(artistRaw, 'Unknown Artist')
    : sanitizeField(`${artistRaw} • Пауза`, 'Пауза')

  const modeLabel = formatModeLabel(state)
  const activity: Presence = {
    details: title,
    state: stateLine,
    largeImageKey: 'logo',
    largeImageText: `LocalWave Player • ${modeLabel}`,
    smallImageText: state.isPlaying ? 'Воспроизведение' : 'Пауза',
    instance: false
  }

  if (state.isPlaying && Number.isFinite(state.duration) && state.duration > 0) {
    const speed = Math.max(0.5, state.audioEffect?.speed ?? 1)
    const remainingSec = Math.max(0, state.duration - Math.max(0, state.currentTime)) / speed
    // discord-rpc expects milliseconds (or Date) and rejects values > 2147483647000
    activity.endTimestamp = Math.round(nowMs + remainingSec * 1000)
  }

  return activity
}

function notifyStatus(): void {
  const win = mainWindowGetter?.()
  if (win && !win.isDestroyed()) {
    win.webContents.send('discord:status-changed', getDiscordStatus())
  }
}

function clearReconnectTimer(): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
}

function scheduleReconnect(): void {
  if (isDestroyed || !config.enabled || reconnectTimer) return
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    void connect()
  }, RECONNECT_DELAY_MS)
}

function resetSentCache(): void {
  lastSentSignature = ''
  lastSentEndSec = null
}

async function disconnectClient(clearFirst: boolean): Promise<void> {
  clearReconnectTimer()
  const activeClient = client
  client = null
  const wasConnected = connected
  connected = false
  connecting = false
  resetSentCache()

  if (activeClient) {
    if (clearFirst && wasConnected) {
      try {
        await activeClient.clearActivity()
      } catch {
        // Ignore IPC errors while disconnecting/offline
      }
    }
    try {
      await activeClient.destroy()
    } catch {
      // Ignore destroy errors
    }
  }
}

function pushActivity(state: PlayerSyncState | null, force = false): void {
  if (!client || !connected || !config.enabled) return
  if (!state || !state.track) {
    if (force || lastSentSignature !== 'EMPTY') {
      lastSentSignature = 'EMPTY'
      lastSentEndSec = null
      void client.clearActivity().catch(() => {
        // Ignore offline errors
      })
    }
    return
  }

  const activity = buildDiscordActivity(state)
  if (!activity) return

  const speed = state.audioEffect?.speed ?? 1
  const preset = state.audioEffect?.preset ?? 'normal'
  const sig = `${state.track.id}|${state.isPlaying ? 1 : 0}|${preset}|${speed.toFixed(2)}|${state.track.title}|${state.track.artist}`
  const newEndSec =
    typeof activity.endTimestamp === 'number' ? Math.round(activity.endTimestamp / 1000) : null

  const seekJumped =
    newEndSec !== null && lastSentEndSec !== null
      ? Math.abs(newEndSec - lastSentEndSec) >= 2
      : newEndSec !== lastSentEndSec

  if (!force && sig === lastSentSignature && !seekJumped) {
    return
  }

  lastSentSignature = sig
  lastSentEndSec = newEndSec

  void client.setActivity(activity).catch(() => {
    // Ignore transient RPC send errors when Discord closes
  })
}

async function connect(): Promise<void> {
  if (isDestroyed || !config.enabled || connecting || connected) return

  const clientId = config.clientId.trim()
  if (!/^\d{17,20}$/.test(clientId)) {
    lastError = 'Некорректный Discord Client ID (ожидается 17–20 цифр)'
    notifyStatus()
    return
  }

  connecting = true
  try {
    const rpc = new DiscordRPC.Client({ transport: 'ipc' })
    client = rpc

    rpc.on('ready', () => {
      if (client !== rpc) return
      connected = true
      connecting = false
      lastError = null
      resetSentCache()
      notifyStatus()
      pushActivity(latestState, true)
    })

    rpc.on('disconnected', () => {
      if (client !== rpc) return
      connected = false
      connecting = false
      client = null
      lastError = 'Discord не запущен'
      resetSentCache()
      notifyStatus()
      scheduleReconnect()
    })

    rpc.on('error', () => {
      if (client !== rpc) return
      connected = false
      connecting = false
      lastError = 'Discord не запущен'
      notifyStatus()
    })

    await rpc.login({ clientId })
  } catch {
    if (client) {
      try {
        await client.destroy()
      } catch {
        // Ignore
      }
      client = null
    }
    connected = false
    connecting = false
    lastError = 'Discord не запущен'
    resetSentCache()
    notifyStatus()
    scheduleReconnect()
  }
}

export function initDiscordRpc(getMainWindow: () => BrowserWindow | null): void {
  isDestroyed = false
  mainWindowGetter = getMainWindow
  config = loadConfig()
  if (config.enabled) {
    void connect()
  } else {
    lastError = null
  }
}

export function getDiscordConfig(): DiscordConfig {
  return { ...config }
}

export function getDiscordStatus(): DiscordStatus {
  return {
    enabled: config.enabled,
    connected,
    clientId: config.clientId,
    lastError: config.enabled ? lastError : null
  }
}

export async function setDiscordConfig(
  updates: Partial<DiscordConfig>
): Promise<DiscordStatus> {
  const prevEnabled = config.enabled
  const prevClientId = config.clientId

  const nextEnabled =
    typeof updates.enabled === 'boolean' ? updates.enabled : config.enabled
  const nextClientId =
    typeof updates.clientId === 'string' && updates.clientId.trim().length > 0
      ? updates.clientId.trim()
      : config.clientId

  config = { enabled: nextEnabled, clientId: nextClientId }
  saveConfig(config)

  if (!nextEnabled) {
    lastError = null
    await disconnectClient(true)
    notifyStatus()
    return getDiscordStatus()
  }

  if (!prevEnabled || prevClientId !== nextClientId) {
    await disconnectClient(prevEnabled)
    notifyStatus()
    if (!isDestroyed) {
      void connect()
    }
  } else {
    notifyStatus()
  }

  return getDiscordStatus()
}

export function updateDiscordPresence(state: PlayerSyncState): void {
  latestState = state
  if (!config.enabled || !connected || !client) return
  pushActivity(state, false)
}

export async function clearDiscordActivity(): Promise<void> {
  resetSentCache()
  if (client && connected) {
    try {
      await client.clearActivity()
    } catch {
      // Ignore offline errors
    }
  }
}

export async function destroyDiscordRpc(): Promise<void> {
  isDestroyed = true
  await disconnectClient(true)
}
