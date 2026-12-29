import { create } from 'zustand'
import type { RealtimeChannel } from '@supabase/supabase-js'
import type {
  DirectMessage,
  DirectMessageKind,
  FriendEntry,
  FriendshipRecord,
  LinkedIdentity,
  PendingRoomInvite,
  SharedInboxItem,
  SocialAuthProvider,
  Track,
  UserProfile
} from '@shared/types'
import {
  normalizeUsername,
  SOCIAL_AUTH_FUNCTION_URL,
  SUPABASE_PUBLISHABLE_KEY,
  supabase,
  usernameToInternalEmail,
  validateUsername
} from '@renderer/services/supabase'
import { useAppStore } from '@renderer/store/useAppStore'
import { usePlayerStore } from '@renderer/store/usePlayerStore'
import { useRoomStore } from '@renderer/store/useRoomStore'
import { toMediaUrl } from '@renderer/utils/format'
import { syncLibraryWithCloud as runCloudLibrarySync } from '@renderer/services/cloudSync'

function mapAuthErrorRu(raw: string): string {
  const lower = raw.toLowerCase()
  if (lower.includes('invalid login credentials')) {
    return 'Неверный @username или пароль'
  }
  if (lower.includes('email not confirmed')) {
    return 'В Supabase включено подтверждение email. Отключите «Confirm email» в Authentication → Sign In / Providers → Email.'
  }
  if (lower.includes('user already registered')) {
    return 'Этот @username уже занят'
  }
  if (lower.includes('password should be at least')) {
    return 'Пароль должен быть не короче 6 символов'
  }
  if (lower.includes('relation') && lower.includes('does not exist')) {
    return 'Таблицы ещё не созданы в Supabase. Выполните скрипт supabase/schema.sql в SQL Editor.'
  }
  if (lower.includes('rate limit')) {
    return 'Слишком много попыток. Подождите минуту и попробуйте снова.'
  }
  if (lower.includes('provider is not enabled') || lower.includes('unsupported provider')) {
    return 'Этот способ входа ещё не включён в Supabase (Authentication → Providers).'
  }
  if (lower.includes('manual linking is disabled')) {
    return 'Включите «Allow manual linking» в Supabase → Authentication → Sign In / Providers → User Signups.'
  }
  if (lower.includes('identity is already linked')) {
    return 'Этот аккаунт уже привязан к другому профилю Soundlex.'
  }
  if (lower.includes('failed to fetch')) {
    return 'Нет соединения с сервером авторизации Supabase. Проверьте интернет или Edge Function social-auth.'
  }
  return raw
}

const PROVIDER_LABELS: Record<SocialAuthProvider, string> = {
  telegram: 'Telegram',
  google: 'Google',
  yandex: 'Яндекс ID',
  vk: 'VK ID',
  discord: 'Discord'
}

const ALL_PROVIDERS: SocialAuthProvider[] = ['telegram', 'google', 'yandex', 'vk', 'discord']

function buildEmptyLinkedIdentities(): LinkedIdentity[] {
  return ALL_PROVIDERS.map((provider) => ({
    provider,
    linked: false,
    native: provider === 'google' || provider === 'discord'
  }))
}

async function getEdgeFunctionHeaders(withBearer: boolean): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    apikey: SUPABASE_PUBLISHABLE_KEY
  }
  if (withBearer) {
    const { data } = await supabase.auth.getSession()
    const token = data.session?.access_token
    if (token) headers.Authorization = `Bearer ${token}`
  }
  return headers
}

async function resizeAvatarToJpeg(filePath: string, size = 256): Promise<Blob> {
  const mediaUrl = toMediaUrl(filePath)
  if (!mediaUrl) throw new Error('Некорректный путь к файлу')
  const resp = await fetch(mediaUrl)
  const srcBlob = await resp.blob()
  const objUrl = URL.createObjectURL(srcBlob)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('Не удалось прочитать изображение'))
      el.src = objUrl
    })
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas недоступен')

    const side = Math.min(img.width, img.height)
    const sx = (img.width - side) / 2
    const sy = (img.height - side) / 2
    ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size)

    const out = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.88)
    )
    if (!out) throw new Error('Ошибка сжатия аватара')
    return out
  } finally {
    URL.revokeObjectURL(objUrl)
  }
}

interface SocialState {
  initialized: boolean
  authLoading: boolean
  authError: string | null
  userId: string | null
  profile: UserProfile | null
  friends: FriendEntry[]
  incomingRequests: FriendEntry[]
  outgoingRequests: FriendEntry[]
  inbox: SharedInboxItem[]
  searchResults: UserProfile[]
  searching: boolean
  unreadCount: number
  avatarUploading: boolean
  oauthLoadingProvider: SocialAuthProvider | null
  telegramPending: { botUrl: string; mode: 'login' | 'link' } | null
  linkedIdentities: LinkedIdentity[]
  hasPasswordLogin: boolean
  messagesByFriend: Record<string, DirectMessage[]>
  lastMessageByFriend: Record<string, DirectMessage>
  unreadDmByFriend: Record<string, number>
  activeChatFriendId: string | null
  pendingRoomInvite: PendingRoomInvite | null
  friendStreaks: Record<string, { current: number; best: number; lastDate: string }>
  chatLoading: boolean
  syncingLibrary: boolean
  lastLibrarySyncAt: string | null

  init: () => Promise<void>
  clearAuthError: () => void
  signUp: (username: string, password: string, displayName: string) => Promise<boolean>
  signIn: (username: string, password: string) => Promise<boolean>
  signInWithProvider: (provider: SocialAuthProvider) => Promise<boolean>
  linkProvider: (provider: SocialAuthProvider) => Promise<boolean>
  unlinkProvider: (provider: SocialAuthProvider) => Promise<boolean>
  cancelSocialAuth: () => void
  refreshLinkedIdentities: () => Promise<void>
  signOut: () => Promise<void>
  checkUsernameAvailable: (raw: string) => Promise<'same' | 'invalid' | 'available' | 'taken'>
  updateProfile: (patch: {
    username?: string
    display_name?: string
    bio?: string
    status_text?: string
    accent_color?: string
  }) => Promise<boolean>
  uploadAvatar: () => Promise<boolean>
  refreshSocialData: () => Promise<void>
  syncPresence: (force?: boolean) => Promise<void>
  searchUsers: (query: string) => Promise<void>
  sendFriendRequest: (targetUserId: string) => Promise<boolean>
  acceptFriendRequest: (friendshipId: string) => Promise<boolean>
  removeFriendship: (friendshipId: string) => Promise<boolean>
  sendTrackToFriend: (
    friendId: string,
    track: Track,
    shareUrl: string,
    note?: string
  ) => Promise<boolean>
  markInboxRead: (id: string) => Promise<void>
  deleteInboxItem: (id: string) => Promise<void>
  openFriendChat: (friendId: string) => Promise<void>
  closeFriendChat: () => void
  recordFriendStreakActivity: (friendId: string) => void
  loadConversation: (friendId: string) => Promise<void>
  refreshDmSummary: () => Promise<void>
  sendDirectMessage: (
    friendId: string,
    body: string,
    kind?: DirectMessageKind,
    metadata?: Record<string, unknown>
  ) => Promise<boolean>
  sendRoomInviteToFriend: (friendId: string) => Promise<boolean>
  sendTrackCardInChat: (friendId: string, track: Track) => Promise<boolean>
  dismissRoomInvite: () => void
  syncLibraryWithCloud: (quiet?: boolean) => Promise<void>
}

let realtimeChannel: RealtimeChannel | null = null
let heartbeatTimer: ReturnType<typeof setInterval> | null = null
let telegramPollTimer: ReturnType<typeof setInterval> | null = null
let telegramPollCancelled = false
let playerUnsub: (() => void) | null = null
let roomUnsub: (() => void) | null = null
let lastPresenceKey = ''
let lastPresenceAt = 0
let authListenerBound = false

function clearTelegramPolling(): void {
  telegramPollCancelled = true
  if (telegramPollTimer) {
    clearInterval(telegramPollTimer)
    telegramPollTimer = null
  }
}

function teardownListeners(): void {
  clearTelegramPolling()
  if (realtimeChannel) {
    void supabase.removeChannel(realtimeChannel)
    realtimeChannel = null
  }
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer)
    heartbeatTimer = null
  }
  if (playerUnsub) {
    playerUnsub()
    playerUnsub = null
  }
  if (roomUnsub) {
    roomUnsub()
    roomUnsub = null
  }
  lastPresenceKey = ''
  lastPresenceAt = 0
}

export const useSocialStore = create<SocialState>((set, get) => {
  const recalcUnread = (
    incoming: FriendEntry[],
    inbox: SharedInboxItem[],
    unreadDmByFriend?: Record<string, number>
  ): number => {
    const unreadInbox = inbox.filter((i) => !i.is_read).length
    const dmMap = unreadDmByFriend ?? get().unreadDmByFriend
    const dmSum = Object.values(dmMap).reduce((acc, n) => acc + (n || 0), 0)
    return incoming.length + unreadInbox + dmSum
  }

  const ensureOwnProfile = async (
    uid: string,
    fallbackUsername?: string,
    fallbackDisplayName?: string
  ): Promise<UserProfile | null> => {
    const { data: existing, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', uid)
      .maybeSingle()

    if (existing) return existing as UserProfile
    if (error && !error.message.includes('0 rows')) {
      // Table might not exist yet
      return null
    }

    const cleanU =
      validateUsername(fallbackUsername ?? '') ?? `user_${uid.replace(/-/g, '').slice(0, 8)}`
    const disp = (fallbackDisplayName ?? cleanU).trim() || cleanU
    const { data: created } = await supabase
      .from('profiles')
      .upsert({ id: uid, username: cleanU, display_name: disp })
      .select('*')
      .maybeSingle()
    return (created as UserProfile | null) ?? null
  }

  const bindRealtimeAndPresence = (uid: string): void => {
    teardownListeners()

    realtimeChannel = supabase
      .channel(`social:${uid}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'friendships' },
        () => {
          void get().refreshSocialData()
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'shared_inbox',
          filter: `recipient_id=eq.${uid}`
        },
        (payload) => {
          void get().refreshSocialData()
          if (payload.eventType === 'INSERT') {
            const title = (payload.new as { track_title?: string })?.track_title
            useAppStore
              .getState()
              .showToast(
                title ? `Друг прислал трек: «${title}»` : 'Вам прислали новый трек!',
                'info'
              )
          }
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'profiles' },
        (payload) => {
          const updated = payload.new as UserProfile | undefined
          if (!updated?.id) return
          if (updated.id === uid) {
            set({ profile: updated })
            return
          }
          set((s) => ({
            friends: s.friends.map((f) =>
              f.profile.id === updated.id ? { ...f, profile: updated } : f
            )
          }))
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'direct_messages',
          filter: `recipient_id=eq.${uid}`
        },
        (payload) => {
          const msg = payload.new as DirectMessage | undefined
          if (!msg?.id) return
          const friendId = msg.sender_id
          const isOpen = get().activeChatFriendId === friendId
          const senderProfile =
            get().friends.find((f) => f.profile.id === friendId)?.profile ?? null

          set((s) => {
            const existing = s.messagesByFriend[friendId] ?? []
            if (existing.some((m) => m.id === msg.id)) return s
            const nextMsgs = [...existing, msg]
            const nextLast = { ...s.lastMessageByFriend, [friendId]: msg }
            const nextUnreadDm = isOpen
              ? s.unreadDmByFriend
              : {
                  ...s.unreadDmByFriend,
                  [friendId]: (s.unreadDmByFriend[friendId] ?? 0) + 1
                }
            const nextInvite =
              msg.kind === 'room_invite'
                ? {
                    id: msg.id,
                    sender: senderProfile,
                    roomCode: String(msg.metadata?.room_code || ''),
                    roomName: String(msg.metadata?.room_name || 'Комната Soundlex'),
                    roomUrl: String(msg.metadata?.room_url || ''),
                    trackTitle: (msg.metadata?.track_title as string | null) ?? null,
                    trackArtist: (msg.metadata?.track_artist as string | null) ?? null,
                    createdAt: msg.created_at
                  }
                : s.pendingRoomInvite
            return {
              messagesByFriend: { ...s.messagesByFriend, [friendId]: nextMsgs },
              lastMessageByFriend: nextLast,
              unreadDmByFriend: nextUnreadDm,
              unreadCount: recalcUnread(s.incomingRequests, s.inbox, nextUnreadDm),
              pendingRoomInvite: nextInvite
            }
          })

          if (isOpen) {
            void supabase.from('direct_messages').update({ is_read: true }).eq('id', msg.id)
          } else if (msg.kind === 'room_invite') {
            const who = senderProfile?.display_name || 'Друг'
            useAppStore
              .getState()
              .showToast(`${who} приглашает вас в комнату «${String(msg.metadata?.room_name || '')}»!`, 'info')
          } else {
            const who = senderProfile?.display_name || 'Друг'
            const preview =
              msg.kind === 'track'
                ? `отправил трек «${String(msg.metadata?.title || '')}»`
                : msg.body.slice(0, 60)
            useAppStore.getState().showToast(`${who}: ${preview}`, 'info')
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'direct_messages',
          filter: `sender_id=eq.${uid}`
        },
        (payload) => {
          const msg = payload.new as DirectMessage | undefined
          if (!msg?.id) return
          const friendId = msg.recipient_id
          set((s) => {
            const existing = s.messagesByFriend[friendId]
            if (!existing) return s
            return {
              messagesByFriend: {
                ...s.messagesByFriend,
                [friendId]: existing.map((m) => (m.id === msg.id ? msg : m))
              }
            }
          })
        }
      )
      .subscribe()

    // Initial presence push + 45s heartbeat
    void get().syncPresence(true)
    heartbeatTimer = setInterval(() => {
      void get().syncPresence(true)
    }, 45000)

    playerUnsub = usePlayerStore.subscribe((next, prev) => {
      if (
        next.currentTrack?.id !== prev.currentTrack?.id ||
        next.isPlaying !== prev.isPlaying ||
        next.audioEffect.preset !== prev.audioEffect.preset
      ) {
        void get().syncPresence(false)
      }
    })

    roomUnsub = useRoomStore.subscribe((next, prev) => {
      if (next.mode !== prev.mode || next.inviteUrl !== prev.inviteUrl) {
        void get().syncPresence(true)
      }
    })
  }

  const loadSessionUser = async (
    uid: string,
    fallbackUsername?: string,
    fallbackDisplayName?: string
  ): Promise<void> => {
    set({ userId: uid })
    const prof = await ensureOwnProfile(uid, fallbackUsername, fallbackDisplayName)
    if (prof) {
      set({ profile: prof })
      useRoomStore.getState().setNickname(prof.display_name || prof.username)
    }
    await get().refreshSocialData()
    await get().refreshLinkedIdentities()
    await get().refreshDmSummary()
    bindRealtimeAndPresence(uid)
    setTimeout(() => {
      void get().syncLibraryWithCloud(true)
    }, 1500)
  }

  const runCustomTelegramFlow = async (mode: 'login' | 'link'): Promise<boolean> => {
    clearTelegramPolling()
    telegramPollCancelled = false
    set({ oauthLoadingProvider: 'telegram', authError: null })
    try {
      const headers = await getEdgeFunctionHeaders(mode === 'link')
      const res = await fetch(`${SOCIAL_AUTH_FUNCTION_URL}/telegram/init`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ mode })
      })
      const initJson = (await res.json().catch(() => ({}))) as {
        token?: string
        poll_secret?: string
        bot_url?: string
        error?: string
      }
      if (!res.ok || !initJson.token || !initJson.poll_secret || !initJson.bot_url) {
        const msg =
          initJson.error ||
          'Edge Function social-auth не отвечает. Разверните функцию по инструкции supabase/OAUTH_SETUP.md.'
        set({ oauthLoadingProvider: null, telegramPending: null, authError: msg })
        useAppStore.getState().showToast(msg, 'error')
        return false
      }

      set({ telegramPending: { botUrl: initJson.bot_url, mode } })
      await window.api.system.openExternal(initJson.bot_url)

      const { token, poll_secret } = initJson
      return await new Promise<boolean>((resolve) => {
        let busy = false
        let finished = false

        const done = (ok: boolean): void => {
          if (finished) return
          finished = true
          clearTelegramPolling()
          set({ oauthLoadingProvider: null, telegramPending: null })
          resolve(ok)
        }

        const checkOnce = async (): Promise<void> => {
          if (telegramPollCancelled) {
            done(false)
            return
          }
          if (busy) return
          busy = true
          try {
            const pRes = await fetch(`${SOCIAL_AUTH_FUNCTION_URL}/telegram/poll`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                apikey: SUPABASE_PUBLISHABLE_KEY
              },
              body: JSON.stringify({ token, poll_secret })
            })
            const payload = (await pRes.json().catch(() => ({}))) as {
              status?: string
              token_hash?: string
              label?: string
              error?: string
            }
            if (telegramPollCancelled) {
              done(false)
              return
            }
            if (payload.status === 'completed') {
              if (mode === 'link') {
                await get().refreshLinkedIdentities()
                useAppStore
                  .getState()
                  .showToast(
                    payload.label
                      ? `Telegram (${payload.label}) привязан!`
                      : 'Telegram успешно привязан!',
                    'success'
                  )
                done(true)
                return
              }
              if (!payload.token_hash) {
                const errText = 'Не получен токен входа от Telegram-бота'
                set({ authError: errText })
                useAppStore.getState().showToast(errText, 'error')
                done(false)
                return
              }
              const { data: otpData, error: otpErr } = await supabase.auth.verifyOtp({
                token_hash: payload.token_hash,
                type: 'magiclink'
              })
              if (otpErr || !otpData.user) {
                const errText = mapAuthErrorRu(otpErr?.message || 'Ошибка подтверждения входа Telegram')
                set({ authError: errText })
                useAppStore.getState().showToast(errText, 'error')
                done(false)
                return
              }
              const meta = otpData.user.user_metadata as
                | { username?: string; display_name?: string }
                | undefined
              await loadSessionUser(otpData.user.id, meta?.username, meta?.display_name)
              useAppStore
                .getState()
                .showToast(
                  payload.label ? `Вход выполнен через Telegram (${payload.label})` : 'Вход выполнен!',
                  'success'
                )
              done(true)
              return
            }
            if (payload.status === 'failed' || payload.status === 'expired') {
              const errText = payload.error || 'Вход через Telegram не удался'
              set({ authError: errText })
              useAppStore.getState().showToast(errText, 'error')
              done(false)
            }
          } catch {
            // Keep polling on transient network blips
          } finally {
            busy = false
          }
        }

        telegramPollTimer = setInterval(() => {
          void checkOnce()
        }, 1500)
        void checkOnce()
      })
    } catch (err) {
      const msg = mapAuthErrorRu(
        err instanceof Error ? err.message : 'Ошибка подключения к Telegram-боту'
      )
      set({ oauthLoadingProvider: null, telegramPending: null, authError: msg })
      useAppStore.getState().showToast(msg, 'error')
      return false
    }
  }

  const runCustomOAuthFlow = async (
    provider: 'yandex' | 'vk',
    mode: 'login' | 'link'
  ): Promise<boolean> => {
    set({ oauthLoadingProvider: provider, authError: null })
    try {
      const redirectUrl = await window.api.auth.getOAuthRedirectUrl()
      const headers = await getEdgeFunctionHeaders(mode === 'link')
      const res = await fetch(`${SOCIAL_AUTH_FUNCTION_URL}/oauth/init`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ provider, mode, redirect_url: redirectUrl })
      })
      const initJson = (await res.json().catch(() => ({}))) as {
        auth_url?: string
        error?: string
      }
      if (!res.ok || !initJson.auth_url) {
        const msg =
          initJson.error ||
          `Edge Function social-auth не настроена для ${PROVIDER_LABELS[provider]}.`
        set({ oauthLoadingProvider: null, authError: msg })
        useAppStore.getState().showToast(msg, 'error')
        return false
      }

      const cb = await window.api.auth.startOAuthLoopback(initJson.auth_url)
      if (cb.cancelled) {
        set({ oauthLoadingProvider: null })
        return false
      }
      if (!cb.ok) {
        const msg = mapAuthErrorRu(cb.error || `Ошибка входа через ${PROVIDER_LABELS[provider]}`)
        set({ oauthLoadingProvider: null, authError: msg })
        useAppStore.getState().showToast(msg, 'error')
        return false
      }

      if (mode === 'link') {
        await get().refreshLinkedIdentities()
        set({ oauthLoadingProvider: null })
        useAppStore
          .getState()
          .showToast(
            cb.label
              ? `${PROVIDER_LABELS[provider]} (${cb.label}) привязан!`
              : `${PROVIDER_LABELS[provider]} привязан!`,
            'success'
          )
        return true
      }

      if (!cb.tokenHash) {
        const msg = 'Ответ авторизации не содержит токен входа'
        set({ oauthLoadingProvider: null, authError: msg })
        useAppStore.getState().showToast(msg, 'error')
        return false
      }

      const { data: otpData, error: otpErr } = await supabase.auth.verifyOtp({
        token_hash: cb.tokenHash,
        type: 'magiclink'
      })
      if (otpErr || !otpData.user) {
        const msg = mapAuthErrorRu(otpErr?.message || 'Ошибка подтверждения сессии')
        set({ oauthLoadingProvider: null, authError: msg })
        useAppStore.getState().showToast(msg, 'error')
        return false
      }

      const meta = otpData.user.user_metadata as
        | { username?: string; display_name?: string }
        | undefined
      await loadSessionUser(otpData.user.id, meta?.username, meta?.display_name)
      set({ oauthLoadingProvider: null, authError: null })
      useAppStore
        .getState()
        .showToast(`Вход выполнен через ${PROVIDER_LABELS[provider]}!`, 'success')
      return true
    } catch (err) {
      const msg = mapAuthErrorRu(
        err instanceof Error ? err.message : `Ошибка ${PROVIDER_LABELS[provider]}`
      )
      set({ oauthLoadingProvider: null, authError: msg })
      useAppStore.getState().showToast(msg, 'error')
      return false
    }
  }

  const runNativeOAuthFlow = async (
    provider: 'google' | 'discord',
    mode: 'login' | 'link'
  ): Promise<boolean> => {
    set({ oauthLoadingProvider: provider, authError: null })
    try {
      const redirectTo = await window.api.auth.getOAuthRedirectUrl()
      const initRes =
        mode === 'link'
          ? await supabase.auth.linkIdentity({
              provider,
              options: { redirectTo, skipBrowserRedirect: true }
            })
          : await supabase.auth.signInWithOAuth({
              provider,
              options: { redirectTo, skipBrowserRedirect: true }
            })

      if (initRes.error || !initRes.data?.url) {
        const msg = mapAuthErrorRu(
          initRes.error?.message || `Провайдер ${PROVIDER_LABELS[provider]} недоступен`
        )
        set({ oauthLoadingProvider: null, authError: msg })
        useAppStore.getState().showToast(msg, 'error')
        return false
      }

      const cb = await window.api.auth.startOAuthLoopback(initRes.data.url)
      if (cb.cancelled) {
        set({ oauthLoadingProvider: null })
        return false
      }
      if (!cb.ok) {
        const msg = mapAuthErrorRu(cb.error || `Ошибка входа через ${PROVIDER_LABELS[provider]}`)
        set({ oauthLoadingProvider: null, authError: msg })
        useAppStore.getState().showToast(msg, 'error')
        return false
      }

      if (cb.code) {
        const { data, error } = await supabase.auth.exchangeCodeForSession(cb.code)
        if (error) {
          const msg = mapAuthErrorRu(error.message)
          set({ oauthLoadingProvider: null, authError: msg })
          useAppStore.getState().showToast(msg, 'error')
          return false
        }
        if (data.user) {
          const meta = data.user.user_metadata as
            | { username?: string; display_name?: string; full_name?: string; name?: string }
            | undefined
          await loadSessionUser(
            data.user.id,
            meta?.username,
            meta?.display_name ?? meta?.full_name ?? meta?.name
          )
        }
      } else if (cb.accessToken && cb.refreshToken) {
        const { data, error } = await supabase.auth.setSession({
          access_token: cb.accessToken,
          refresh_token: cb.refreshToken
        })
        if (error) {
          const msg = mapAuthErrorRu(error.message)
          set({ oauthLoadingProvider: null, authError: msg })
          useAppStore.getState().showToast(msg, 'error')
          return false
        }
        if (data.user) {
          const meta = data.user.user_metadata as
            | { username?: string; display_name?: string; full_name?: string; name?: string }
            | undefined
          await loadSessionUser(
            data.user.id,
            meta?.username,
            meta?.display_name ?? meta?.full_name ?? meta?.name
          )
        }
      } else if (mode === 'link') {
        await get().refreshLinkedIdentities()
      }

      set({ oauthLoadingProvider: null, authError: null })
      useAppStore
        .getState()
        .showToast(
          mode === 'link'
            ? `${PROVIDER_LABELS[provider]} привязан к аккаунту!`
            : `Вход выполнен через ${PROVIDER_LABELS[provider]}!`,
          'success'
        )
      return true
    } catch (err) {
      const msg = mapAuthErrorRu(
        err instanceof Error ? err.message : `Ошибка ${PROVIDER_LABELS[provider]}`
      )
      set({ oauthLoadingProvider: null, authError: msg })
      useAppStore.getState().showToast(msg, 'error')
      return false
    }
  }

  return {
    initialized: false,
    authLoading: false,
    authError: null,
    userId: null,
    profile: null,
    friends: [],
    incomingRequests: [],
    outgoingRequests: [],
    inbox: [],
    searchResults: [],
    searching: false,
    unreadCount: 0,
    avatarUploading: false,
    oauthLoadingProvider: null,
    telegramPending: null,
    linkedIdentities: buildEmptyLinkedIdentities(),
    hasPasswordLogin: false,
    messagesByFriend: {},
    lastMessageByFriend: {},
    unreadDmByFriend: {},
    activeChatFriendId: null,
    pendingRoomInvite: null,
    friendStreaks: (() => {
      try {
        const raw = localStorage.getItem('soundlex.friendStreaks.v1')
        return raw ? (JSON.parse(raw) as Record<string, { current: number; best: number; lastDate: string }>) : {}
      } catch {
        return {}
      }
    })(),
    chatLoading: false,

    clearAuthError: () => set({ authError: null }),

    cancelSocialAuth: () => {
      clearTelegramPolling()
      void window.api.auth.cancelOAuthLoopback()
      set({ oauthLoadingProvider: null, telegramPending: null })
    },

    refreshLinkedIdentities: async () => {
      const uid = get().userId
      if (!uid) {
        set({ linkedIdentities: buildEmptyLinkedIdentities(), hasPasswordLogin: false })
        return
      }

      const [nativeRes, customRes] = await Promise.all([
        supabase.auth.getUserIdentities(),
        supabase.from('linked_identities').select('*').eq('user_id', uid)
      ])

      const nativeList = nativeRes.data?.identities ?? []
      const hasPassword = nativeList.some((i) => i.provider === 'email')
      const customRows = (customRes.data ?? []) as Array<{
        id: string
        provider: SocialAuthProvider
        provider_username: string | null
        provider_display_name: string | null
      }>

      const merged = ALL_PROVIDERS.map((provider): LinkedIdentity => {
        if (provider === 'google' || provider === 'discord') {
          const found = nativeList.find((i) => i.provider === provider)
          const idData = (found?.identity_data ?? {}) as Record<string, unknown>
          const displayName =
            typeof idData.full_name === 'string'
              ? idData.full_name
              : typeof idData.name === 'string'
                ? idData.name
                : typeof idData.email === 'string'
                  ? idData.email
                  : null
          const username =
            typeof idData.preferred_username === 'string'
              ? idData.preferred_username
              : typeof idData.user_name === 'string'
                ? idData.user_name
                : null
          return {
            provider,
            linked: Boolean(found),
            username,
            displayName,
            identityId: found?.id ?? null,
            native: true
          }
        }

        const foundCustom = customRows.find((r) => r.provider === provider)
        return {
          provider,
          linked: Boolean(foundCustom),
          username: foundCustom?.provider_username ?? null,
          displayName: foundCustom?.provider_display_name ?? null,
          identityId: foundCustom?.id ?? null,
          native: false
        }
      })

      set({ linkedIdentities: merged, hasPasswordLogin: hasPassword })
    },

    signInWithProvider: async (provider) => {
      if (provider === 'telegram') return runCustomTelegramFlow('login')
      if (provider === 'yandex' || provider === 'vk') return runCustomOAuthFlow(provider, 'login')
      return runNativeOAuthFlow(provider, 'login')
    },

    linkProvider: async (provider) => {
      if (!get().userId) return false
      if (provider === 'telegram') return runCustomTelegramFlow('link')
      if (provider === 'yandex' || provider === 'vk') return runCustomOAuthFlow(provider, 'link')
      return runNativeOAuthFlow(provider, 'link')
    },

    unlinkProvider: async (provider) => {
      const uid = get().userId
      if (!uid) return false

      const currentLinkedCount =
        get().linkedIdentities.filter((i) => i.linked).length + (get().hasPasswordLogin ? 1 : 0)
      if (currentLinkedCount <= 1) {
        useAppStore
          .getState()
          .showToast('Нельзя отвязать единственный способ входа в аккаунт', 'error')
        return false
      }

      if (provider === 'google' || provider === 'discord') {
        const { data } = await supabase.auth.getUserIdentities()
        const target = data?.identities.find((i) => i.provider === provider)
        if (!target) return false
        const { error } = await supabase.auth.unlinkIdentity(target)
        if (error) {
          useAppStore.getState().showToast(mapAuthErrorRu(error.message), 'error')
          return false
        }
      } else {
        const { error } = await supabase
          .from('linked_identities')
          .delete()
          .eq('user_id', uid)
          .eq('provider', provider)
        if (error) {
          useAppStore.getState().showToast('Не удалось отвязать аккаунт', 'error')
          return false
        }
      }

      await get().refreshLinkedIdentities()
      useAppStore.getState().showToast(`${PROVIDER_LABELS[provider]} отвязан`, 'info')
      return true
    },

    init: async () => {
      if (get().initialized) return
      set({ initialized: true })

      try {
        const { data } = await supabase.auth.getSession()
        const user = data.session?.user
        if (user) {
          const meta = user.user_metadata as { username?: string; display_name?: string } | undefined
          await loadSessionUser(user.id, meta?.username, meta?.display_name)
        }
      } catch {
        // Offline or Supabase unavailable
      }

      if (!authListenerBound) {
        authListenerBound = true
        supabase.auth.onAuthStateChange((event, session) => {
          if (event === 'SIGNED_OUT' || !session?.user) {
            teardownListeners()
            set({
              userId: null,
              profile: null,
              friends: [],
              incomingRequests: [],
              outgoingRequests: [],
              inbox: [],
              unreadCount: 0
            })
          }
        })
      }
    },

    signUp: async (username, password, displayName) => {
      const cleanU = validateUsername(username)
      if (!cleanU) {
        set({
          authError: 'Юзернейм должен быть 3–24 символа: латиница (a-z), цифры или _'
        })
        return false
      }
      if (!password || password.length < 6) {
        set({ authError: 'Пароль должен быть не короче 6 символов' })
        return false
      }
      const cleanDisp = displayName.trim().slice(0, 32) || cleanU

      set({ authLoading: true, authError: null })
      try {
        const { data: taken } = await supabase
          .from('profiles')
          .select('id')
          .ilike('username', cleanU)
          .maybeSingle()
        if (taken) {
          set({ authLoading: false, authError: `Юзернейм @${cleanU} уже занят` })
          return false
        }

        const email = usernameToInternalEmail(cleanU)
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: { username: cleanU, display_name: cleanDisp }
          }
        })
        if (error) {
          set({ authLoading: false, authError: mapAuthErrorRu(error.message) })
          return false
        }
        if (!data.session || !data.user) {
          set({
            authLoading: false,
            authError:
              'Аккаунт создан, но Supabase требует подтверждения email. Отключите «Confirm email» в Authentication → Sign In / Providers → Email.'
          })
          return false
        }

        await loadSessionUser(data.user.id, cleanU, cleanDisp)
        set({ authLoading: false, authError: null })
        useAppStore.getState().showToast(`Добро пожаловать, @${cleanU}!`, 'success')
        return true
      } catch (err) {
        set({
          authLoading: false,
          authError: mapAuthErrorRu(err instanceof Error ? err.message : 'Ошибка регистрации')
        })
        return false
      }
    },

    signIn: async (username, password) => {
      const cleanU = normalizeUsername(username)
      if (!cleanU || !password) {
        set({ authError: 'Введите @username и пароль' })
        return false
      }

      set({ authLoading: true, authError: null })
      try {
        const email = usernameToInternalEmail(cleanU)
        const { data, error } = await supabase.auth.signInWithPassword({ email, password })
        if (error || !data.user) {
          set({
            authLoading: false,
            authError: mapAuthErrorRu(error?.message || 'Ошибка входа')
          })
          return false
        }

        const meta = data.user.user_metadata as
          | { username?: string; display_name?: string }
          | undefined
        await loadSessionUser(data.user.id, meta?.username ?? cleanU, meta?.display_name)
        set({ authLoading: false, authError: null })
        useAppStore.getState().showToast(`С возвращением, @${cleanU}!`, 'success')
        return true
      } catch (err) {
        set({
          authLoading: false,
          authError: mapAuthErrorRu(err instanceof Error ? err.message : 'Ошибка входа')
        })
        return false
      }
    },

    signOut: async () => {
      const uid = get().userId
      if (uid) {
        try {
          await supabase
            .from('profiles')
            .update({ is_playing: false, active_room_url: null, active_room_name: null })
            .eq('id', uid)
        } catch {
          // Ignore
        }
      }
      teardownListeners()
      void window.api.auth.cancelOAuthLoopback()
      await supabase.auth.signOut()
      set({
        userId: null,
        profile: null,
        friends: [],
        incomingRequests: [],
        outgoingRequests: [],
        inbox: [],
        searchResults: [],
        unreadCount: 0,
        authError: null,
        oauthLoadingProvider: null,
        telegramPending: null,
        linkedIdentities: buildEmptyLinkedIdentities(),
        hasPasswordLogin: false,
        messagesByFriend: {},
        lastMessageByFriend: {},
        unreadDmByFriend: {},
        activeChatFriendId: null,
        pendingRoomInvite: null,
        chatLoading: false
      })
      useAppStore.getState().showToast('Вы вышли из аккаунта', 'info')
    },

    checkUsernameAvailable: async (raw) => {
      const currentUsername = get().profile?.username?.toLowerCase() ?? ''
      const clean = validateUsername(raw)
      if (!clean) return 'invalid'
      if (clean === currentUsername) return 'same'
      const { data } = await supabase
        .from('profiles')
        .select('id')
        .ilike('username', clean)
        .maybeSingle()
      return data ? 'taken' : 'available'
    },

    updateProfile: async (patch) => {
      const uid = get().userId
      if (!uid) return false

      const cleanPatch: Record<string, string> = {}
      if (typeof patch.display_name === 'string') cleanPatch.display_name = patch.display_name
      if (typeof patch.bio === 'string') cleanPatch.bio = patch.bio
      if (typeof patch.status_text === 'string') cleanPatch.status_text = patch.status_text
      if (typeof patch.accent_color === 'string') cleanPatch.accent_color = patch.accent_color

      if (typeof patch.username === 'string') {
        const cleanU = validateUsername(patch.username)
        if (!cleanU) {
          useAppStore
            .getState()
            .showToast('Юзернейм: 3–24 символа (a-z, 0-9 или _)', 'error')
          return false
        }
        const currentU = get().profile?.username?.toLowerCase() ?? ''
        if (cleanU !== currentU) {
          cleanPatch.username = cleanU
        }
      }

      const { data, error } = await supabase
        .from('profiles')
        .update(cleanPatch)
        .eq('id', uid)
        .select('*')
        .single()
      if (error || !data) {
        const msg = (error?.message || '').toLowerCase()
        if (error?.code === '23505' || msg.includes('duplicate key') || msg.includes('unique')) {
          useAppStore.getState().showToast('Этот @username уже занят', 'error')
        } else {
          useAppStore.getState().showToast('Не удалось сохранить профиль', 'error')
        }
        return false
      }
      const nextProf = data as UserProfile
      set({ profile: nextProf })
      if (cleanPatch.display_name) {
        useRoomStore.getState().setNickname(nextProf.display_name)
      }
      useAppStore.getState().showToast('Профиль обновлён', 'success')
      return true
    },

    uploadAvatar: async () => {
      const uid = get().userId
      if (!uid) return false
      const selected = await window.api.dialog.selectImage()
      if (!selected) return false

      set({ avatarUploading: true })
      try {
        const blob = await resizeAvatarToJpeg(selected, 256)
        const storagePath = `${uid}/avatar.jpg`
        const { error: upErr } = await supabase.storage
          .from('avatars')
          .upload(storagePath, blob, {
            contentType: 'image/jpeg',
            upsert: true,
            cacheControl: '60'
          })
        if (upErr) throw new Error(upErr.message)

        const { data: pub } = supabase.storage.from('avatars').getPublicUrl(storagePath)
        const avatarUrl = `${pub.publicUrl}?v=${Date.now()}`
        const { data, error } = await supabase
          .from('profiles')
          .update({ avatar_url: avatarUrl })
          .eq('id', uid)
          .select('*')
          .single()
        if (error || !data) throw new Error(error?.message || 'Ошибка сохранения аватара')
        set({ profile: data as UserProfile })
        useAppStore.getState().showToast('Аватар обновлён!', 'success')
        return true
      } catch (err) {
        useAppStore.getState().showToast(
          err instanceof Error ? err.message : 'Не удалось загрузить аватар',
          'error'
        )
        return false
      } finally {
        set({ avatarUploading: false })
      }
    },

    refreshSocialData: async () => {
      const uid = get().userId
      if (!uid) return

      const [fsRes, inboxRes] = await Promise.all([
        supabase
          .from('friendships')
          .select('*')
          .or(`requester_id.eq.${uid},addressee_id.eq.${uid}`)
          .order('updated_at', { ascending: false }),
        supabase
          .from('shared_inbox')
          .select('*')
          .eq('recipient_id', uid)
          .order('created_at', { ascending: false })
          .limit(50)
      ])

      const rows = (fsRes.data ?? []) as FriendshipRecord[]
      const inboxRows = (inboxRes.data ?? []) as SharedInboxItem[]

      const profileIds = new Set<string>()
      for (const r of rows) {
        profileIds.add(r.requester_id === uid ? r.addressee_id : r.requester_id)
      }
      for (const msg of inboxRows) {
        profileIds.add(msg.sender_id)
      }

      const profileMap = new Map<string, UserProfile>()
      if (profileIds.size > 0) {
        const { data: profs } = await supabase
          .from('profiles')
          .select('*')
          .in('id', Array.from(profileIds))
        for (const p of (profs ?? []) as UserProfile[]) {
          profileMap.set(p.id, p)
        }
      }

      const friends: FriendEntry[] = []
      const incomingRequests: FriendEntry[] = []
      const outgoingRequests: FriendEntry[] = []

      for (const fs of rows) {
        const otherId = fs.requester_id === uid ? fs.addressee_id : fs.requester_id
        const otherProfile = profileMap.get(otherId)
        if (!otherProfile) continue
        if (fs.status === 'accepted') {
          friends.push({ friendship: fs, profile: otherProfile, direction: 'friend' })
        } else if (fs.addressee_id === uid) {
          incomingRequests.push({ friendship: fs, profile: otherProfile, direction: 'incoming' })
        } else {
          outgoingRequests.push({ friendship: fs, profile: otherProfile, direction: 'outgoing' })
        }
      }

      const enrichedInbox: SharedInboxItem[] = inboxRows.map((item) => ({
        ...item,
        sender: profileMap.get(item.sender_id) ?? null
      }))

      set({
        friends,
        incomingRequests,
        outgoingRequests,
        inbox: enrichedInbox,
        unreadCount: recalcUnread(incomingRequests, enrichedInbox)
      })
    },

    syncPresence: async (force = false) => {
      const uid = get().userId
      if (!uid) return

      const player = usePlayerStore.getState()
      const room = useRoomStore.getState()
      const track = player.currentTrack
      const cover =
        track?.public_cover_url && track.public_cover_url.startsWith('https://')
          ? track.public_cover_url
          : null

      const effectLabel =
        player.audioEffect.preset === 'slowed'
          ? 'Slowed + Reverb'
          : player.audioEffect.preset === 'nightcore'
            ? 'Nightcore'
            : null

      const activeRoomUrl =
        room.mode !== 'idle' && room.inviteUrl && room.inviteUrl.startsWith('https://')
          ? room.inviteUrl
          : room.mode !== 'idle'
            ? room.inviteUrl
            : null
      const activeRoomName = room.mode !== 'idle' ? room.roomState?.name ?? null : null

      const key = `${track?.title ?? ''}|${track?.artist ?? ''}|${player.isPlaying ? 1 : 0}|${effectLabel ?? ''}|${activeRoomUrl ?? ''}`
      const now = Date.now()
      if (!force && key === lastPresenceKey && now - lastPresenceAt < 8000) return
      lastPresenceKey = key
      lastPresenceAt = now

      try {
        await supabase
          .from('profiles')
          .update({
            current_track_title: track ? track.title : null,
            current_track_artist: track ? track.artist : null,
            current_track_cover: cover,
            current_effect: effectLabel,
            is_playing: Boolean(track && player.isPlaying),
            active_room_url: activeRoomUrl,
            active_room_name: activeRoomName,
            last_seen_at: new Date().toISOString()
          })
          .eq('id', uid)
      } catch {
        // Ignore transient offline errors
      }
    },

    searchUsers: async (query) => {
      const clean = normalizeUsername(query)
      if (!clean || clean.length < 2) {
        set({ searchResults: [], searching: false })
        return
      }
      set({ searching: true })
      try {
        const safe = clean.replace(/[%_,]/g, '')
        const { data } = await supabase
          .from('profiles')
          .select('*')
          .or(`username.ilike.%${safe}%,display_name.ilike.%${safe}%`)
          .limit(20)
        const uid = get().userId
        const list = ((data ?? []) as UserProfile[]).filter((p) => p.id !== uid)
        set({ searchResults: list })
      } finally {
        set({ searching: false })
      }
    },

    sendFriendRequest: async (targetUserId) => {
      const uid = get().userId
      if (!uid || targetUserId === uid) return false
      const { error } = await supabase.from('friendships').insert({
        requester_id: uid,
        addressee_id: targetUserId,
        status: 'pending'
      })
      if (error) {
        useAppStore.getState().showToast('Заявка уже отправлена или вы уже друзья', 'info')
        return false
      }
      await get().refreshSocialData()
      useAppStore.getState().showToast('Заявка в друзья отправлена!', 'success')
      return true
    },

    acceptFriendRequest: async (friendshipId) => {
      const { error } = await supabase
        .from('friendships')
        .update({ status: 'accepted', updated_at: new Date().toISOString() })
        .eq('id', friendshipId)
      if (error) {
        useAppStore.getState().showToast('Не удалось принять заявку', 'error')
        return false
      }
      await get().refreshSocialData()
      useAppStore.getState().showToast('Теперь вы друзья!', 'success')
      return true
    },

    removeFriendship: async (friendshipId) => {
      const { error } = await supabase.from('friendships').delete().eq('id', friendshipId)
      if (error) {
        useAppStore.getState().showToast('Ошибка удаления', 'error')
        return false
      }
      await get().refreshSocialData()
      return true
    },

    sendTrackToFriend: async (friendId, track, shareUrl, note = '') => {
      const uid = get().userId
      if (!uid) return false
      const cover =
        track.public_cover_url && track.public_cover_url.startsWith('https://')
          ? track.public_cover_url
          : null
      const { error } = await supabase.from('shared_inbox').insert({
        sender_id: uid,
        recipient_id: friendId,
        track_title: track.title,
        track_artist: track.artist,
        track_cover: cover,
        share_url: shareUrl,
        note: note.trim().slice(0, 200)
      })
      if (error) {
        useAppStore.getState().showToast('Не удалось отправить трек другу', 'error')
        return false
      }
      useAppStore.getState().showToast(`Трек «${track.title}» отправлен другу!`, 'success')
      return true
    },

    markInboxRead: async (id) => {
      await supabase.from('shared_inbox').update({ is_read: true }).eq('id', id)
      set((s) => {
        const nextInbox = s.inbox.map((i) => (i.id === id ? { ...i, is_read: true } : i))
        return { inbox: nextInbox, unreadCount: recalcUnread(s.incomingRequests, nextInbox) }
      })
    },

    deleteInboxItem: async (id) => {
      await supabase.from('shared_inbox').delete().eq('id', id)
      set((s) => {
        const nextInbox = s.inbox.filter((i) => i.id !== id)
        return { inbox: nextInbox, unreadCount: recalcUnread(s.incomingRequests, nextInbox) }
      })
    },

    dismissRoomInvite: () => set({ pendingRoomInvite: null }),

    refreshDmSummary: async () => {
      const uid = get().userId
      if (!uid) return
      try {
        const { data } = await supabase
          .from('direct_messages')
          .select('*')
          .or(`sender_id.eq.${uid},recipient_id.eq.${uid}`)
          .order('created_at', { ascending: false })
          .limit(200)
        const rows = (data ?? []) as DirectMessage[]
        const lastMap: Record<string, DirectMessage> = {}
        const unreadMap: Record<string, number> = {}
        for (const m of rows) {
          const otherId = m.sender_id === uid ? m.recipient_id : m.sender_id
          if (!lastMap[otherId]) lastMap[otherId] = m
          if (m.recipient_id === uid && !m.is_read) {
            unreadMap[otherId] = (unreadMap[otherId] ?? 0) + 1
          }
        }
        set((s) => ({
          lastMessageByFriend: lastMap,
          unreadDmByFriend: unreadMap,
          unreadCount: recalcUnread(s.incomingRequests, s.inbox, unreadMap)
        }))
      } catch {
        // Table may not exist yet before schema.sql is applied
      }
    },

    loadConversation: async (friendId) => {
      const uid = get().userId
      if (!uid || !friendId) return
      set({ chatLoading: true })
      try {
        const { data } = await supabase
          .from('direct_messages')
          .select('*')
          .or(
            `and(sender_id.eq.${uid},recipient_id.eq.${friendId}),and(sender_id.eq.${friendId},recipient_id.eq.${uid})`
          )
          .order('created_at', { ascending: true })
          .limit(120)
        const list = (data ?? []) as DirectMessage[]
        const last = list[list.length - 1]
        // Compute per-friend streak from message/invite dates
        const dayKeyOf = (ms: number): string => {
          const d = new Date(ms)
          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
        }
        const daySet = new Set<string>()
        for (const m of list) {
          const ms = Date.parse(m.created_at)
          if (Number.isFinite(ms)) daySet.add(dayKeyOf(ms))
        }
        const nowMs = Date.now()
        const todayK = dayKeyOf(nowMs)
        const yestK = dayKeyOf(nowMs - 86400000)
        let cur = 0
        if (daySet.has(todayK) || daySet.has(yestK)) {
          let c = daySet.has(todayK) ? nowMs : nowMs - 86400000
          while (daySet.has(dayKeyOf(c))) {
            cur += 1
            c -= 86400000
          }
        }
        const sortedMs = Array.from(daySet)
          .map((k) => {
            const [y, mo, da] = k.split('-').map(Number)
            return new Date(y, mo - 1, da, 12, 0, 0).getTime()
          })
          .sort((a, b) => a - b)
        let best = 0
        let run = 0
        for (let i = 0; i < sortedMs.length; i++) {
          if (i > 0 && Math.round((sortedMs[i] - sortedMs[i - 1]) / 86400000) === 1) run += 1
          else run = 1
          if (run > best) best = run
        }
        set((s) => {
          const prev = s.friendStreaks[friendId]
          const nextEntry = {
            current: Math.max(cur, prev && (prev.lastDate === todayK || prev.lastDate === yestK) ? prev.current : 0),
            best: Math.max(best, prev?.best ?? 0, cur),
            lastDate: daySet.has(todayK) ? todayK : prev?.lastDate || (last ? dayKeyOf(Date.parse(last.created_at)) : '')
          }
          const nextStreaks = { ...s.friendStreaks, [friendId]: nextEntry }
          try {
            localStorage.setItem('soundlex.friendStreaks.v1', JSON.stringify(nextStreaks))
          } catch {}
          return {
            messagesByFriend: { ...s.messagesByFriend, [friendId]: list },
            friendStreaks: nextStreaks,
            ...(last ? { lastMessageByFriend: { ...s.lastMessageByFriend, [friendId]: last } } : {})
          }
        })

        const unreadIds = list.filter((m) => m.recipient_id === uid && !m.is_read).map((m) => m.id)
        if (unreadIds.length > 0) {
          await supabase.from('direct_messages').update({ is_read: true }).in('id', unreadIds)
          set((s) => {
            const nextUnread = { ...s.unreadDmByFriend }
            delete nextUnread[friendId]
            return {
              unreadDmByFriend: nextUnread,
              unreadCount: recalcUnread(s.incomingRequests, s.inbox, nextUnread)
            }
          })
        }
      } finally {
        set({ chatLoading: false })
      }
    },

    openFriendChat: async (friendId) => {
      set({ activeChatFriendId: friendId })
      await get().loadConversation(friendId)
    },

    closeFriendChat: () => set({ activeChatFriendId: null }),

    recordFriendStreakActivity: (friendId) => {
      if (!friendId) return
      const dayKeyOf = (ms: number): string => {
        const d = new Date(ms)
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      }
      const todayK = dayKeyOf(Date.now())
      const yestK = dayKeyOf(Date.now() - 86400000)
      set((s) => {
        const prev = s.friendStreaks[friendId]
        let nextCur = 1
        if (prev?.lastDate === todayK) nextCur = Math.max(1, prev.current)
        else if (prev?.lastDate === yestK) nextCur = Math.max(1, prev.current) + 1
        const nextStreaks = {
          ...s.friendStreaks,
          [friendId]: {
            current: nextCur,
            best: Math.max(prev?.best ?? 0, nextCur),
            lastDate: todayK
          }
        }
        try {
          localStorage.setItem('soundlex.friendStreaks.v1', JSON.stringify(nextStreaks))
        } catch {}
        return { friendStreaks: nextStreaks }
      })
    },

    sendDirectMessage: async (friendId, body, kind = 'text', metadata = {}) => {
      const uid = get().userId
      if (!uid || !friendId) return false
      const trimmed = body.trim().slice(0, 1000)
      if (kind === 'text' && !trimmed) return false

      const { data, error } = await supabase
        .from('direct_messages')
        .insert({
          sender_id: uid,
          recipient_id: friendId,
          kind,
          body: trimmed,
          metadata
        })
        .select('*')
        .single()
      if (error || !data) {
        const msg = (error?.message || '').toLowerCase()
        if (msg.includes('relation') && msg.includes('does not exist')) {
          useAppStore
            .getState()
            .showToast('Таблица чата ещё не создана в Supabase (обновите schema.sql)', 'error')
        } else {
          useAppStore.getState().showToast('Не удалось отправить сообщение', 'error')
        }
        return false
      }
      const inserted = data as DirectMessage
      set((s) => {
        const existing = s.messagesByFriend[friendId] ?? []
        const nextList = existing.some((m) => m.id === inserted.id)
          ? existing
          : [...existing, inserted]
        return {
          messagesByFriend: { ...s.messagesByFriend, [friendId]: nextList },
          lastMessageByFriend: { ...s.lastMessageByFriend, [friendId]: inserted }
        }
      })
      get().recordFriendStreakActivity(friendId)
      return true
    },

    sendRoomInviteToFriend: async (friendId) => {
      const room = useRoomStore.getState()
      if (room.mode === 'idle' || !room.inviteUrl || !room.roomCode) {
        useAppStore.getState().showToast('Сначала создайте комнату или подключитесь к ней', 'info')
        return false
      }
      const player = usePlayerStore.getState()
      const roomName = room.roomState?.name || 'Комната Soundlex'
      const ok = await get().sendDirectMessage(
        friendId,
        `Приглашение в комнату «${roomName}»`,
        'room_invite',
        {
          room_code: room.roomCode,
          room_name: roomName,
          room_url: room.inviteUrl,
          track_title: player.currentTrack?.title ?? null,
          track_artist: player.currentTrack?.artist ?? null
        }
      )
      if (ok) {
        useAppStore.getState().showToast('Приглашение в комнату отправлено!', 'success')
      }
      return ok
    },

    sendTrackCardInChat: async (friendId, track) => {
      const cover =
        track.public_cover_url && track.public_cover_url.startsWith('https://')
          ? track.public_cover_url
          : null
      const ok = await get().sendDirectMessage(
        friendId,
        `${track.artist} — ${track.title}`,
        'track',
        {
          title: track.title,
          artist: track.artist,
          album: track.album,
          duration: track.duration,
          cover_url: cover,
          source_url: track.source_url
        }
      )
      if (ok) {
        useAppStore.getState().showToast(`Трек «${track.title}» отправлен в чат!`, 'success')
      }
      return ok
    },

    syncingLibrary: false,
    lastLibrarySyncAt: null,
    syncLibraryWithCloud: async (quiet = false) => {
      if (get().syncingLibrary) return
      set({ syncingLibrary: true })
      const res = await runCloudLibrarySync()
      set({
        syncingLibrary: false,
        ...(res.ok && res.updatedAt ? { lastLibrarySyncAt: res.updatedAt } : {})
      })
      if (!quiet) {
        if (res.ok) {
          useAppStore
            .getState()
            .showToast(
              `Синхронизировано: ${res.libraryCount ?? 0} треков, ${res.favoritesCount ?? 0} избр., ${res.playlistsCount ?? 0} плейлистов`,
              'success'
            )
        } else if (res.reason !== 'not_logged_in') {
          useAppStore.getState().showToast('Не удалось синхронизировать с облаком', 'error')
        }
      }
    }
  }
})
