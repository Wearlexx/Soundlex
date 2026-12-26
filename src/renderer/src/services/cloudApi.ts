export const DEFAULT_CLOUD_API_URL = 'https://2-26-80-220.sslip.io'
const STORAGE_ENABLED_KEY = 'soundlex_cloud_api_enabled'
const HEALTH_TTL_MS = 60_000
const HEALTH_TIMEOUT_MS = 3_500

export interface CloudHealthStatus {
  online: boolean
  region?: string
  latencyMs?: number
  version?: string
  checkedAt: number
}

let cachedHealth: CloudHealthStatus | null = null
let inFlightCheck: Promise<CloudHealthStatus> | null = null

export function isCloudApiEnabled(): boolean {
  try {
    if (typeof localStorage === 'undefined') return true
    const raw = localStorage.getItem(STORAGE_ENABLED_KEY)
    return raw === null ? true : raw === 'true'
  } catch {
    return true
  }
}

export function setCloudApiEnabled(enabled: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_ENABLED_KEY, enabled ? 'true' : 'false')
    }
  } catch {
    // Ignore storage errors
  }
  cachedHealth = null
}

export function getCachedCloudHealth(): CloudHealthStatus | null {
  return cachedHealth
}

export async function checkCloudHealth(force = false): Promise<CloudHealthStatus> {
  if (!isCloudApiEnabled()) {
    const status: CloudHealthStatus = { online: false, checkedAt: Date.now() }
    cachedHealth = status
    return status
  }

  const now = Date.now()
  if (!force && cachedHealth && now - cachedHealth.checkedAt < HEALTH_TTL_MS) {
    return cachedHealth
  }

  if (inFlightCheck && !force) return inFlightCheck

  const run = async (): Promise<CloudHealthStatus> => {
    const started = performance.now()
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), HEALTH_TIMEOUT_MS)
    try {
      const res = await fetch(`${DEFAULT_CLOUD_API_URL}/api/cloud/health`, {
        signal: ctrl.signal,
        cache: 'no-store'
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = (await res.json()) as { status?: string; region?: string; version?: string }
      const status: CloudHealthStatus = {
        online: data.status === 'ok',
        region: data.region || 'DE',
        version: data.version,
        latencyMs: Math.round(performance.now() - started),
        checkedAt: Date.now()
      }
      cachedHealth = status
      return status
    } catch {
      const status: CloudHealthStatus = {
        online: false,
        checkedAt: Date.now()
      }
      cachedHealth = status
      return status
    } finally {
      clearTimeout(timer)
      if (inFlightCheck === pending) inFlightCheck = null
    }
  }

  const pending = run()
  inFlightCheck = pending
  return pending
}

export async function getOnlineApiBase(
  fallbackLocalUrl: string
): Promise<{ baseUrl: string; isCloud: boolean }> {
  if (isCloudApiEnabled()) {
    const health = await checkCloudHealth(false)
    if (health.online) {
      return { baseUrl: DEFAULT_CLOUD_API_URL, isCloud: true }
    }
  }
  return { baseUrl: fallbackLocalUrl, isCloud: false }
}
