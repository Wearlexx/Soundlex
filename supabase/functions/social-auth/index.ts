// Soundlex Social Auth Edge Function (Supabase / Deno)
// Handles Telegram Bot login/linking, Yandex ID OAuth, and VK ID OAuth (PKCE)
// Deploy with: supabase functions deploy social-auth --no-verify-jwt

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

type CustomProvider = 'telegram' | 'yandex' | 'vk'
type AuthMode = 'login' | 'link'

interface ProviderUserInfo {
  providerUserId: string
  username: string | null
  displayName: string
  avatarUrl: string | null
}

const ALLOWED_REDIRECT_PREFIXES = [
  'http://127.0.0.1:49321/auth/callback',
  'https://soundlex.top/',
  'https://www.soundlex.top/',
  'https://2-26-80-220.sslip.io/',
  'soundlex://auth/callback'
]
const DEFAULT_FALLBACK_REDIRECT = 'http://127.0.0.1:49321/auth/callback'

function isAllowedRedirectUrl(url: string): boolean {
  return ALLOWED_REDIRECT_PREFIXES.some((prefix) => url.startsWith(prefix))
}

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
}

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? ''
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
const TELEGRAM_BOT_TOKEN = (Deno.env.get('TELEGRAM_BOT_TOKEN') ?? '').trim()
const TELEGRAM_BOT_USERNAME = (Deno.env.get('TELEGRAM_BOT_USERNAME') ?? '')
  .trim()
  .replace(/^@+/, '')
const TELEGRAM_WEBHOOK_SECRET = (Deno.env.get('TELEGRAM_WEBHOOK_SECRET') ?? '').trim()
const ANDROID_APK_URL = (
  Deno.env.get('ANDROID_APK_URL') ??
  'https://github.com/Wearlexx/Soundlex-Android/releases/latest/download/Soundlex-Android.apk'
).trim()
const ANDROID_RELEASES_URL = 'https://github.com/Wearlexx/Soundlex-Android/releases'
const WINDOWS_RELEASE_URL = 'https://github.com/Wearlexx/Soundlex/releases/latest'

const WEB_PLAYER_URL = 'https://soundlex.top/web/'

const MAIN_BOTTOM_KEYBOARD = {
  keyboard: [
    [{ text: '🎵 Открыть плеер', web_app: { url: WEB_PLAYER_URL } }],
    [{ text: '📱 Скачать Android APK' }],
    [{ text: '💻 Скачать для Windows' }]
  ],
  resize_keyboard: true,
  is_persistent: true
}

async function ensureTelegramMenuButton(chatId: number): Promise<void> {
  if (!TELEGRAM_BOT_TOKEN) return
  try {
    await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/setChatMenuButton`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        menu_button: {
          type: 'web_app',
          text: '🎵 Плеер',
          web_app: { url: WEB_PLAYER_URL }
        }
      })
    })
  } catch {
    // ignore
  }
}

let cachedApk: { key: string; fileId: string } | null = null
const YANDEX_CLIENT_ID = (Deno.env.get('YANDEX_CLIENT_ID') ?? '').trim()
const YANDEX_CLIENT_SECRET = (Deno.env.get('YANDEX_CLIENT_SECRET') ?? '').trim()
const VK_CLIENT_ID = (Deno.env.get('VK_CLIENT_ID') ?? '').trim()
const VK_CLIENT_SECRET = (Deno.env.get('VK_CLIENT_SECRET') ?? '').trim()

const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false }
})

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' }
  })
}

function redirectResponse(targetUrl: string): Response {
  return new Response(null, {
    status: 302,
    headers: { Location: targetUrl }
  })
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function randomToken(byteLength = 24): string {
  const bytes = new Uint8Array(byteLength)
  crypto.getRandomValues(bytes)
  return base64UrlEncode(bytes)
}

async function sha256Base64Url(input: string): Promise<string> {
  const data = new TextEncoder().encode(input)
  const digest = await crypto.subtle.digest('SHA-256', data)
  return base64UrlEncode(new Uint8Array(digest))
}

function sanitizeUsernameBase(raw: string | null | undefined, fallback: string): string {
  const cleaned = (raw ?? '').toLowerCase().replace(/[^a-z0-9_]/g, '')
  if (cleaned.length >= 3) return cleaned.slice(0, 18)
  const fb = fallback.toLowerCase().replace(/[^a-z0-9_]/g, '')
  return (fb.length >= 3 ? fb : 'soundlex').slice(0, 18)
}

async function allocateUniqueUsername(baseRaw: string | null | undefined, fallback: string): Promise<string> {
  const base = sanitizeUsernameBase(baseRaw, fallback)
  const { data: taken } = await admin
    .from('profiles')
    .select('id')
    .ilike('username', base)
    .maybeSingle()
  if (!taken) return base

  for (let i = 0; i < 6; i++) {
    const suffix = randomToken(3).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 4) || String(i + 1)
    const candidate = `${base.slice(0, 19)}_${suffix}`.slice(0, 24)
    const { data: exists } = await admin
      .from('profiles')
      .select('id')
      .ilike('username', candidate)
      .maybeSingle()
    if (!exists) return candidate
  }
  return `user_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`
}

async function cleanupExpiredSessions(): Promise<void> {
  try {
    await admin
      .from('social_auth_sessions')
      .delete()
      .lt('expires_at', new Date().toISOString())
  } catch {
    // Non-fatal
  }
}

async function getBearerUserId(req: Request): Promise<string | null> {
  const authHeader = req.headers.get('Authorization') ?? ''
  if (!authHeader.startsWith('Bearer ')) return null
  const jwt = authHeader.slice(7).trim()
  if (!jwt) return null
  const { data, error } = await admin.auth.getUser(jwt)
  if (error || !data.user) return null
  return data.user.id
}

async function sendTelegramMessage(
  chatId: number | string,
  text: string,
  replyMarkup?: Record<string, unknown>
): Promise<void> {
  if (!TELEGRAM_BOT_TOKEN) return
  try {
    await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        ...(replyMarkup ? { reply_markup: replyMarkup } : {})
      })
    })
  } catch {
    // Ignore notification failures
  }
}

async function answerTelegramCallback(callbackId: string, text?: string): Promise<void> {
  if (!TELEGRAM_BOT_TOKEN || !callbackId) return
  try {
    await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/answerCallbackQuery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ callback_query_id: callbackId, ...(text ? { text } : {}) })
    })
  } catch {
    // Ignore
  }
}

async function sendTelegramApk(chatId: number | string): Promise<void> {
  if (!TELEGRAM_BOT_TOKEN) return

  let tag = 'v1.0.0-android'
  let apkUrl = ANDROID_APK_URL
  let assetKey = 'default'
  let sizeLabel = ''
  let dateLabel = ''

  try {
    const metaResp = await fetch(
      'https://api.github.com/repos/Wearlexx/Soundlex-Android/releases/latest',
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'Soundlex-Bot'
        }
      }
    )
    if (metaResp.ok) {
      const rel = await metaResp.json().catch(() => null)
      if (rel?.tag_name) tag = String(rel.tag_name)
      const assets = Array.isArray(rel?.assets) ? rel.assets : []
      const apkAsset = assets.find((a: { name?: string }) =>
        typeof a?.name === 'string' && a.name.toLowerCase().endsWith('.apk')
      )
      if (apkAsset?.browser_download_url) {
        apkUrl = String(apkAsset.browser_download_url)
        const updatedAt = String(apkAsset.updated_at || rel?.published_at || '')
        assetKey = `${tag}:${updatedAt}`
        if (typeof apkAsset.size === 'number' && apkAsset.size > 0) {
          sizeLabel = ` • ${(apkAsset.size / (1024 * 1024)).toFixed(1)} МБ`
        }
        if (updatedAt) {
          const dt = new Date(updatedAt)
          if (!Number.isNaN(dt.getTime())) {
            const pad = (n: number) => String(n).padStart(2, '0')
            dateLabel = `\n🗓 Сборка: ${pad(dt.getUTCDate())}.${pad(dt.getUTCMonth() + 1)}.${dt.getUTCFullYear()} ${pad(dt.getUTCHours())}:${pad(dt.getUTCMinutes())} UTC`
          }
        }
      }
    }
  } catch {
    // Fallback to default URL if GitHub API is temporarily unavailable
  }

  const cleanTag = tag.replace(/[^A-Za-z0-9._-]/g, '') || 'latest'
  const caption =
    '📱 <b>Soundlex для Android</b>\n' +
    `🏷 Версия: <b>${tag}</b>${sizeLabel}${dateLabel}\n\n` +
    'Нажми на файл выше, чтобы установить APK.\n' +
    '• Cloud DE (работает без VPN)\n' +
    '• Slowed + Reverb, Nightcore и 5-полосный EQ\n' +
    '• Импорт треков и плейлистов по ссылке\n\n' +
    '<i>Если Android спросит разрешение — разреши установку из Telegram.</i>'

  // Fast path: reuse cached Telegram file_id ONLY if release asset key matches
  if (cachedApk && cachedApk.key === assetKey) {
    try {
      const resp = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendDocument`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          document: cachedApk.fileId,
          caption,
          parse_mode: 'HTML',
          reply_markup: MAIN_BOTTOM_KEYBOARD
        })
      })
      const data = await resp.json().catch(() => ({ ok: false }))
      if (resp.ok && data?.ok) return
      cachedApk = null
    } catch {
      cachedApk = null
    }
  }

  // Download fresh APK bytes and upload directly to Telegram as a real .apk file
  try {
    const apkResp = await fetch(apkUrl, { redirect: 'follow' })
    if (!apkResp.ok) {
      await sendTelegramMessage(
        chatId,
        `⏳ Сборка <b>Soundlex-Android (${tag})</b> ещё выполняется или временно недоступна. Нажми кнопку <b>📱 Скачать Android APK</b> ещё раз через пару минут.`,
        MAIN_BOTTOM_KEYBOARD
      )
      return
    }
    const buf = await apkResp.arrayBuffer()
    const form = new FormData()
    form.append('chat_id', String(chatId))
    form.append(
      'document',
      new File([buf], `Soundlex-Android-${cleanTag}.apk`, {
        type: 'application/vnd.android.package-archive'
      })
    )
    form.append('caption', caption)
    form.append('parse_mode', 'HTML')
    form.append('reply_markup', JSON.stringify(MAIN_BOTTOM_KEYBOARD))

    const tgResp = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendDocument`, {
      method: 'POST',
      body: form
    })
    const tgData = await tgResp.json().catch(() => ({ ok: false }))
    if (tgResp.ok && tgData?.ok) {
      const fid = tgData?.result?.document?.file_id
      if (typeof fid === 'string' && fid) cachedApk = { key: assetKey, fileId: fid }
      return
    }
  } catch {
    // Fall through to helpful notice
  }

  await sendTelegramMessage(
    chatId,
    `⚠️ Не удалось загрузить APK файл (<b>${tag}</b>) прямо сейчас. Попробуй нажать кнопку <b>📱 Скачать Android APK</b> ещё раз через минуту.\n` +
      `Страница релизов: ${ANDROID_RELEASES_URL}`,
    MAIN_BOTTOM_KEYBOARD
  )
}

function getCallbackUrl(req: Request, pathSuffix: string): string {
  const reqUrl = new URL(req.url)
  const baseOrigin = SUPABASE_URL ? new URL(SUPABASE_URL).origin : reqUrl.origin
  return `${baseOrigin}/functions/v1/social-auth${pathSuffix}`
}

function appendQuery(baseUrl: string, params: Record<string, string | null | undefined>): string {
  const url = new URL(baseUrl)
  for (const [key, val] of Object.entries(params)) {
    if (val !== undefined && val !== null && val !== '') {
      url.searchParams.set(key, val)
    }
  }
  return url.toString()
}

function formatIdentityLabel(info: ProviderUserInfo): string {
  if (info.username) return `@${info.username.replace(/^@+/, '')}`
  return info.displayName
}

async function completeProviderAuth(params: {
  provider: CustomProvider
  mode: AuthMode
  linkUserId: string | null
  info: ProviderUserInfo
}): Promise<{ tokenHash?: string; label: string; error?: string }> {
  const { provider, mode, linkUserId, info } = params
  const label = formatIdentityLabel(info)

  // LINK mode: attach external identity to currently signed-in account
  if (mode === 'link') {
    if (!linkUserId) {
      return { label, error: 'Не найден текущий аккаунт для привязки' }
    }

    const { data: existing } = await admin
      .from('linked_identities')
      .select('id, user_id')
      .eq('provider', provider)
      .eq('provider_user_id', info.providerUserId)
      .maybeSingle()

    if (existing && existing.user_id !== linkUserId) {
      return { label, error: 'Этот аккаунт уже привязан к другому профилю Soundlex' }
    }

    const { error: upsertErr } = await admin.from('linked_identities').upsert(
      {
        user_id: linkUserId,
        provider,
        provider_user_id: info.providerUserId,
        provider_username: info.username,
        provider_display_name: info.displayName,
        provider_avatar_url: info.avatarUrl
      },
      { onConflict: 'user_id,provider' }
    )
    if (upsertErr) {
      return { label, error: `Ошибка привязки: ${upsertErr.message}` }
    }

    if (info.avatarUrl) {
      const { data: prof } = await admin
        .from('profiles')
        .select('avatar_url')
        .eq('id', linkUserId)
        .maybeSingle()
      if (prof && !prof.avatar_url) {
        await admin.from('profiles').update({ avatar_url: info.avatarUrl }).eq('id', linkUserId)
      }
    }

    return { label }
  }

  // LOGIN mode: find linked account or create a new one, then issue a 1-time magiclink hash
  const { data: linked } = await admin
    .from('linked_identities')
    .select('user_id')
    .eq('provider', provider)
    .eq('provider_user_id', info.providerUserId)
    .maybeSingle()

  let email: string | null = null
  let targetUserId: string | null = linked?.user_id ?? null

  if (targetUserId) {
    const { data: foundUser, error: findErr } = await admin.auth.admin.getUserById(targetUserId)
    if (findErr || !foundUser.user?.email) {
      targetUserId = null
    } else {
      email = foundUser.user.email
      await admin
        .from('linked_identities')
        .update({
          provider_username: info.username,
          provider_display_name: info.displayName,
          provider_avatar_url: info.avatarUrl
        })
        .eq('provider', provider)
        .eq('provider_user_id', info.providerUserId)
    }
  }

  if (!targetUserId || !email) {
    const safeId = info.providerUserId.replace(/[^a-zA-Z0-9_-]/g, '')
    email = `${provider}_${safeId}@oauth.soundlex.app`
    const username = await allocateUniqueUsername(info.username ?? info.displayName, `${provider}_${safeId}`)
    const displayName = (info.displayName || username).trim().slice(0, 32)

    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email,
      email_confirm: true,
      user_metadata: {
        username,
        display_name: displayName,
        avatar_url: info.avatarUrl,
        provider
      }
    })

    if (createErr || !created.user) {
      // Fallback: if email already exists (e.g., race condition), attempt magiclink generation
      const msg = createErr?.message ?? 'Не удалось создать пользователя'
      if (!msg.toLowerCase().includes('already')) {
        return { label, error: msg }
      }
    } else {
      targetUserId = created.user.id
      await admin.from('linked_identities').upsert(
        {
          user_id: targetUserId,
          provider,
          provider_user_id: info.providerUserId,
          provider_username: info.username,
          provider_display_name: displayName,
          provider_avatar_url: info.avatarUrl
        },
        { onConflict: 'provider,provider_user_id' }
      )
      await admin
        .from('profiles')
        .update({
          display_name: displayName,
          ...(info.avatarUrl ? { avatar_url: info.avatarUrl } : {})
        })
        .eq('id', targetUserId)
        .is('avatar_url', null)
    }
  }

  const { data: linkData, error: linkErr } = await admin.auth.admin.generateLink({
    type: 'magiclink',
    email
  })

  const hashedToken = linkData?.properties?.hashed_token
  if (linkErr || !hashedToken) {
    return { label, error: linkErr?.message ?? 'Не удалось выпустить токен входа' }
  }

  return { tokenHash: hashedToken, label }
}

function getRouteSuffix(pathname: string): string {
  const marker = '/social-auth'
  const idx = pathname.indexOf(marker)
  const suffix = idx >= 0 ? pathname.slice(idx + marker.length) : pathname
  return suffix.replace(/\/+$/, '') || '/'
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS })
  }

  const url = new URL(req.url)
  const route = getRouteSuffix(url.pathname)

  // Quick provider availability check (never exposes secrets)
  if (route === '/providers' && req.method === 'GET') {
    return jsonResponse({
      telegram: Boolean(TELEGRAM_BOT_TOKEN && TELEGRAM_BOT_USERNAME),
      telegram_bot_username: TELEGRAM_BOT_USERNAME || null,
      yandex: Boolean(YANDEX_CLIENT_ID && YANDEX_CLIENT_SECRET),
      vk: Boolean(VK_CLIENT_ID)
    })
  }

  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return jsonResponse({ error: 'Edge Function не настроена (отсутствует SUPABASE_SERVICE_ROLE_KEY)' }, 500)
  }

  // ---------------- TELEGRAM BOT: INIT ----------------
  if (route === '/telegram/init' && req.method === 'POST') {
    if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_BOT_USERNAME) {
      return jsonResponse(
        {
          error:
            'Telegram-бот ещё не настроен. Укажите секреты TELEGRAM_BOT_TOKEN и TELEGRAM_BOT_USERNAME в Supabase → Edge Functions → Secrets.'
        },
        503
      )
    }

    await cleanupExpiredSessions()
    const body = await req.json().catch(() => ({}))
    const mode: AuthMode = body?.mode === 'link' ? 'link' : 'login'
    let linkUserId: string | null = null

    if (mode === 'link') {
      linkUserId = await getBearerUserId(req)
      if (!linkUserId) {
        return jsonResponse({ error: 'Требуется авторизация для привязки Telegram' }, 401)
      }
    }

    const token = randomToken(18)
    const pollSecret = randomToken(24)
    const { error } = await admin.from('social_auth_sessions').insert({
      token,
      poll_secret: pollSecret,
      provider: 'telegram',
      mode,
      link_user_id: linkUserId,
      status: 'pending'
    })
    if (error) {
      return jsonResponse({ error: `Ошибка БД: ${error.message}` }, 500)
    }

    const botUrl = `https://t.me/${TELEGRAM_BOT_USERNAME}?start=auth_${token}`
    return jsonResponse({ token, poll_secret: pollSecret, bot_url: botUrl })
  }

  // ---------------- TELEGRAM BOT: WEBHOOK ----------------
  if (route === '/telegram/webhook' && req.method === 'POST') {
    if (TELEGRAM_WEBHOOK_SECRET) {
      const incoming = req.headers.get('X-Telegram-Bot-Api-Secret-Token') ?? ''
      if (incoming !== TELEGRAM_WEBHOOK_SECRET) {
        return jsonResponse({ ok: false }, 401)
      }
    }

    const update = await req.json().catch(() => null)

    // Handle inline button click for Android APK download
    const callback = update?.callback_query
    if (callback?.id && callback?.message?.chat?.id) {
      const cbData = typeof callback.data === 'string' ? callback.data : ''
      if (cbData === 'get_apk') {
        await answerTelegramCallback(callback.id, 'Отправляю APK Soundlex...')
        await sendTelegramApk(callback.message.chat.id)
      } else {
        await answerTelegramCallback(callback.id)
      }
      return jsonResponse({ ok: true })
    }

    const message = update?.message
    const text = typeof message?.text === 'string' ? message.text.trim() : ''
    const from = message?.from
    const chatId = message?.chat?.id

    if (!chatId || !from?.id) {
      return jsonResponse({ ok: true })
    }

    if (text === '📱 Скачать Android APK' || /^\/(apk|android)(@\w+)?$/i.test(text)) {
      await sendTelegramApk(chatId)
      return jsonResponse({ ok: true })
    }

    if (text === '💻 Скачать для Windows' || text === '💻 Скачать для Windows (v1.0.0)') {
      await ensureTelegramMenuButton(chatId)
      await sendTelegramMessage(
        chatId,
        `💻 <b>Soundlex для Windows</b>\n\nСкачать последнюю версию можно по ссылке:\n${WINDOWS_RELEASE_URL}`,
        MAIN_BOTTOM_KEYBOARD
      )
      return jsonResponse({ ok: true })
    }

    const match = text.match(/^\/start\s+auth_([A-Za-z0-9_-]{8,80})$/)
    if (!match) {
      await ensureTelegramMenuButton(chatId)
      await sendTelegramMessage(
        chatId,
        '👋 Привет! Я официальный бот <b>Soundlex</b>.\n\n' +
          '• Нажми <b>🎵 Открыть плеер</b> (или синюю кнопку меню слева), чтобы слушать музыку прямо в Telegram.\n' +
          '• Выбери кнопку внизу, чтобы получить <b>Android APK</b> или версию для <b>Windows</b>.\n' +
          '• Для входа и привязки аккаунта нажми <b>Telegram</b> внутри приложения Soundlex.',
        MAIN_BOTTOM_KEYBOARD
      )
      return jsonResponse({ ok: true })
    }

    const token = match[1]
    const { data: session } = await admin
      .from('social_auth_sessions')
      .select('*')
      .eq('token', token)
      .eq('provider', 'telegram')
      .maybeSingle()

    if (!session || session.status !== 'pending' || Date.parse(session.expires_at) < Date.now()) {
      await sendTelegramMessage(
        chatId,
        '⌛ Ссылка для входа устарела или уже использована. Запроси новую в приложении Soundlex.'
      )
      return jsonResponse({ ok: true })
    }

    const fullName = [from.first_name, from.last_name].filter(Boolean).join(' ').trim()
    const info: ProviderUserInfo = {
      providerUserId: String(from.id),
      username: typeof from.username === 'string' ? from.username : null,
      displayName: fullName || from.username || `tg_${from.id}`,
      avatarUrl: null
    }

    const result = await completeProviderAuth({
      provider: 'telegram',
      mode: session.mode as AuthMode,
      linkUserId: session.link_user_id ?? null,
      info
    })

    if (result.error) {
      await admin
        .from('social_auth_sessions')
        .update({ status: 'failed', error_message: result.error })
        .eq('token', token)
      await sendTelegramMessage(chatId, `❌ ${result.error}`)
      return jsonResponse({ ok: true })
    }

    await admin
      .from('social_auth_sessions')
      .update({
        status: 'completed',
        token_hash: result.tokenHash ?? null,
        result_label: result.label
      })
      .eq('token', token)

    await sendTelegramMessage(
      chatId,
      session.mode === 'link'
        ? `✅ Аккаунт Telegram (<b>${result.label}</b>) успешно привязан к Soundlex! Можешь вернуться в приложение.`
        : `✅ Вход подтверждён для <b>${result.label}</b>! Возвращайся в Soundlex — аккаунт уже открывается.`
    )
    return jsonResponse({ ok: true })
  }

  // ---------------- TELEGRAM BOT: POLL ----------------
  if (route === '/telegram/poll' && req.method === 'POST') {
    const body = await req.json().catch(() => ({}))
    const token = typeof body?.token === 'string' ? body.token.trim() : ''
    const pollSecret = typeof body?.poll_secret === 'string' ? body.poll_secret.trim() : ''
    if (!token || !pollSecret) {
      return jsonResponse({ status: 'failed', error: 'Неверные параметры опроса' }, 400)
    }

    const { data: session } = await admin
      .from('social_auth_sessions')
      .select('*')
      .eq('token', token)
      .eq('provider', 'telegram')
      .maybeSingle()

    if (!session || session.poll_secret !== pollSecret) {
      return jsonResponse({ status: 'failed', error: 'Сессия не найдена' }, 404)
    }

    if (Date.parse(session.expires_at) < Date.now() && session.status === 'pending') {
      await admin.from('social_auth_sessions').delete().eq('token', token)
      return jsonResponse({ status: 'expired', error: 'Время ожидания входа истекло' })
    }

    if (session.status === 'completed') {
      const payload = {
        status: 'completed',
        mode: session.mode,
        token_hash: session.token_hash,
        label: session.result_label
      }
      // Consume one-time session immediately
      await admin.from('social_auth_sessions').delete().eq('token', token)
      return jsonResponse(payload)
    }

    if (session.status === 'failed') {
      const payload = { status: 'failed', error: session.error_message || 'Ошибка входа через Telegram' }
      await admin.from('social_auth_sessions').delete().eq('token', token)
      return jsonResponse(payload)
    }

    return jsonResponse({ status: 'pending' })
  }

  // ---------------- YANDEX / VK OAUTH: INIT ----------------
  if (route === '/oauth/init' && req.method === 'POST') {
    await cleanupExpiredSessions()
    const body = await req.json().catch(() => ({}))
    const provider = body?.provider as CustomProvider
    const mode: AuthMode = body?.mode === 'link' ? 'link' : 'login'
    const redirectUrl = typeof body?.redirect_url === 'string' ? body.redirect_url.trim() : ''

    if (provider !== 'yandex' && provider !== 'vk') {
      return jsonResponse({ error: 'Неподдерживаемый провайдер' }, 400)
    }
    if (!isAllowedRedirectUrl(redirectUrl)) {
      return jsonResponse({ error: 'Недопустимый redirect_url' }, 400)
    }

    let linkUserId: string | null = null
    if (mode === 'link') {
      linkUserId = await getBearerUserId(req)
      if (!linkUserId) {
        return jsonResponse({ error: 'Требуется авторизация для привязки аккаунта' }, 401)
      }
    }

    const state = randomToken(24)

    if (provider === 'yandex') {
      if (!YANDEX_CLIENT_ID || !YANDEX_CLIENT_SECRET) {
        return jsonResponse(
          {
            error:
              'Яндекс ID ещё не настроен. Укажите YANDEX_CLIENT_ID и YANDEX_CLIENT_SECRET в Supabase → Edge Functions → Secrets.'
          },
          503
        )
      }

      const callbackUrl = getCallbackUrl(req, '/yandex/callback')
      const { error } = await admin.from('social_auth_sessions').insert({
        token: state,
        provider: 'yandex',
        mode,
        link_user_id: linkUserId,
        redirect_url: redirectUrl,
        status: 'pending'
      })
      if (error) return jsonResponse({ error: error.message }, 500)

      const authUrl = appendQuery('https://oauth.yandex.ru/authorize', {
        response_type: 'code',
        client_id: YANDEX_CLIENT_ID,
        redirect_uri: callbackUrl,
        state
      })
      return jsonResponse({ auth_url: authUrl })
    }

    // VK ID with PKCE S256
    if (!VK_CLIENT_ID) {
      return jsonResponse(
        {
          error:
            'VK ID ещё не настроен. Укажите VK_CLIENT_ID в Supabase → Edge Functions → Secrets.'
        },
        503
      )
    }

    const codeVerifier = randomToken(48)
    const codeChallenge = await sha256Base64Url(codeVerifier)
    const callbackUrl = getCallbackUrl(req, '/vk/callback')

    const { error } = await admin.from('social_auth_sessions').insert({
      token: state,
      provider: 'vk',
      mode,
      link_user_id: linkUserId,
      redirect_url: redirectUrl,
      code_verifier: codeVerifier,
      status: 'pending'
    })
    if (error) return jsonResponse({ error: error.message }, 500)

    const authUrl = appendQuery('https://id.vk.com/authorize', {
      response_type: 'code',
      client_id: VK_CLIENT_ID,
      redirect_uri: callbackUrl,
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      scope: 'vkid.personal_info'
    })
    return jsonResponse({ auth_url: authUrl })
  }

  // ---------------- YANDEX ID: CALLBACK ----------------
  if (route === '/yandex/callback' && req.method === 'GET') {
    const state = url.searchParams.get('state') ?? ''
    const code = url.searchParams.get('code') ?? ''
    const oauthErr = url.searchParams.get('error_description') ?? url.searchParams.get('error') ?? ''

    const { data: session } = await admin
      .from('social_auth_sessions')
      .select('*')
      .eq('token', state)
      .eq('provider', 'yandex')
      .maybeSingle()

    const fallbackRedirect = session?.redirect_url || DEFAULT_FALLBACK_REDIRECT
    if (!session || session.status !== 'pending' || Date.parse(session.expires_at) < Date.now()) {
      return redirectResponse(
        appendQuery(fallbackRedirect, { provider: 'yandex', error: 'Сессия входа устарела' })
      )
    }
    await admin.from('social_auth_sessions').delete().eq('token', state)

    if (oauthErr || !code) {
      return redirectResponse(
        appendQuery(fallbackRedirect, {
          provider: 'yandex',
          mode: session.mode,
          error: oauthErr || 'Вход через Яндекс ID отменён'
        })
      )
    }

    try {
      const callbackUrl = getCallbackUrl(req, '/yandex/callback')
      const tokenRes = await fetch('https://oauth.yandex.ru/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          client_id: YANDEX_CLIENT_ID,
          client_secret: YANDEX_CLIENT_SECRET,
          redirect_uri: callbackUrl
        })
      })
      const tokenJson = await tokenRes.json()
      if (!tokenRes.ok || !tokenJson.access_token) {
        throw new Error(tokenJson.error_description || tokenJson.error || 'Ошибка обмена токена Яндекс ID')
      }

      const profileRes = await fetch('https://login.yandex.ru/info?format=json', {
        headers: { Authorization: `OAuth ${tokenJson.access_token}` }
      })
      const profileJson = await profileRes.json()
      if (!profileRes.ok || !profileJson.id) {
        throw new Error('Не удалось получить профиль Яндекс ID')
      }

      const avatarUrl =
        profileJson.is_avatar_empty === false && profileJson.default_avatar_id
          ? `https://avatars.yandex.net/get-yapic/${profileJson.default_avatar_id}/islands-200`
          : null

      const info: ProviderUserInfo = {
        providerUserId: String(profileJson.id),
        username: profileJson.login ?? null,
        displayName:
          profileJson.display_name ||
          profileJson.real_name ||
          profileJson.first_name ||
          profileJson.login ||
          'Yandex User',
        avatarUrl
      }

      const result = await completeProviderAuth({
        provider: 'yandex',
        mode: session.mode as AuthMode,
        linkUserId: session.link_user_id ?? null,
        info
      })

      if (result.error) {
        return redirectResponse(
          appendQuery(fallbackRedirect, { provider: 'yandex', mode: session.mode, error: result.error })
        )
      }

      return redirectResponse(
        appendQuery(fallbackRedirect, {
          provider: 'yandex',
          mode: session.mode,
          token_hash: session.mode === 'login' ? result.tokenHash : undefined,
          linked: session.mode === 'link' ? '1' : undefined,
          label: result.label
        })
      )
    } catch (err) {
      return redirectResponse(
        appendQuery(fallbackRedirect, {
          provider: 'yandex',
          mode: session.mode,
          error: err instanceof Error ? err.message : 'Ошибка входа через Яндекс ID'
        })
      )
    }
  }

  // ---------------- VK ID: CALLBACK ----------------
  if (route === '/vk/callback' && req.method === 'GET') {
    const state = url.searchParams.get('state') ?? ''
    const code = url.searchParams.get('code') ?? ''
    const deviceId = url.searchParams.get('device_id') ?? ''
    const oauthErr = url.searchParams.get('error_description') ?? url.searchParams.get('error') ?? ''

    const { data: session } = await admin
      .from('social_auth_sessions')
      .select('*')
      .eq('token', state)
      .eq('provider', 'vk')
      .maybeSingle()

    const fallbackRedirect = session?.redirect_url || DEFAULT_FALLBACK_REDIRECT
    if (!session || session.status !== 'pending' || Date.parse(session.expires_at) < Date.now()) {
      return redirectResponse(
        appendQuery(fallbackRedirect, { provider: 'vk', error: 'Сессия входа устарела' })
      )
    }
    await admin.from('social_auth_sessions').delete().eq('token', state)

    if (oauthErr || !code) {
      return redirectResponse(
        appendQuery(fallbackRedirect, {
          provider: 'vk',
          mode: session.mode,
          error: oauthErr || 'Вход через VK ID отменён'
        })
      )
    }

    try {
      const callbackUrl = getCallbackUrl(req, '/vk/callback')
      const form = new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        code_verifier: session.code_verifier ?? '',
        client_id: VK_CLIENT_ID,
        redirect_uri: callbackUrl,
        state: randomToken(16)
      })
      if (deviceId) form.set('device_id', deviceId)
      if (VK_CLIENT_SECRET) form.set('client_secret', VK_CLIENT_SECRET)

      const tokenRes = await fetch('https://id.vk.com/oauth2/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form
      })
      const tokenJson = await tokenRes.json()
      if (!tokenRes.ok || !tokenJson.access_token) {
        throw new Error(tokenJson.error_description || tokenJson.error || 'Ошибка обмена токена VK ID')
      }

      const infoRes = await fetch('https://id.vk.com/oauth2/user_info', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: VK_CLIENT_ID,
          access_token: tokenJson.access_token
        })
      })
      const infoJson = await infoRes.json()
      const vkUser = infoJson?.user
      if (!infoRes.ok || !vkUser?.user_id) {
        throw new Error('Не удалось получить профиль VK ID')
      }

      const fullName = [vkUser.first_name, vkUser.last_name].filter(Boolean).join(' ').trim()
      const info: ProviderUserInfo = {
        providerUserId: String(vkUser.user_id),
        username: null,
        displayName: fullName || `VK #${vkUser.user_id}`,
        avatarUrl: typeof vkUser.avatar === 'string' && vkUser.avatar.startsWith('https://') ? vkUser.avatar : null
      }

      const result = await completeProviderAuth({
        provider: 'vk',
        mode: session.mode as AuthMode,
        linkUserId: session.link_user_id ?? null,
        info
      })

      if (result.error) {
        return redirectResponse(
          appendQuery(fallbackRedirect, { provider: 'vk', mode: session.mode, error: result.error })
        )
      }

      return redirectResponse(
        appendQuery(fallbackRedirect, {
          provider: 'vk',
          mode: session.mode,
          token_hash: session.mode === 'login' ? result.tokenHash : undefined,
          linked: session.mode === 'link' ? '1' : undefined,
          label: result.label
        })
      )
    } catch (err) {
      return redirectResponse(
        appendQuery(fallbackRedirect, {
          provider: 'vk',
          mode: session.mode,
          error: err instanceof Error ? err.message : 'Ошибка входа через VK ID'
        })
      )
    }
  }

  return jsonResponse({ error: 'Not found', route }, 404)
})
