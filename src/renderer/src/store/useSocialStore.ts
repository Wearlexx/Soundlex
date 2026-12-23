import { create } from 'zustand'
import type { RealtimeChannel } from '@supabase/supabase-js'
import type {
  FriendEntry,
  FriendshipRecord,
  SharedInboxItem,
  Track,
  UserProfile
} from '@shared/types'
import {
  normalizeUsername,
  supabase,
  usernameToInternalEmail,
  validateUsername
} from '@renderer/services/supabase'
import { useAppStore } from '@renderer/store/useAppStore'
import { usePlayerStore } from '@renderer/store/usePlayerStore'
import { useRoomStore } from '@renderer/store/useRoomStore'
import { toMediaUrl } from '@renderer/utils/format'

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
  return raw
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

  init: () => Promise<void>
  clearAuthError: () => void
  signUp: (username: string, password: string, displayName: string) => Promise<boolean>
  signIn: (username: string, password: string) => Promise<boolean>
  signOut: () => Promise<void>
  updateProfile: (patch: {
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
}

let realtimeChannel: RealtimeChannel | null = null
let heartbeatTimer: ReturnType<typeof setInterval> | null = null
let playerUnsub: (() => void) | null = null
let roomUnsub: (() => void) | null = null
let lastPresenceKey = ''
let lastPresenceAt = 0
let authListenerBound = false

function teardownListeners(): void {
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
  const recalcUnread = (incoming: FriendEntry[], inbox: SharedInboxItem[]): number => {
    const unreadInbox = inbox.filter((i) => !i.is_read).length
    return incoming.length + unreadInbox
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
    bindRealtimeAndPresence(uid)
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

    clearAuthError: () => set({ authError: null }),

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
        authError: null
      })
      useAppStore.getState().showToast('Вы вышли из аккаунта', 'info')
    },

    updateProfile: async (patch) => {
      const uid = get().userId
      if (!uid) return false
      const { data, error } = await supabase
        .from('profiles')
        .update(patch)
        .eq('id', uid)
        .select('*')
        .single()
      if (error || !data) {
        useAppStore.getState().showToast('Не удалось сохранить профиль', 'error')
        return false
      }
      const nextProf = data as UserProfile
      set({ profile: nextProf })
      if (patch.display_name) {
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
    }
  }
})
