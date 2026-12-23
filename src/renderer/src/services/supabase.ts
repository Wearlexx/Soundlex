import { createClient } from '@supabase/supabase-js'

export const SUPABASE_URL = 'https://fcnhqohofvyvunjuqwje.supabase.co'
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_4MN4AfYMM-vSoXSUzs2K2Q_ihFGayFX'

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false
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
