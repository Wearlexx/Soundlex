import { app, type BrowserWindow } from 'electron'
import DiscordRPC, { type Presence } from 'discord-rpc'
import fs from 'fs'
import path from 'path'
import type { DiscordConfig, DiscordStatus, PlayerSyncState, Track } from '@shared/types'
import {
  clearItunesPublicCoverCache,
  getTrackPublicCoverUrl,
  updateTrackPublicCoverUrl
} from './db'

export const DISCORD_CLIENT_ID = '1584914664813502548'

const APP_ICON_URL = 'https://raw.githubusercontent.com/Wearlexx/Soundlex/master/build/icon.png'

const COVER_CACHE_VERSION = 2

const DEFAULT_CONFIG: DiscordConfig = {
  enabled: true
}

const RECONNECT_DELAY_MS = 15000
const ITUNES_TIMEOUT_MS = 5000

const NOISE_BRACKET_RE =
  /[\(\[\{][^\)\]\}]*(?:slowed|reverb|nightcore|sped\s*up|speed\s*up|official|video|music\s*video|audio|lyrics?|visualizer|bass\s*boost(?:ed)?|8d|hq|hd|4k|remaster(?:ed)?|version|edit|looped|feat\.?|ft\.?|featuring|prod\.?|with\s+)[^\)\]\}]*[\)\]\}]/gi
const TRAILING_FEAT_RE = /\s+(?:feat\.?|ft\.?|featuring|prod\.?)\s+.*$/i
const EDGE_PUNCT_RE = /^[\s\-–—|:;,]+|[\s\-–—|:;,]+$/g
const MULTI_SPACE_RE = /\s{2,}/g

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
let liveAppName = 'Soundlex'

async function refreshLiveAppName(): Promise<string> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 4000)
  try {
    const res = await fetch(`https://discord.com/api/v10/applications/${DISCORD_CLIENT_ID}/rpc`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal
    })
    if (res.ok) {
      const data = (await res.json()) as { name?: unknown }
      if (typeof data?.name === 'string' && data.name.trim().length > 0) {
        liveAppName = data.name.trim()
      }
    }
  } catch {
    // Keep existing liveAppName if offline
  } finally {
    clearTimeout(timeout)
  }
  return liveAppName
}

const resolvedCoverCache = new Map<number, string | null>()
const inFlightCoverLookups = new Set<number>()

let coverCacheVersion = 0

function getConfigPath(): string {
  return path.join(app.getPath('userData'), 'discord-config.json')
}

function loadConfig(): DiscordConfig {
  try {
    const file = getConfigPath()
    if (!fs.existsSync(file)) return { ...DEFAULT_CONFIG }
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as Record<string, unknown>
    const loaded: DiscordConfig = {
      enabled: typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_CONFIG.enabled
    }
    coverCacheVersion =
      typeof raw.coverCacheVersion === 'number' && Number.isFinite(raw.coverCacheVersion)
        ? raw.coverCacheVersion
        : 0
    if ('clientId' in raw) {
      saveConfig(loaded)
    }
    return loaded
  } catch {
    coverCacheVersion = 0
    return { ...DEFAULT_CONFIG }
  }
}

function saveConfig(next: DiscordConfig): void {
  try {
    const file = getConfigPath()
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(
      file,
      JSON.stringify(
        { enabled: Boolean(next.enabled), coverCacheVersion },
        null,
        2
      ),
      'utf-8'
    )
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
  if (effect.preset === 'slowed') return 'Slowed + Reverb'
  if (effect.preset === 'nightcore') return 'Nightcore'
  if (effect.preset === 'custom') return `Custom ${effect.speed.toFixed(2)}x`
  return 'Normal'
}

function cleanTextPart(value: string | undefined | null): string {
  if (!value) return ''
  let cleaned = value.replace(NOISE_BRACKET_RE, ' ')
  cleaned = cleaned.replace(TRAILING_FEAT_RE, ' ')
  cleaned = cleaned.replace(MULTI_SPACE_RE, ' ')
  cleaned = cleaned.replace(EDGE_PUNCT_RE, '').trim()
  return cleaned
}

export function cleanItunesSearchQuery(title: string, artist?: string | null): string {
  const cleanTitle = cleanTextPart(title)
  const rawArtist = cleanTextPart(artist)
  const cleanArtist =
    rawArtist && rawArtist.toLowerCase() !== 'unknown artist' ? rawArtist : ''

  if (!cleanTitle) return cleanArtist
  if (!cleanArtist) return cleanTitle
  if (cleanTitle.toLowerCase().includes(cleanArtist.toLowerCase())) {
    return cleanTitle
  }
  return `${cleanArtist} ${cleanTitle}`
}

function tokenizeNormalized(value: string | undefined | null): string[] {
  if (!value) return []
  return cleanTextPart(value)
    .toLowerCase()
    .split(/[^a-zа-яё0-9]+/i)
    .filter((tok) => tok.length >= 2)
}

function normalizeCompact(value: string | undefined | null): string {
  return cleanTextPart(value)
    .toLowerCase()
    .replace(/[^a-zа-яё0-9]+/gi, '')
}

function computeTokenOverlap(expected: string[], actual: string[]): number {
  if (expected.length === 0) return 0
  const actualSet = new Set(actual)
  let hits = 0
  for (const tok of expected) {
    if (actualSet.has(tok)) hits += 1
  }
  return hits / expected.length
}

export function extractYoutubeId(sourceUrl?: string | null): string | null {
  if (!sourceUrl) return null
  const raw = sourceUrl.trim()
  const idRe = /^[A-Za-z0-9_-]{11}$/
  try {
    const parsed = new URL(raw)
    const host = parsed.hostname.toLowerCase()
    if (host.includes('youtu.be')) {
      const id = parsed.pathname.replace(/^\/+/, '').split('/')[0]
      return idRe.test(id) ? id : null
    }
    if (host.includes('youtube.com')) {
      const v = parsed.searchParams.get('v')
      if (v && idRe.test(v)) return v
      const parts = parsed.pathname.split('/').filter(Boolean)
      const markerIdx = parts.findIndex((p) =>
        p === 'shorts' || p === 'embed' || p === 'live' || p === 'v'
      )
      if (markerIdx >= 0 && parts[markerIdx + 1] && idRe.test(parts[markerIdx + 1])) {
        return parts[markerIdx + 1]
      }
    }
  } catch {
    return null
  }
  return null
}

async function queryItunesArtwork(
  term: string,
  expectedTitle: string,
  expectedArtist: string,
  fetchImpl: typeof fetch
): Promise<string | null> {
  if (!term || term.trim().length < 2) return null
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(term.trim())}&entity=song&limit=8`
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), ITUNES_TIMEOUT_MS)

  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal
    })
    if (!res.ok) return null
    const data = (await res.json()) as {
      results?: Array<{
        artworkUrl100?: unknown
        trackName?: unknown
        artistName?: unknown
      }>
    }
    const results = Array.isArray(data?.results) ? data.results : []
    if (results.length === 0) return null

    const expTitleCompact = normalizeCompact(expectedTitle)
    const expArtistCompact = normalizeCompact(expectedArtist)
    const expTitleTokens = tokenizeNormalized(expectedTitle)
    const expArtistTokens = tokenizeNormalized(expectedArtist)

    let bestScore = -1
    let bestUrl: string | null = null

    for (const item of results) {
      const rawArt = typeof item?.artworkUrl100 === 'string' ? item.artworkUrl100.trim() : ''
      if (!rawArt) continue

      const candTitleRaw = typeof item?.trackName === 'string' ? item.trackName : ''
      const candArtistRaw = typeof item?.artistName === 'string' ? item.artistName : ''
      const candTitleCompact = normalizeCompact(candTitleRaw)
      const candArtistCompact = normalizeCompact(candArtistRaw)
      const candTitleTokens = tokenizeNormalized(candTitleRaw)
      const candArtistTokens = tokenizeNormalized(candArtistRaw)

      // Strict artist check when artist is known — never show a cover from a completely different artist
      let artistScore = 0
      if (expArtistCompact) {
        const artistExact = candArtistCompact === expArtistCompact
        const artistSub =
          candArtistCompact.includes(expArtistCompact) ||
          expArtistCompact.includes(candArtistCompact)
        const artistOverlap = computeTokenOverlap(expArtistTokens, candArtistTokens)
        if (!artistExact && !artistSub && artistOverlap < 0.6) {
          continue
        }
        artistScore = artistExact ? 60 : artistSub ? 45 : Math.round(artistOverlap * 38)
      }

      // Strict title check
      const titleExact = Boolean(expTitleCompact && candTitleCompact === expTitleCompact)
      const titleSub = Boolean(
        expTitleCompact &&
          (candTitleCompact.includes(expTitleCompact) ||
            expTitleCompact.includes(candTitleCompact))
      )
      const titleOverlap = computeTokenOverlap(expTitleTokens, candTitleTokens)
      if (!titleExact && !titleSub && titleOverlap < 0.5) {
        continue
      }
      const titleScore = titleExact ? 60 : titleSub ? 42 : Math.round(titleOverlap * 35)

      let hiRes = rawArt.replace(/100x100/g, '512x512')
      if (hiRes.startsWith('http://')) {
        hiRes = `https://${hiRes.slice('http://'.length)}`
      }
      if (!hiRes.startsWith('https://') || hiRes.length > 256) continue

      const totalScore = artistScore + titleScore
      if (totalScore > bestScore) {
        bestScore = totalScore
        bestUrl = hiRes
      }
    }

    return bestUrl
  } catch {
    return null
  } finally {
    clearTimeout(timeout)
  }
}

export async function fetchItunesCoverUrl(
  title: string,
  artist?: string | null,
  sourceUrl?: string | null,
  fetchImpl: typeof fetch = fetch
): Promise<string | null> {
  const cleanTitle = cleanTextPart(title)
  const rawArtist = cleanTextPart(artist)
  const cleanArtist =
    rawArtist && rawArtist.toLowerCase() !== 'unknown artist' ? rawArtist : ''

  const cleanQuery = cleanItunesSearchQuery(title, artist)
  const verified = await queryItunesArtwork(cleanQuery, cleanTitle, cleanArtist, fetchImpl)
  if (verified) return verified

  // Only allow title-only search when artist is genuinely unknown
  if (!cleanArtist && cleanTitle.length >= 3) {
    const titleOnly = await queryItunesArtwork(cleanTitle, cleanTitle, '', fetchImpl)
    if (titleOnly) return titleOnly
  }

  // Authentic YouTube thumbnail fallback instead of a mismatched iTunes release
  const ytId = extractYoutubeId(sourceUrl)
  if (ytId) {
    return `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`
  }

  return null
}

function readDbPublicCoverSafe(trackId: number): string | null {
  if (!Number.isFinite(trackId) || trackId <= 0) return null
  try {
    return getTrackPublicCoverUrl(trackId)
  } catch {
    return null
  }
}

function saveDbPublicCoverSafe(trackId: number, url: string): void {
  if (!Number.isFinite(trackId) || trackId <= 0) return
  try {
    updateTrackPublicCoverUrl(trackId, url)
  } catch {
    // Ignore if DB is closed during shutdown
  }
}

export function resolveLargeImageKey(track: Track): string {
  const direct = track.public_cover_url?.trim()
  if (direct && direct.startsWith('https://') && direct.length <= 256) {
    return direct
  }

  if (resolvedCoverCache.has(track.id)) {
    const cached = resolvedCoverCache.get(track.id)
    if (cached && cached.startsWith('https://') && cached.length <= 256) {
      return cached
    }
    return APP_ICON_URL
  }

  const fromDb = readDbPublicCoverSafe(track.id)
  if (fromDb && fromDb.startsWith('https://') && fromDb.length <= 256) {
    resolvedCoverCache.set(track.id, fromDb)
    return fromDb
  }

  return APP_ICON_URL
}

function ensureTrackPublicCoverAsync(track: Track): void {
  if (!Number.isFinite(track.id) || track.id <= 0) return
  if (track.public_cover_url?.trim().startsWith('https://')) return
  if (resolvedCoverCache.has(track.id) || inFlightCoverLookups.has(track.id)) return

  const fromDb = readDbPublicCoverSafe(track.id)
  if (fromDb) {
    resolvedCoverCache.set(track.id, fromDb)
    if (latestState?.track?.id === track.id) {
      latestState = {
        ...latestState,
        track: { ...latestState.track, public_cover_url: fromDb }
      }
      pushActivity(latestState, true)
    }
    return
  }

  inFlightCoverLookups.add(track.id)
  void fetchItunesCoverUrl(track.title, track.artist, track.source_url)
    .then((foundUrl) => {
      resolvedCoverCache.set(track.id, foundUrl)
      if (!foundUrl) return
      saveDbPublicCoverSafe(track.id, foundUrl)
      if (!isDestroyed && latestState?.track?.id === track.id) {
        latestState = {
          ...latestState,
          track: { ...latestState.track, public_cover_url: foundUrl }
        }
        pushActivity(latestState, true)
      }
    })
    .finally(() => {
      inFlightCoverLookups.delete(track.id)
    })
}

export function buildDiscordActivity(
  state: PlayerSyncState,
  nowMs = Date.now()
): Presence | null {
  if (!state.track) return null

  const title = sanitizeField(state.track.title, liveAppName)
  const artistRaw = (state.track.artist || 'Unknown Artist').trim() || 'Unknown Artist'
  const stateLine = state.isPlaying
    ? sanitizeField(artistRaw, 'Unknown Artist')
    : sanitizeField(`${artistRaw} • Пауза`, 'Пауза')

  const modeLabel = formatModeLabel(state)
  const activity: Presence = {
    details: title,
    state: stateLine,
    largeImageKey: resolveLargeImageKey(state.track),
    largeImageText: `${liveAppName} • ${modeLabel}`,
    smallImageKey: APP_ICON_URL,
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

  if (activity.largeImageKey === APP_ICON_URL) {
    ensureTrackPublicCoverAsync(state.track)
  }

  const speed = state.audioEffect?.speed ?? 1
  const preset = state.audioEffect?.preset ?? 'normal'
  const sig = `${state.track.id}|${state.isPlaying ? 1 : 0}|${preset}|${speed.toFixed(2)}|${state.track.title}|${state.track.artist}|${activity.largeImageKey ?? ''}`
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

  connecting = true
  try {
    const rpc = new DiscordRPC.Client({ transport: 'ipc' })
    client = rpc

    rpc.on('ready', () => {
      if (client !== rpc) return
      const rpcAppName = (rpc as unknown as { application?: { name?: unknown } }).application?.name
      if (typeof rpcAppName === 'string' && rpcAppName.trim().length > 0) {
        liveAppName = rpcAppName.trim()
      }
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

    await rpc.login({ clientId: DISCORD_CLIENT_ID })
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
  if (coverCacheVersion !== COVER_CACHE_VERSION) {
    try {
      clearItunesPublicCoverCache()
    } catch {
      // Ignore if DB is not ready
    }
    resolvedCoverCache.clear()
    coverCacheVersion = COVER_CACHE_VERSION
    saveConfig(config)
  }
  if (config.enabled) {
    void refreshLiveAppName().finally(() => {
      notifyStatus()
      if (connected && latestState) pushActivity(latestState, true)
    })
    void connect()
  } else {
    lastError = null
  }
}

export function getDiscordConfig(): DiscordConfig {
  return { enabled: config.enabled }
}

export function getDiscordStatus(): DiscordStatus {
  return {
    enabled: config.enabled,
    connected,
    lastError: config.enabled ? lastError : null,
    appName: liveAppName
  }
}

export async function reconnectDiscordRpc(): Promise<DiscordStatus> {
  if (!config.enabled) {
    return getDiscordStatus()
  }
  await disconnectClient(true)
  resolvedCoverCache.clear()
  await refreshLiveAppName()
  notifyStatus()
  if (!isDestroyed) {
    await connect()
  }
  notifyStatus()
  return getDiscordStatus()
}

export async function setDiscordConfig(
  updates: Partial<DiscordConfig>
): Promise<DiscordStatus> {
  const prevEnabled = config.enabled
  const nextEnabled =
    typeof updates.enabled === 'boolean' ? updates.enabled : config.enabled

  config = { enabled: nextEnabled }
  saveConfig(config)

  if (!nextEnabled) {
    lastError = null
    await disconnectClient(true)
    notifyStatus()
    return getDiscordStatus()
  }

  if (!prevEnabled) {
    await disconnectClient(false)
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
