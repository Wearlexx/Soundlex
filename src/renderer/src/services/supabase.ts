import { createClient } from '@supabase/supabase-js'

export const SUPABASE_URL = 'https://fcnhqohofvyvunjuqwje.supabase.co'
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_4MN4AfYMM-vSoXSUzs2K2Q_ihFGayFX'
export const SOCIAL_AUTH_FUNCTION_URL = `${SUPABASE_URL}/functions/v1/social-auth`

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
    flowType: 'pkce'
  }
})

export function normalizeUsername(raw: string): string {
  return raw.trim().replace(/^@+/, '').toLowerCase()
}

export function validateUsername(raw: string): string | null {
  const clean = normalizeUsername(raw)
  if (!/^[a-z0-9_]{3,24}$/.test(clean)) {
    return null
  }
  return clean
}

export function usernameToInternalEmail(username: string): string {
  const clean = normalizeUsername(username)
  return `${clean}@users.soundlex.app`
}

export function isUserOnline(lastSeenIso: string | null | undefined): boolean {
  if (!lastSeenIso) return false
  const ts = Date.parse(lastSeenIso)
  if (!Number.isFinite(ts)) return false
  return Date.now() - ts < 2 * 60 * 1000
}

export function formatLastSeenRu(lastSeenIso: string | null | undefined): string {
  if (!lastSeenIso) return 'Не в сети'
  const ts = Date.parse(lastSeenIso)
  if (!Number.isFinite(ts)) return 'Не в сети'
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (diffSec < 120) return 'В сети'
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `Был(а) ${diffMin} мин назад`
  const diffHours = Math.floor(diffMin / 60)
  if (diffHours < 24) return `Был(а) ${diffHours} ч назад`
  const diffDays = Math.floor(diffHours / 24)
  if (diffDays === 1) return 'Был(а) вчера'
  if (diffDays < 30) return `Был(а) ${diffDays} дн назад`
  return 'Был(а) давно'
}
