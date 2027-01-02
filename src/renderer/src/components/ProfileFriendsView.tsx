import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Camera,
  Check,
  CheckCheck,
  ChevronDown,
  Copy,
  Disc3,
  Download,
  ExternalLink,
  Inbox,
  Link2,
  Loader2,
  LogOut,
  MessageCircle,
  Music2,
  Pencil,
  Play,
  Radio,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Trash2,
  Unlink,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  X
} from 'lucide-react'
import type { FriendEntry, SocialAuthProvider } from '@shared/types'
import { formatLastSeenRu, isUserOnline, normalizeUsername } from '@renderer/services/supabase'
import { useAppStore } from '@renderer/store/useAppStore'
import { SoundlexStreakBadge } from './StreakBadge'
import { useDiscoverStore } from '@renderer/store/useDiscoverStore'
import { useImportStore } from '@renderer/store/useImportStore'
import { usePlayerStore } from '@renderer/store/usePlayerStore'
import { useRoomStore } from '@renderer/store/useRoomStore'
import { useSocialStore } from '@renderer/store/useSocialStore'

const DM_QUICK_EMOJIS = ['🔥', '💜', '🎧', '😭', '⚡', '💀', '✨', '🤘']

const PROFILE_ACCENTS = ['#7c5cff', '#1db954', '#38bdf8', '#f43f5e', '#f59e0b', '#ec4899']

interface ProviderMeta {
  id: SocialAuthProvider
  label: string
  shortLabel: string
  badgeClass: string
  hoverClass: string
}

const SOCIAL_PROVIDERS: ProviderMeta[] = [
  {
    id: 'telegram',
    label: 'Telegram',
    shortLabel: 'Telegram',
    badgeClass: 'border-sky-400/25 bg-sky-500/12 text-sky-100',
    hoverClass: 'hover:border-sky-400/50 hover:bg-sky-500/20'
  },
  {
    id: 'google',
    label: 'Google',
    shortLabel: 'Google',
    badgeClass: 'border-white/15 bg-white/[0.06] text-zinc-100',
    hoverClass: 'hover:border-white/30 hover:bg-white/[0.12]'
  },
  {
    id: 'yandex',
    label: 'Яндекс ID',
    shortLabel: 'Яндекс ID',
    badgeClass: 'border-red-400/25 bg-red-500/12 text-red-100',
    hoverClass: 'hover:border-red-400/50 hover:bg-red-500/20'
  },
  {
    id: 'vk',
    label: 'VK ID',
    shortLabel: 'VK ID',
    badgeClass: 'border-blue-400/25 bg-blue-500/14 text-blue-100',
    hoverClass: 'hover:border-blue-400/50 hover:bg-blue-500/22'
  },
  {
    id: 'discord',
    label: 'Discord',
    shortLabel: 'Discord',
    badgeClass: 'border-indigo-400/25 bg-indigo-500/14 text-indigo-100',
    hoverClass: 'hover:border-indigo-400/50 hover:bg-indigo-500/22'
  }
]

function ProviderIcon({
  provider,
  className = 'h-4 w-4'
}: {
  provider: SocialAuthProvider
  className?: string
}): React.JSX.Element {
  switch (provider) {
    case 'telegram':
      return (
        <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
          <path d="M21.94 4.34a1.1 1.1 0 0 0-1.15-.18L2.88 11.4c-.77.31-.74 1.4.04 1.67l4.46 1.54 1.72 5.34c.23.72 1.13.94 1.66.41l2.47-2.48 4.65 3.41c.64.47 1.55.12 1.72-.65l3.1-14.98c.1-.51-.12-1.03-.76-1.32ZM9.45 14.24l8.8-5.57c.16-.1.32.12.18.24l-7.24 6.66-.28 3.24-1.46-4.57Z" />
        </svg>
      )
    case 'google':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
          <path fill="#EA4335" d="M12 10.2v3.9h5.45c-.24 1.25-.96 2.3-2.04 3l3.3 2.56c1.92-1.77 3.03-4.38 3.03-7.48 0-.72-.06-1.41-.19-2.08H12Z" />
          <path fill="#34A853" d="M12 22c2.74 0 5.04-.91 6.72-2.46l-3.3-2.56c-.91.61-2.07.98-3.42.98-2.63 0-4.86-1.78-5.65-4.17H2.94v2.63A10 10 0 0 0 12 22Z" />
          <path fill="#4A90E2" d="M6.35 13.79a5.98 5.98 0 0 1 0-3.58V7.58H2.94a10 10 0 0 0 0 8.84l3.41-2.63Z" />
          <path fill="#FBBC05" d="M12 6.04c1.49 0 2.83.51 3.88 1.52l2.91-2.91C17.04 3.01 14.74 2 12 2a10 10 0 0 0-9.06 5.58l3.41 2.63C7.14 7.82 9.37 6.04 12 6.04Z" />
        </svg>
      )
    case 'yandex':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
          <circle cx="12" cy="12" r="10.5" fill="#FC3F1D" />
          <path
            fill="#FFFFFF"
            d="M13.52 17.5h2.15V6.5h-3.13c-3.15 0-4.8 1.62-4.8 4.02 0 1.92.91 3.05 2.53 3.74L7.48 17.5h2.33l2.99-3.9-.76-.51c-1.36-.91-2.06-1.56-2.06-2.86 0-1.22.85-2.05 2.48-2.05h1.06v9.32Z"
          />
        </svg>
      )
    case 'vk':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
          <rect x="1.5" y="1.5" width="21" height="21" rx="6" fill="#0077FF" />
          <path
            fill="#FFFFFF"
            d="M12.92 16.5c-4.7 0-7.38-3.22-7.5-8.58h2.36c.08 3.93 1.81 5.6 3.19 5.94V7.92h2.22v3.39c1.36-.15 2.79-1.69 3.27-3.39h2.22c-.37 2.1-1.92 3.64-3.02 4.28 1.1.51 2.86 1.86 3.53 4.3h-2.44c-.52-1.64-1.82-2.9-3.54-3.08v3.08h-.29Z"
          />
        </svg>
      )
    case 'discord':
      return (
        <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
          <path d="M19.27 5.33A17.1 17.1 0 0 0 15.05 4a12.3 12.3 0 0 0-.55 1.13 15.9 15.9 0 0 0-5 0A12.3 12.3 0 0 0 8.95 4a17.1 17.1 0 0 0-4.22 1.33C2.06 9.35 1.34 13.28 1.7 17.15a17.3 17.3 0 0 0 5.18 2.63 12.7 12.7 0 0 0 1.11-1.81 11.2 11.2 0 0 1-1.74-.84c.15-.11.29-.22.43-.34a12.2 12.2 0 0 0 10.64 0c.14.12.28.23.43.34-.56.33-1.14.61-1.74.84.32.64.7 1.24 1.11 1.81a17.2 17.2 0 0 0 5.18-2.63c.42-4.48-.72-8.37-3.03-11.82ZM8.68 14.81c-1.01 0-1.84-.93-1.84-2.07s.81-2.07 1.84-2.07 1.85.93 1.84 2.07c0 1.14-.81 2.07-1.84 2.07Zm6.64 0c-1.01 0-1.84-.93-1.84-2.07s.81-2.07 1.84-2.07 1.85.93 1.84 2.07c0 1.14-.81 2.07-1.84 2.07Z" />
        </svg>
      )
  }
}

function Avatar({
  url,
  name,
  accent,
  size = 'md',
  online
}: {
  url: string | null
  name: string
  accent?: string
  size?: 'sm' | 'md' | 'lg'
  online?: boolean
}): React.JSX.Element {
  const cls =
    size === 'lg'
      ? 'h-20 w-20 text-2xl'
      : size === 'sm'
        ? 'h-9 w-9 text-xs'
        : 'h-11 w-11 text-sm'
  const letter = (name || '?').trim().charAt(0).toUpperCase()
  return (
    <div className="relative shrink-0">
      <div
        className={`flex items-center justify-center overflow-hidden rounded-full border border-white/15 font-bold text-white shadow-lg ${cls}`}
        style={{
          background: url
            ? '#18181b'
            : `linear-gradient(135deg, ${accent || '#7c5cff'}, rgba(15,23,42,0.9))`
        }}
      >
        {url ? (
          <img src={url} alt={name} className="h-full w-full object-cover" />
        ) : (
          <span>{letter}</span>
        )}
      </div>
      {typeof online === 'boolean' && (
        <span
          className={`absolute right-0 bottom-0 rounded-full border-2 border-[#0e1018] ${
            size === 'lg' ? 'h-4 w-4' : 'h-3 w-3'
          } ${online ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]' : 'bg-zinc-600'}`}
        />
      )}
    </div>
  )
}

export function ProfileFriendsView(): React.JSX.Element {
  const userId = useSocialStore((s) => s.userId)
  const profile = useSocialStore((s) => s.profile)
  const authLoading = useSocialStore((s) => s.authLoading)
  const authError = useSocialStore((s) => s.authError)
  const avatarUploading = useSocialStore((s) => s.avatarUploading)
  const friendStreaks = useSocialStore((s) => s.friendStreaks)
  const oauthLoadingProvider = useSocialStore((s) => s.oauthLoadingProvider)
  const telegramPending = useSocialStore((s) => s.telegramPending)
  const linkedIdentities = useSocialStore((s) => s.linkedIdentities)
  const hasPasswordLogin = useSocialStore((s) => s.hasPasswordLogin)
  const friends = useSocialStore((s) => s.friends)
  const incomingRequests = useSocialStore((s) => s.incomingRequests)
  const outgoingRequests = useSocialStore((s) => s.outgoingRequests)
  const inbox = useSocialStore((s) => s.inbox)
  const searchResults = useSocialStore((s) => s.searchResults)
  const searching = useSocialStore((s) => s.searching)

  const clearAuthError = useSocialStore((s) => s.clearAuthError)
  const signIn = useSocialStore((s) => s.signIn)
  const signUp = useSocialStore((s) => s.signUp)
  const signInWithProvider = useSocialStore((s) => s.signInWithProvider)
  const linkProvider = useSocialStore((s) => s.linkProvider)
  const unlinkProvider = useSocialStore((s) => s.unlinkProvider)
  const cancelSocialAuth = useSocialStore((s) => s.cancelSocialAuth)
  const signOut = useSocialStore((s) => s.signOut)
  const checkUsernameAvailable = useSocialStore((s) => s.checkUsernameAvailable)
  const updateProfile = useSocialStore((s) => s.updateProfile)
  const uploadAvatar = useSocialStore((s) => s.uploadAvatar)
  const searchUsers = useSocialStore((s) => s.searchUsers)
  const sendFriendRequest = useSocialStore((s) => s.sendFriendRequest)
  const acceptFriendRequest = useSocialStore((s) => s.acceptFriendRequest)
  const removeFriendship = useSocialStore((s) => s.removeFriendship)
  const markInboxRead = useSocialStore((s) => s.markInboxRead)
  const deleteInboxItem = useSocialStore((s) => s.deleteInboxItem)
  const refreshSocialData = useSocialStore((s) => s.refreshSocialData)
  const messagesByFriend = useSocialStore((s) => s.messagesByFriend)
  const lastMessageByFriend = useSocialStore((s) => s.lastMessageByFriend)
  const unreadDmByFriend = useSocialStore((s) => s.unreadDmByFriend)
  const activeChatFriendId = useSocialStore((s) => s.activeChatFriendId)
  const chatLoading = useSocialStore((s) => s.chatLoading)
  const openFriendChat = useSocialStore((s) => s.openFriendChat)
  const closeFriendChat = useSocialStore((s) => s.closeFriendChat)
  const sendDirectMessage = useSocialStore((s) => s.sendDirectMessage)
  const sendRoomInviteToFriend = useSocialStore((s) => s.sendRoomInviteToFriend)
  const sendTrackCardInChat = useSocialStore((s) => s.sendTrackCardInChat)
  const syncingLibrary = useSocialStore((s) => s.syncingLibrary)
  const syncLibraryWithCloud = useSocialStore((s) => s.syncLibraryWithCloud)

  const showToast = useAppStore((s) => s.showToast)
  const setActiveView = useAppStore((s) => s.setActiveView)
  const currentTrack = usePlayerStore((s) => s.currentTrack)
  const isPlaying = usePlayerStore((s) => s.isPlaying)
  const joinRoom = useRoomStore((s) => s.joinRoom)
  const roomMode = useRoomStore((s) => s.mode)
  const saveSharedTrackUrl = useRoomStore((s) => s.saveSharedTrackUrl)
  const openShareModal = useRoomStore((s) => s.openShareModal)
  const importUrl = useImportStore((s) => s.importUrl)
  const playDiscoverTrack = useDiscoverStore((s) => s.playDiscoverTrack)

  const [authMode, setAuthMode] = useState<'login' | 'register'>('login')
  const [usernameInput, setUsernameInput] = useState('')
  const [displayNameInput, setDisplayNameInput] = useState('')
  const [passwordInput, setPasswordInput] = useState('')

  const [tab, setTab] = useState<'friends' | 'chat' | 'search' | 'requests' | 'inbox'>('friends')
  const [chatDraft, setChatDraft] = useState('')
  const [emojiOpen, setEmojiOpen] = useState(false)
  const chatBottomRef = useRef<HTMLDivElement | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [editingProfile, setEditingProfile] = useState(false)
  const [editUsername, setEditUsername] = useState('')
  const [usernameStatus, setUsernameStatus] = useState<'same' | 'invalid' | 'available' | 'taken' | 'checking'>('same')
  const [editDisplay, setEditDisplay] = useState('')
  const [editBio, setEditBio] = useState('')
  const [editStatus, setEditStatus] = useState('')
  const [editAccent, setEditAccent] = useState('#7c5cff')
  const [savingInboxId, setSavingInboxId] = useState<string | null>(null)
  const [copiedUser, setCopiedUser] = useState(false)
  const [linkedExpanded, setLinkedExpanded] = useState(false)
  const [selectedFriend, setSelectedFriend] = useState<FriendEntry | null>(null)
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null)

  useEffect(() => {
    if (!userId) return
    void refreshSocialData()
  }, [userId, refreshSocialData])

  useEffect(() => {
    if (!editingProfile || !profile) return
    setEditUsername(profile.username)
    setUsernameStatus('same')
    setEditDisplay(profile.display_name)
    setEditBio(profile.bio || '')
    setEditStatus(profile.status_text || '')
    setEditAccent(profile.accent_color || '#7c5cff')
  }, [editingProfile, profile])

  useEffect(() => {
    if (!editingProfile || !profile) return
    const clean = normalizeUsername(editUsername)
    if (clean === profile.username.toLowerCase()) {
      setUsernameStatus('same')
      return
    }
    if (!/^[a-z0-9_]{3,24}$/.test(clean)) {
      setUsernameStatus('invalid')
      return
    }
    setUsernameStatus('checking')
    const timer = setTimeout(() => {
      void checkUsernameAvailable(clean).then((st) => setUsernameStatus(st))
    }, 350)
    return () => clearTimeout(timer)
  }, [editUsername, editingProfile, profile, checkUsernameAvailable])

  useEffect(() => {
    if (telegramPending?.mode === 'link' || oauthLoadingProvider) {
      setLinkedExpanded(true)
    }
  }, [telegramPending, oauthLoadingProvider])

  const sortedFriends = useMemo(() => {
    return [...friends].sort((a, b) => {
      const aOnline = isUserOnline(a.profile.last_seen_at)
      const bOnline = isUserOnline(b.profile.last_seen_at)
      const aScore = aOnline
        ? a.profile.active_room_url
          ? 3
          : a.profile.current_track_title && a.profile.is_playing
            ? 2
            : 1
        : 0
      const bScore = bOnline
        ? b.profile.active_room_url
          ? 3
          : b.profile.current_track_title && b.profile.is_playing
            ? 2
            : 1
        : 0
      if (aScore !== bScore) return bScore - aScore
      return Date.parse(b.profile.last_seen_at || '0') - Date.parse(a.profile.last_seen_at || '0')
    })
  }, [friends])

  const onlineFriendsCount = useMemo(
    () => friends.filter((f) => isUserOnline(f.profile.last_seen_at)).length,
    [friends]
  )

  useEffect(() => {
    if (!userId || tab !== 'search') return
    const timer = setTimeout(() => {
      void searchUsers(searchQuery)
    }, 280)
    return () => clearTimeout(timer)
  }, [searchQuery, tab, userId, searchUsers])

  const activeChatMessages = activeChatFriendId ? messagesByFriend[activeChatFriendId] ?? [] : []

  useEffect(() => {
    if (!userId || !profile) return
    if (tab === 'chat' && activeChatFriendId) {
      chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
  }, [userId, profile, tab, activeChatFriendId, activeChatMessages.length])

  useEffect(() => {
    if (!userId || !profile) return
    if (tab !== 'chat' && activeChatFriendId) {
      closeFriendChat()
    }
  }, [userId, profile, tab, activeChatFriendId, closeFriendChat])

  // ---------------- SIGNED OUT: LOGIN / REGISTER ----------------
  if (!userId || !profile) {
    return (
      <div className="mx-auto flex w-full max-w-md flex-col items-center justify-center py-10">
        <div className="glass-panel w-full rounded-3xl border border-white/12 p-7 shadow-2xl">
          <div className="mb-6 text-center">
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-500/35 to-emerald-500/25 ring-1 ring-white/15">
              <Users className="h-7 w-7 text-white" />
            </div>
            <h1 className="text-xl font-bold text-white">Аккаунт Soundlex</h1>
            <p className="mt-1 text-xs text-zinc-400">
              Добавляйте друзей по <code className="text-violet-300">@username</code>, смотрите, кто что слушает, и заходите в комнаты в 1 клик.
            </p>
          </div>

          <div className="mb-5 grid grid-cols-2 gap-1 rounded-xl border border-white/[0.08] bg-black/30 p-1">
            <button
              type="button"
              onClick={() => {
                setAuthMode('login')
                clearAuthError()
              }}
              className={`rounded-lg py-2 text-xs font-semibold transition-colors ${
                authMode === 'login' ? 'bg-white/[0.12] text-white' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Вход
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthMode('register')
                clearAuthError()
              }}
              className={`rounded-lg py-2 text-xs font-semibold transition-colors ${
                authMode === 'register' ? 'bg-white/[0.12] text-white' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Регистрация
            </button>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (authMode === 'login') {
                void signIn(usernameInput, passwordInput)
              } else {
                void signUp(usernameInput, passwordInput, displayNameInput)
              }
            }}
            className="space-y-3"
          >
            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-300">
                Юзернейм (@username)
              </label>
              <div className="flex items-center rounded-xl border border-white/10 bg-black/35 px-3 py-2 focus-within:border-violet-400/55">
                <span className="mr-1 text-xs font-semibold text-zinc-500">@</span>
                <input
                  type="text"
                  value={usernameInput}
                  onChange={(e) => setUsernameInput(normalizeUsername(e.target.value))}
                  placeholder="wearlex"
                  maxLength={24}
                  autoComplete="username"
                  className="w-full bg-transparent text-xs text-white placeholder-zinc-500 outline-none"
                />
              </div>
            </div>

            {authMode === 'register' && (
              <div>
                <label className="mb-1 block text-[11px] font-medium text-zinc-300">
                  Отображаемое имя
                </label>
                <input
                  type="text"
                  value={displayNameInput}
                  onChange={(e) => setDisplayNameInput(e.target.value)}
                  placeholder="Alex"
                  maxLength={32}
                  className="w-full rounded-xl border border-white/10 bg-black/35 px-3 py-2 text-xs text-white placeholder-zinc-500 outline-none focus:border-violet-400/55"
                />
              </div>
            )}

            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-300">Пароль</label>
              <input
                type="password"
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                placeholder="Минимум 6 символов"
                autoComplete={authMode === 'login' ? 'current-password' : 'new-password'}
                className="w-full rounded-xl border border-white/10 bg-black/35 px-3 py-2 text-xs text-white placeholder-zinc-500 outline-none focus:border-violet-400/55"
              />
            </div>

            {authError && (
              <div className="rounded-xl border border-red-500/35 bg-red-500/12 px-3 py-2 text-[11px] leading-snug text-red-200">
                {authError}
              </div>
            )}

            <button
              type="submit"
              disabled={authLoading || Boolean(oauthLoadingProvider)}
              className="ambient-transition mt-2 flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-bold text-black shadow-lg transition-transform hover:brightness-110 active:scale-[0.99] disabled:opacity-60"
              style={{
                backgroundColor: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
              }}
            >
              {authLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{authMode === 'login' ? 'Войти' : 'Создать аккаунт'}</span>
            </button>
          </form>

          {/* OAuth & Telegram Bot divider */}
          <div className="my-5 flex items-center gap-3">
            <div className="h-px flex-1 bg-white/10" />
            <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              или войти через
            </span>
            <div className="h-px flex-1 bg-white/10" />
          </div>

          {telegramPending && (
            <div className="mb-3 rounded-2xl border border-sky-400/35 bg-sky-500/12 p-3.5 text-left">
              <div className="flex items-center gap-2 text-xs font-semibold text-sky-100">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-300" />
                <span>Нажмите «Start» в Telegram-боте для входа</span>
              </div>
              <p className="mt-1 text-[11px] leading-snug text-sky-200/80">
                Если Telegram не открылся автоматически, откройте бота по кнопке или скопируйте ссылку.
              </p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void window.api.system.openExternal(telegramPending.botUrl)}
                  className="inline-flex items-center gap-1 rounded-lg bg-sky-500/25 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-sky-500/35"
                >
                  <ExternalLink className="h-3 w-3" />
                  <span>Открыть Telegram</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(telegramPending.botUrl)
                    showToast('Ссылка на Telegram-бота скопирована', 'success')
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.06] px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 hover:bg-white/[0.12]"
                >
                  <Copy className="h-3 w-3" />
                  <span>Копировать</span>
                </button>
                <button
                  type="button"
                  onClick={cancelSocialAuth}
                  className="ml-auto inline-flex items-center gap-1 rounded-lg border border-white/10 px-2.5 py-1.5 text-[11px] text-zinc-300 hover:bg-white/[0.08]"
                >
                  <X className="h-3 w-3" />
                  <span>Отмена</span>
                </button>
              </div>
            </div>
          )}

          {oauthLoadingProvider && oauthLoadingProvider !== 'telegram' && (
            <div className="mb-3 flex items-center justify-between gap-2 rounded-xl border border-violet-400/30 bg-violet-500/12 px-3 py-2 text-[11px] text-violet-100">
              <div className="flex items-center gap-2">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-300" />
                <span>Ожидаем подтверждение в браузере…</span>
              </div>
              <button
                type="button"
                onClick={cancelSocialAuth}
                className="rounded-md border border-white/15 px-2 py-0.5 text-[10px] font-semibold text-zinc-200 hover:bg-white/10"
              >
                Отмена
              </button>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            {SOCIAL_PROVIDERS.map((p, idx) => {
              const isBusy = oauthLoadingProvider === p.id
              const disabled = authLoading || (Boolean(oauthLoadingProvider) && !isBusy)
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => void signInWithProvider(p.id)}
                  className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-all disabled:opacity-45 ${
                    p.badgeClass
                  } ${p.hoverClass} ${idx === 0 ? 'col-span-2' : ''}`}
                >
                  {isBusy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ProviderIcon provider={p.id} className="h-4 w-4 shrink-0" />
                  )}
                  <span>{p.label}</span>
                </button>
              )
            })}
          </div>
        </div>
      </div>
    )
  }

  // ---------------- SIGNED IN: PROFILE + FRIENDS ----------------
  const getRelation = (targetId: string): 'friend' | 'incoming' | 'outgoing' | 'none' => {
    if (friends.some((f) => f.profile.id === targetId)) return 'friend'
    if (incomingRequests.some((r) => r.profile.id === targetId)) return 'incoming'
    if (outgoingRequests.some((r) => r.profile.id === targetId)) return 'outgoing'
    return 'none'
  }

  const unreadInboxCount = inbox.filter((i) => !i.is_read).length
  const unreadDmTotal = Object.values(unreadDmByFriend).reduce((s, n) => s + (n || 0), 0)
  const linkedCountTotal = linkedIdentities.filter((i) => i.linked).length
  const heroAccent = profile.accent_color || '#7c5cff'
  const activeChatFriend = activeChatFriendId
    ? friends.find((f) => f.profile.id === activeChatFriendId) ?? null
    : null

  const openChatWith = (friendId: string): void => {
    setSelectedFriend(null)
    setTab('chat')
    void openFriendChat(friendId)
  }

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 pb-6">
      {/* Profile Hero Card with Layered Gradient Banner */}
      <div className="glass-card relative overflow-hidden rounded-3xl">
        {/* Decorative Banner */}
        <div
          className="relative h-24 w-full"
          style={{
            background: `radial-gradient(ellipse 80% 140% at 15% 0%, ${heroAccent}66, transparent 62%), radial-gradient(ellipse 65% 120% at 90% 100%, ${heroAccent}33, transparent 70%), linear-gradient(135deg, rgba(15,18,30,0.92), rgba(9,11,18,0.96))`
          }}
        >
          <div className="absolute top-3.5 right-4 flex items-center gap-2">
            <button
              type="button"
              disabled={syncingLibrary}
              onClick={() => void syncLibraryWithCloud(false)}
              title="Синхронизировать избранное, плейлисты и рекомендации с Android"
              className="flex items-center gap-1.5 rounded-xl border border-violet-400/30 bg-violet-500/20 px-3 py-1.5 text-xs font-medium text-violet-100 backdrop-blur-md transition-colors hover:bg-violet-500/35 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncingLibrary ? 'animate-spin' : ''}`} />
              <span>{syncingLibrary ? 'Синхр…' : 'Синхр. с телефоном'}</span>
            </button>
            <button
              type="button"
              onClick={() => setEditingProfile((p) => !p)}
              className="flex items-center gap-1.5 rounded-xl border border-white/15 bg-black/35 px-3 py-1.5 text-xs font-medium text-zinc-100 backdrop-blur-md transition-colors hover:bg-black/55"
            >
              <Pencil className="h-3.5 w-3.5" />
              <span>Изменить</span>
            </button>
            <button
              type="button"
              onClick={() => void signOut()}
              className="flex items-center gap-1.5 rounded-xl border border-red-400/25 bg-black/35 px-3 py-1.5 text-xs font-medium text-red-200 backdrop-blur-md transition-colors hover:bg-red-500/25"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Выйти</span>
            </button>
          </div>
        </div>

        <div className="px-6 pb-5">
          <div className="-mt-10 flex flex-wrap items-end justify-between gap-4">
            <div className="flex min-w-0 items-end gap-4">
              <button
                type="button"
                disabled={avatarUploading}
                onClick={() => void uploadAvatar()}
                title="Сменить аватар"
                className="group relative rounded-full p-1"
                style={{
                  background: `linear-gradient(135deg, ${heroAccent}, rgba(255,255,255,0.22))`,
                  boxShadow: `0 0 28px ${heroAccent}44`
                }}
              >
                <div className="rounded-full bg-[#0e1018] p-0.5">
                  <Avatar
                    url={profile.avatar_url}
                    name={profile.display_name || profile.username}
                    accent={heroAccent}
                    size="lg"
                    online
                  />
                </div>
                <div className="absolute inset-1 flex items-center justify-center rounded-full bg-black/55 opacity-0 transition-opacity group-hover:opacity-100">
                  {avatarUploading ? (
                    <Loader2 className="h-5 w-5 animate-spin text-white" />
                  ) : (
                    <Camera className="h-5 w-5 text-white" />
                  )}
                </div>
              </button>

              <div className="min-w-0 pb-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="truncate text-2xl font-bold tracking-tight text-white">
                    {profile.display_name}
                  </h1>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(`@${profile.username}`)
                      setCopiedUser(true)
                      showToast(`Скопирован @${profile.username}`, 'success')
                      setTimeout(() => setCopiedUser(false), 1500)
                    }}
                    title="Скопировать @username"
                    className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/[0.07] px-2.5 py-0.5 font-mono text-[11px] font-medium text-zinc-100 transition-colors hover:bg-white/[0.14]"
                  >
                    <span>@{profile.username}</span>
                    {copiedUser ? (
                      <Check className="h-3 w-3 text-emerald-400" />
                    ) : (
                      <Copy className="h-3 w-3 text-zinc-400" />
                    )}
                  </button>
                </div>
                {profile.status_text && (
                  <div className="mt-1 inline-flex items-center gap-1.5 text-xs font-medium text-violet-200">
                    <Sparkles className="h-3 w-3 text-violet-300" />
                    <span>{profile.status_text}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Compact stats */}
            <div className="flex items-center gap-2 pb-1">
              <div className="rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 py-1.5 text-center">
                <div className="text-sm font-bold leading-none text-white">{friends.length}</div>
                <div className="mt-0.5 text-[10px] text-zinc-400">Друзья</div>
              </div>
              <div className="rounded-xl border border-emerald-400/20 bg-emerald-500/[0.08] px-3 py-1.5 text-center">
                <div className="text-sm font-bold leading-none text-emerald-300">
                  {onlineFriendsCount}
                </div>
                <div className="mt-0.5 text-[10px] text-emerald-200/80">Онлайн</div>
              </div>
              {unreadInboxCount > 0 && (
                <button
                  type="button"
                  onClick={() => setTab('inbox')}
                  className="rounded-xl border border-violet-400/25 bg-violet-500/12 px-3 py-1.5 text-center hover:bg-violet-500/20"
                >
                  <div className="text-sm font-bold leading-none text-violet-200">
                    {unreadInboxCount}
                  </div>
                  <div className="mt-0.5 text-[10px] text-violet-200/80">Новых</div>
                </button>
              )}
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <p className="max-w-lg text-xs text-zinc-400">
              {profile.bio || 'Расскажите о своём музыкальном вкусе…'}
            </p>
            {currentTrack && (
              <div className="inline-flex max-w-xs items-center gap-2 rounded-full border border-emerald-400/20 bg-emerald-500/[0.07] px-3 py-1 text-[11px] text-emerald-200">
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                    isPlaying ? 'animate-pulse bg-emerald-400' : 'bg-zinc-400'
                  }`}
                />
                <span className="truncate">
                  {isPlaying ? 'Друзья видят:' : 'На паузе:'}{' '}
                  <b className="font-semibold text-white">{currentTrack.title}</b>
                </span>
              </div>
            )}
          </div>

          {/* Inline profile editor with live @username availability */}
          <AnimatePresence>
            {editingProfile && (
              <motion.form
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.2 }}
                onSubmit={(e) => {
                  e.preventDefault()
                  if (usernameStatus === 'invalid' || usernameStatus === 'taken') return
                  void updateProfile({
                    username: normalizeUsername(editUsername),
                    display_name: editDisplay.trim() || profile.username,
                    bio: editBio.trim(),
                    status_text: editStatus.trim(),
                    accent_color: editAccent
                  }).then((ok) => {
                    if (ok) setEditingProfile(false)
                  })
                }}
                className="mt-4 grid grid-cols-1 gap-3 overflow-hidden rounded-2xl border border-white/10 bg-black/35 p-4 sm:grid-cols-2"
              >
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label className="text-[11px] text-zinc-400">Юзернейм</label>
                    <span
                      className={`text-[10px] font-medium ${
                        usernameStatus === 'available'
                          ? 'text-emerald-400'
                          : usernameStatus === 'taken' || usernameStatus === 'invalid'
                            ? 'text-red-400'
                            : 'text-zinc-500'
                      }`}
                    >
                      {usernameStatus === 'checking' && 'Проверяем…'}
                      {usernameStatus === 'available' && 'Свободен'}
                      {usernameStatus === 'taken' && 'Уже занят'}
                      {usernameStatus === 'invalid' && '3–24 симв. (a-z, 0-9, _)'}
                      {usernameStatus === 'same' && 'Текущий'}
                    </span>
                  </div>
                  <div className="flex items-center rounded-lg border border-white/10 bg-black/40 px-3 py-1.5 focus-within:border-violet-400/55">
                    <span className="mr-1 font-mono text-xs text-zinc-500">@</span>
                    <input
                      type="text"
                      value={editUsername}
                      onChange={(e) => setEditUsername(normalizeUsername(e.target.value))}
                      maxLength={24}
                      className="w-full bg-transparent font-mono text-xs text-white outline-none"
                    />
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">Имя</label>
                  <input
                    type="text"
                    value={editDisplay}
                    onChange={(e) => setEditDisplay(e.target.value)}
                    maxLength={32}
                    className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-1.5 text-xs text-white outline-none focus:border-violet-400/55"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">Статус</label>
                  <input
                    type="text"
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value)}
                    placeholder="В наушниках…"
                    maxLength={48}
                    className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-1.5 text-xs text-white outline-none focus:border-violet-400/55"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">О себе</label>
                  <input
                    type="text"
                    value={editBio}
                    onChange={(e) => setEditBio(e.target.value)}
                    maxLength={140}
                    className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-1.5 text-xs text-white outline-none focus:border-violet-400/55"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-zinc-400">Цвет:</span>
                  {PROFILE_ACCENTS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setEditAccent(c)}
                      className={`h-5 w-5 rounded-full border-2 transition-transform ${
                        editAccent === c ? 'scale-115 border-white' : 'border-transparent'
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingProfile(false)}
                    className="rounded-lg border border-white/10 bg-white/[0.06] px-3 py-1.5 text-xs text-zinc-300"
                  >
                    Отмена
                  </button>
                  <button
                    type="submit"
                    disabled={
                      usernameStatus === 'invalid' ||
                      usernameStatus === 'taken' ||
                      usernameStatus === 'checking'
                    }
                    className="rounded-lg bg-white px-4 py-1.5 text-xs font-semibold text-black disabled:opacity-50"
                  >
                    Сохранить
                  </button>
                </div>
              </motion.form>
            )}
          </AnimatePresence>

          {/* Collapsible linked social accounts strip */}
          <div className="mt-4 border-t border-white/[0.07] pt-3">
            <button
              type="button"
              onClick={() => setLinkedExpanded((prev) => !prev)}
              className="flex w-full items-center justify-between gap-2 rounded-xl px-1 py-1 text-left transition-colors hover:bg-white/[0.03]"
            >
              <div className="flex items-center gap-2 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                <Link2 className="h-3.5 w-3.5" />
                <span>Способы входа</span>
                <span className="rounded-full bg-white/[0.08] px-2 py-0.5 font-mono text-[10px] font-medium text-zinc-200 normal-case">
                  {linkedCountTotal} из {SOCIAL_PROVIDERS.length}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <div className="flex items-center -space-x-1">
                  {SOCIAL_PROVIDERS.map((p) => {
                    const isLinked = Boolean(
                      linkedIdentities.find((i) => i.provider === p.id)?.linked
                    )
                    return (
                      <span
                        key={p.id}
                        title={`${p.label}: ${isLinked ? 'привязан' : 'не привязан'}`}
                        className={`flex h-6 w-6 items-center justify-center rounded-full border border-[#0e1018] ${
                          isLinked ? 'bg-emerald-500/20 text-emerald-200' : 'bg-white/[0.06] text-zinc-500 opacity-50'
                        }`}
                      >
                        <ProviderIcon provider={p.id} className="h-3.5 w-3.5" />
                      </span>
                    )
                  })}
                </div>
                <ChevronDown
                  className={`h-4 w-4 text-zinc-400 transition-transform ${
                    linkedExpanded ? 'rotate-180' : ''
                  }`}
                />
              </div>
            </button>

            <AnimatePresence>
              {linkedExpanded && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.18 }}
                  className="overflow-hidden pt-3"
                >
                  {oauthLoadingProvider && oauthLoadingProvider !== 'telegram' && (
                    <div className="mb-2.5 flex items-center justify-between gap-2 rounded-xl border border-violet-400/30 bg-violet-500/12 px-3 py-2 text-[11px] text-violet-100">
                      <div className="flex items-center gap-2">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-300" />
                        <span>Подтвердите привязку в браузере…</span>
                      </div>
                      <button
                        type="button"
                        onClick={cancelSocialAuth}
                        className="rounded-md border border-white/15 px-2 py-0.5 text-[10px] hover:bg-white/10"
                      >
                        Отмена
                      </button>
                    </div>
                  )}

                  {telegramPending && telegramPending.mode === 'link' && (
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-sky-400/35 bg-sky-500/12 px-3.5 py-2.5">
                      <div className="flex items-center gap-2 text-xs text-sky-100">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-300" />
                        <span>Нажмите «Start» в Telegram-боте, чтобы привязать аккаунт</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            void window.api.system.openExternal(telegramPending.botUrl)
                          }
                          className="inline-flex items-center gap-1 rounded-lg bg-sky-500/25 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-sky-500/35"
                        >
                          <ExternalLink className="h-3 w-3" />
                          <span>Открыть</span>
                        </button>
                        <button
                          type="button"
                          onClick={cancelSocialAuth}
                          className="rounded-lg border border-white/15 px-2 py-1 text-[11px] text-zinc-200 hover:bg-white/10"
                        >
                          Отмена
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2">
                    {SOCIAL_PROVIDERS.map((p) => {
                      const info = linkedIdentities.find((i) => i.provider === p.id)
                      const isLinked = Boolean(info?.linked)
                      const isBusy = oauthLoadingProvider === p.id
                      const linkedCount = linkedCountTotal + (hasPasswordLogin ? 1 : 0)
                      const subtitle = info?.username
                        ? `@${info.username.replace(/^@+/, '')}`
                        : info?.displayName || null

                      return (
                        <div
                          key={p.id}
                          className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs transition-colors ${
                            isLinked
                              ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-100'
                              : 'border-white/[0.08] bg-white/[0.04] text-zinc-300'
                          }`}
                        >
                          <ProviderIcon provider={p.id} className="h-4 w-4 shrink-0" />
                          <div className="flex flex-col leading-tight">
                            <span className="font-semibold">{p.shortLabel}</span>
                            {isLinked && subtitle && (
                              <span className="max-w-[115px] truncate text-[10px] text-emerald-200/80">
                                {subtitle}
                              </span>
                            )}
                          </div>
                          {isLinked ? (
                            <button
                              type="button"
                              disabled={linkedCount <= 1}
                              onClick={() => void unlinkProvider(p.id)}
                              title={
                                linkedCount <= 1
                                  ? 'Нельзя отвязать единственный способ входа'
                                  : `Отвязать ${p.label}`
                              }
                              className="ml-1 rounded-lg p-1 text-emerald-200/70 hover:bg-red-500/20 hover:text-red-300 disabled:opacity-30"
                            >
                              <Unlink className="h-3.5 w-3.5" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={Boolean(oauthLoadingProvider)}
                              onClick={() => void linkProvider(p.id)}
                              className="ml-1 rounded-lg border border-white/15 bg-white/[0.07] px-2 py-1 text-[10px] font-semibold text-white hover:bg-white/[0.15] disabled:opacity-45"
                            >
                              {isBusy ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                'Привязать'
                              )}
                            </button>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'friends' as const, label: 'Друзья', count: friends.length },
          { id: 'chat' as const, label: 'Чат', count: unreadDmTotal },
          { id: 'search' as const, label: 'Поиск по @юзу', count: 0 },
          { id: 'requests' as const, label: 'Заявки', count: incomingRequests.length },
          { id: 'inbox' as const, label: 'От друзей', count: unreadInboxCount }
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`flex items-center gap-2 rounded-full border px-4 py-2 text-xs font-semibold transition-colors ${
              tab === t.id
                ? 'border-white/25 bg-white/[0.12] text-white'
                : 'border-white/[0.07] bg-white/[0.03] text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-200'
            }`}
          >
            <span>{t.label}</span>
            {t.count > 0 && (
              <span className="rounded-full bg-violet-500/30 px-1.5 py-0.5 font-mono text-[10px] text-violet-100">
                {t.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* FRIENDS LIST */}
      {tab === 'friends' && (
        <div className="space-y-2.5">
          {sortedFriends.length === 0 ? (
            <div className="glass-card flex flex-col items-center justify-center rounded-3xl px-8 py-12 text-center">
              <Users className="mb-3 h-10 w-10 text-zinc-500" />
              <div className="text-sm font-semibold text-white">Пока нет друзей</div>
              <p className="mt-1 text-xs text-zinc-400">
                Поделитесь своим <code className="text-violet-300">@{profile.username}</code> или найдите друзей во вкладке поиска.
              </p>
              <button
                type="button"
                onClick={() => setTab('search')}
                className="mt-4 rounded-full bg-white px-4 py-2 text-xs font-semibold text-black hover:brightness-95"
              >
                Найти друзей
              </button>
            </div>
          ) : (
            sortedFriends.map((entry) => {
              const p = entry.profile
              const online = isUserOnline(p.last_seen_at)
              const isConfirming = confirmRemoveId === entry.friendship.id
              return (
                <div
                  key={entry.friendship.id}
                  onClick={() => setSelectedFriend(entry)}
                  className="glass-card group flex cursor-pointer flex-wrap items-center justify-between gap-4 rounded-2xl p-4 transition-all hover:border-white/20 hover:bg-white/[0.06]"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3.5">
                    <Avatar
                      url={p.avatar_url}
                      name={p.display_name}
                      accent={p.accent_color}
                      online={online}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-bold text-white">
                          {p.display_name}
                        </span>
                        <span className="font-mono text-[11px] text-zinc-400">@{p.username}</span>
                        {friendStreaks[p.id]?.current > 0 && (
                          <SoundlexStreakBadge
                            days={friendStreaks[p.id].current}
                            bestDays={friendStreaks[p.id].best}
                            labelPrefix="Серия с другом"
                            compact
                          />
                        )}
                        {online && p.active_room_url && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-violet-500/20 px-2 py-0.5 text-[10px] font-semibold text-violet-200">
                            <Radio className="h-2.5 w-2.5 animate-pulse text-emerald-400" />В комнате
                          </span>
                        )}
                      </div>
                      {p.current_track_title && online ? (
                        <div className="mt-1 flex items-center gap-2 text-xs text-emerald-300">
                          {p.current_track_cover ? (
                            <img
                              src={p.current_track_cover}
                              alt=""
                              className="h-5 w-5 shrink-0 rounded object-cover"
                            />
                          ) : (
                            <Disc3
                              className={`h-3.5 w-3.5 shrink-0 ${p.is_playing ? 'animate-spin' : ''}`}
                            />
                          )}
                          {p.is_playing && (
                            <span className="flex h-3 shrink-0 items-end gap-[2px]" aria-hidden="true">
                              <span className="h-1.5 w-[2.5px] animate-pulse rounded-full bg-emerald-400" />
                              <span className="h-3 w-[2.5px] animate-pulse rounded-full bg-emerald-400 [animation-delay:150ms]" />
                              <span className="h-2 w-[2.5px] animate-pulse rounded-full bg-emerald-400 [animation-delay:300ms]" />
                            </span>
                          )}
                          <span className="truncate">
                            {p.is_playing ? 'Слушает:' : 'На паузе:'} {p.current_track_artist} —{' '}
                            <b className="font-semibold text-emerald-200">
                              {p.current_track_title}
                            </b>
                          </span>
                          {p.current_effect && (
                            <span className="shrink-0 rounded-md border border-violet-400/25 bg-violet-500/20 px-1.5 py-0.5 text-[9.5px] font-medium text-violet-200">
                              {p.current_effect}
                            </span>
                          )}
                        </div>
                      ) : (
                        <div className="mt-0.5 text-xs text-zinc-500">
                          {online
                            ? p.status_text || 'В сети'
                            : formatLastSeenRu(p.last_seen_at)}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                    {p.active_room_url && online && (
                      <button
                        type="button"
                        onClick={() => {
                          void joinRoom(p.active_room_url!).then((ok) => {
                            if (ok) setActiveView('room')
                          })
                        }}
                        className="flex items-center gap-1.5 rounded-xl bg-violet-500 px-3.5 py-2 text-xs font-semibold text-white shadow-[0_0_20px_rgba(139,92,246,0.35)] transition-colors hover:bg-violet-400"
                      >
                        <Radio className="h-3.5 w-3.5" />
                        <span>Слушать вместе</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openChatWith(p.id)}
                      title="Написать в чат"
                      className="relative flex items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.06] px-3 py-2 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/[0.14] hover:text-white"
                    >
                      <MessageCircle className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">Чат</span>
                      {(unreadDmByFriend[p.id] ?? 0) > 0 && (
                        <span className="rounded-full bg-violet-500 px-1.5 py-0.2 font-mono text-[9.5px] font-bold text-white">
                          {unreadDmByFriend[p.id]}
                        </span>
                      )}
                    </button>
                    {isConfirming ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmRemoveId(null)
                            void removeFriendship(entry.friendship.id)
                          }}
                          className="rounded-lg bg-red-500/85 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-red-500"
                        >
                          Удалить
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmRemoveId(null)}
                          className="rounded-lg border border-white/10 bg-white/[0.06] p-1.5 text-zinc-300"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmRemoveId(entry.friendship.id)}
                        title="Удалить из друзей"
                        className="rounded-xl p-2 text-zinc-500 hover:bg-red-500/15 hover:text-red-400"
                      >
                        <UserMinus className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
              )
            })
          )}
        </div>
      )}

      {/* FRIENDS DM CHAT */}
      {tab === 'chat' && (
        <div className="glass-card grid h-[min(520px,calc(100vh-220px))] min-h-[340px] grid-cols-1 overflow-hidden rounded-3xl md:grid-cols-[260px_1fr]">
          {/* Left: Friend conversations */}
          <div className="flex min-h-0 flex-col border-b border-white/[0.08] bg-black/20 p-3 md:border-r md:border-b-0">
            <div className="mb-2 px-2 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
              Диалоги ({friends.length})
            </div>
            {friends.length === 0 ? (
              <div className="flex flex-1 items-center justify-center px-3 text-center text-xs text-zinc-500">
                Добавьте друзей, чтобы переписываться и делиться треками.
              </div>
            ) : (
              <div className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-1">
                {[...friends]
                  .sort((a, b) => {
                    const ta = Date.parse(lastMessageByFriend[a.profile.id]?.created_at || '0')
                    const tb = Date.parse(lastMessageByFriend[b.profile.id]?.created_at || '0')
                    if (ta !== tb) return tb - ta
                    return (
                      Number(isUserOnline(b.profile.last_seen_at)) -
                      Number(isUserOnline(a.profile.last_seen_at))
                    )
                  })
                  .map((f) => {
                    const p = f.profile
                    const online = isUserOnline(p.last_seen_at)
                    const lastMsg = lastMessageByFriend[p.id]
                    const unread = unreadDmByFriend[p.id] ?? 0
                    const isActive = activeChatFriendId === p.id
                    const preview = lastMsg
                      ? lastMsg.kind === 'room_invite'
                        ? '🎧 Приглашение в комнату'
                        : lastMsg.kind === 'track'
                          ? `🎵 ${lastMsg.body}`
                          : lastMsg.body
                      : online
                        ? 'В сети'
                        : formatLastSeenRu(p.last_seen_at)

                    return (
                      <button
                        key={f.friendship.id}
                        type="button"
                        onClick={() => void openFriendChat(p.id)}
                        className={`flex w-full items-center gap-2.5 rounded-2xl px-2.5 py-2.5 text-left transition-colors ${
                          isActive
                            ? 'bg-violet-500/22 ring-1 ring-violet-400/35'
                            : 'hover:bg-white/[0.06]'
                        }`}
                      >
                        <Avatar
                          url={p.avatar_url}
                          name={p.display_name}
                          accent={p.accent_color}
                          size="sm"
                          online={online}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1">
                            <span className="truncate text-xs font-bold text-white">
                              {p.display_name}
                            </span>
                            {unread > 0 && (
                              <span className="shrink-0 rounded-full bg-violet-500 px-1.5 py-0.5 font-mono text-[9.5px] font-bold text-white">
                                {unread}
                              </span>
                            )}
                          </div>
                          <div className="truncate text-[11px] text-zinc-400">{preview}</div>
                        </div>
                      </button>
                    )
                  })}
              </div>
            )}
          </div>

          {/* Right: Active conversation */}
          <div className="flex min-h-0 flex-col">
            {!activeChatFriend ? (
              <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
                <MessageCircle className="mb-3 h-10 w-10 text-zinc-500" />
                <div className="text-sm font-semibold text-white">Выберите друга слева</div>
                <p className="mt-1 max-w-xs text-xs text-zinc-400">
                  Общайтесь в реальном времени, кидайте треки прямо из плеера и зовите в комнаты Listen Together.
                </p>
              </div>
            ) : (
              <>
                {/* Chat header */}
                <div className="flex shrink-0 items-center justify-between gap-3 border-b border-white/[0.08] px-4 py-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar
                      url={activeChatFriend.profile.avatar_url}
                      name={activeChatFriend.profile.display_name}
                      accent={activeChatFriend.profile.accent_color}
                      size="sm"
                      online={isUserOnline(activeChatFriend.profile.last_seen_at)}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-bold text-white">
                          {activeChatFriend.profile.display_name}
                        </span>
                        {friendStreaks[activeChatFriend.profile.id]?.current > 0 && (
                          <SoundlexStreakBadge
                            days={friendStreaks[activeChatFriend.profile.id].current}
                            bestDays={friendStreaks[activeChatFriend.profile.id].best}
                            labelPrefix="Серия с другом"
                            compact
                          />
                        )}
                      </div>
                      <div className="truncate text-[11px] text-zinc-400">
                        {isUserOnline(activeChatFriend.profile.last_seen_at)
                          ? activeChatFriend.profile.current_track_title
                            ? `Слушает: ${activeChatFriend.profile.current_track_title}`
                            : 'В сети'
                          : formatLastSeenRu(activeChatFriend.profile.last_seen_at)}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (roomMode === 'idle') {
                        showToast('Создайте комнату во вкладке «Комната», чтобы позвать друга', 'info')
                        setActiveView('room')
                        return
                      }
                      void sendRoomInviteToFriend(activeChatFriend.profile.id)
                    }}
                    className="flex shrink-0 items-center gap-1.5 rounded-xl border border-violet-400/35 bg-violet-500/20 px-3 py-1.5 text-[11px] font-semibold text-violet-100 hover:bg-violet-500/30"
                  >
                    <Radio className="h-3.5 w-3.5" />
                    <span>Позвать в комнату</span>
                  </button>
                </div>

                {/* Messages timeline */}
                <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-4 py-3">
                  {chatLoading && activeChatMessages.length === 0 ? (
                    <div className="flex h-full items-center justify-center text-xs text-zinc-400">
                      <Loader2 className="mr-2 h-4 w-4 animate-spin text-violet-300" />
                      Загрузка переписки…
                    </div>
                  ) : activeChatMessages.length === 0 ? (
                    <div className="flex h-full items-center justify-center text-xs text-zinc-500">
                      Начните диалог — напишите привет или отправьте трек!
                    </div>
                  ) : (
                    activeChatMessages.map((m) => {
                      const mine = m.sender_id === userId
                      const timeStr = new Date(m.created_at).toLocaleTimeString('ru-RU', {
                        hour: '2-digit',
                        minute: '2-digit'
                      })

                      if (m.kind === 'room_invite') {
                        const rName = String(m.metadata?.room_name || 'Комната Soundlex')
                        const rCode = String(m.metadata?.room_code || '')
                        const rUrl = String(m.metadata?.room_url || '')
                        const rTrack = m.metadata?.track_title
                          ? String(m.metadata.track_title)
                          : null
                        return (
                          <div
                            key={m.id}
                            className={`flex ${mine ? 'justify-end' : 'justify-start'}`}
                          >
                            <div className="w-full max-w-[290px] rounded-2xl border border-violet-400/35 bg-gradient-to-br from-violet-500/20 to-black/40 p-3.5">
                              <div className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold tracking-wider text-violet-200 uppercase">
                                <Radio className="h-3 w-3 animate-pulse text-emerald-400" />
                                <span>Приглашение в комнату</span>
                              </div>
                              <div className="text-sm font-bold text-white">
                                {rName}{' '}
                                {rCode && (
                                  <span className="font-mono text-[10px] text-zinc-300">
                                    {rCode}
                                  </span>
                                )}
                              </div>
                              {rTrack && (
                                <div className="mt-0.5 truncate text-[11px] text-zinc-300">
                                  Играет: {rTrack}
                                </div>
                              )}
                              {!mine && rUrl && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    void joinRoom(rUrl).then((ok) => {
                                      if (ok) setActiveView('room')
                                    })
                                  }}
                                  className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-xl bg-violet-500 py-1.5 text-xs font-semibold text-white hover:bg-violet-400"
                                >
                                  <Radio className="h-3.5 w-3.5" />
                                  <span>Зайти в комнату</span>
                                </button>
                              )}
                              <div className="mt-1.5 flex items-center justify-end gap-1 text-[10px] text-zinc-400">
                                <span>{timeStr}</span>
                                {mine &&
                                  (m.is_read ? (
                                    <CheckCheck className="h-3 w-3 text-emerald-400" />
                                  ) : (
                                    <Check className="h-3 w-3" />
                                  ))}
                              </div>
                            </div>
                          </div>
                        )
                      }

                      if (m.kind === 'track') {
                        const title = String(m.metadata?.title || m.body)
                        const artist = String(m.metadata?.artist || 'Unknown Artist')
                        const cover =
                          typeof m.metadata?.cover_url === 'string'
                            ? m.metadata.cover_url
                            : null
                        const srcUrl =
                          typeof m.metadata?.source_url === 'string'
                            ? m.metadata.source_url
                            : ''
                        return (
                          <div
                            key={m.id}
                            className={`flex ${mine ? 'justify-end' : 'justify-start'}`}
                          >
                            <div className="w-full max-w-[290px] rounded-2xl border border-emerald-400/30 bg-emerald-500/12 p-3">
                              <div className="flex items-center gap-2.5">
                                <div className="h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-zinc-900">
                                  {cover ? (
                                    <img src={cover} alt="" className="h-full w-full object-cover" />
                                  ) : (
                                    <div className="flex h-full w-full items-center justify-center">
                                      <Music2 className="h-4 w-4 text-emerald-300" />
                                    </div>
                                  )}
                                </div>
                                <div className="min-w-0 flex-1">
                                  <div className="truncate text-xs font-bold text-white">
                                    {title}
                                  </div>
                                  <div className="truncate text-[11px] text-zinc-300">
                                    {artist}
                                  </div>
                                </div>
                              </div>
                              <div className="mt-2.5 flex gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    playDiscoverTrack(
                                      {
                                        key: m.id,
                                        title,
                                        artist,
                                        album: String(m.metadata?.album || ''),
                                        duration: Number(m.metadata?.duration || 0),
                                        cover_url: cover,
                                        source: 'yandex',
                                        download_url: srcUrl,
                                        stream_query: `${artist} - ${title}`
                                      },
                                      undefined,
                                      'Чат друзей'
                                    )
                                  }
                                  className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-emerald-500/25 py-1 text-[11px] font-semibold text-emerald-100 hover:bg-emerald-500/35"
                                >
                                  <Play className="h-3 w-3 fill-current" />
                                  <span>Слушать</span>
                                </button>
                                {srcUrl && srcUrl.startsWith('http') && (
                                  <button
                                    type="button"
                                    onClick={() => void importUrl(srcUrl)}
                                    title="Скачать в медиатеку"
                                    className="rounded-lg border border-white/12 bg-white/[0.06] px-2.5 py-1 text-zinc-200 hover:bg-white/[0.14]"
                                  >
                                    <Download className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                              <div className="mt-1 flex items-center justify-end gap-1 text-[10px] text-zinc-400">
                                <span>{timeStr}</span>
                                {mine &&
                                  (m.is_read ? (
                                    <CheckCheck className="h-3 w-3 text-emerald-400" />
                                  ) : (
                                    <Check className="h-3 w-3" />
                                  ))}
                              </div>
                            </div>
                          </div>
                        )
                      }

                      return (
                        <div
                          key={m.id}
                          className={`flex ${mine ? 'justify-end' : 'justify-start'}`}
                        >
                          <div
                            className={`max-w-[78%] rounded-2xl px-3.5 py-2 text-xs leading-relaxed ${
                              mine
                                ? 'bg-violet-600/80 text-white'
                                : 'bg-white/[0.08] text-zinc-100'
                            }`}
                          >
                            <div className="whitespace-pre-wrap break-words">{m.body}</div>
                            <div
                              className={`mt-1 flex items-center justify-end gap-1 text-[9.5px] ${
                                mine ? 'text-violet-100/75' : 'text-zinc-400'
                              }`}
                            >
                              <span>{timeStr}</span>
                              {mine &&
                                (m.is_read ? (
                                  <CheckCheck className="h-3 w-3 text-emerald-300" />
                                ) : (
                                  <Check className="h-3 w-3" />
                                ))}
                            </div>
                          </div>
                        </div>
                      )
                    })
                  )}
                  <div ref={chatBottomRef} />
                </div>

                {/* Quick emoji bar */}
                {emojiOpen && (
                  <div className="flex shrink-0 items-center gap-1 border-t border-white/[0.06] bg-black/25 px-3 py-1.5">
                    {DM_QUICK_EMOJIS.map((em) => (
                      <button
                        key={em}
                        type="button"
                        onClick={() => setChatDraft((d) => `${d}${em}`)}
                        className="rounded-lg px-2 py-1 text-base transition-transform hover:scale-125 hover:bg-white/10"
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                )}

                {/* Input bar */}
                <form
                  onSubmit={async (e) => {
                    e.preventDefault()
                    if (!chatDraft.trim() || !activeChatFriend) return
                    const text = chatDraft
                    setChatDraft('')
                    setEmojiOpen(false)
                    await sendDirectMessage(activeChatFriend.profile.id, text)
                  }}
                  className="flex shrink-0 items-center gap-2 border-t border-white/[0.08] p-3"
                >
                  <button
                    type="button"
                    onClick={() => setEmojiOpen((o) => !o)}
                    title="Эмодзи"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.05] text-sm hover:bg-white/[0.12]"
                  >
                    😊
                  </button>
                  {currentTrack && (
                    <button
                      type="button"
                      onClick={() =>
                        void sendTrackCardInChat(activeChatFriend.profile.id, currentTrack)
                      }
                      title={`Отправить текущий трек: ${currentTrack.title}`}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-400/30 bg-emerald-500/12 text-emerald-300 hover:bg-emerald-500/22"
                    >
                      <Music2 className="h-4 w-4" />
                    </button>
                  )}
                  <input
                    type="text"
                    value={chatDraft}
                    onChange={(e) => setChatDraft(e.target.value)}
                    placeholder={`Написать ${activeChatFriend.profile.display_name}…`}
                    maxLength={1000}
                    className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/35 px-3 py-2 text-xs text-white placeholder-zinc-500 outline-none focus:border-violet-400/55"
                  />
                  <button
                    type="submit"
                    disabled={!chatDraft.trim()}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-500 text-white transition-transform hover:brightness-110 active:scale-95 disabled:opacity-45"
                  >
                    <Send className="h-3.5 w-3.5" />
                  </button>
                </form>
              </>
            )}
          </div>
        </div>
      )}

      {/* SEARCH USERS */}
      {tab === 'search' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/[0.07] bg-white/[0.03] px-4 py-2.5 text-xs text-zinc-400">
            <span>
              Ваш юзернейм для друзей:{' '}
              <code className="font-mono font-semibold text-violet-200">@{profile.username}</code>
            </span>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(`@${profile.username}`)
                showToast(`Скопирован @${profile.username}`, 'success')
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-white/12 bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-white/[0.12]"
            >
              <Copy className="h-3 w-3" />
              <span>Копировать</span>
            </button>
          </div>

          <div className="glass-card flex items-center gap-2.5 rounded-2xl px-4 py-3">
            <Search className="h-4 w-4 text-zinc-400" />
            <input
              type="text"
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Введите @username или имя друга (минимум 2 символа)…"
              className="w-full bg-transparent text-xs text-white placeholder-zinc-500 outline-none"
            />
            {searching && <Loader2 className="h-4 w-4 animate-spin text-zinc-400" />}
          </div>

          <div className="space-y-2">
            {searchResults.length === 0 && searchQuery.trim().length >= 2 && !searching ? (
              <div className="py-8 text-center text-xs text-zinc-500">
                Пользователи не найдены
              </div>
            ) : (
              searchResults.map((u) => {
                const rel = getRelation(u.id)
                const online = isUserOnline(u.last_seen_at)
                return (
                  <div
                    key={u.id}
                    className="glass-card flex items-center justify-between gap-3 rounded-2xl p-3.5 transition-colors hover:border-white/20"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <Avatar
                        url={u.avatar_url}
                        name={u.display_name}
                        accent={u.accent_color}
                        size="sm"
                        online={online}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-semibold text-white">
                            {u.display_name}
                          </span>
                          <span className="font-mono text-[11px] text-zinc-400">@{u.username}</span>
                        </div>
                        {(u.status_text || u.bio) && (
                          <div className="truncate text-[11px] text-zinc-500">
                            {u.status_text || u.bio}
                          </div>
                        )}
                      </div>
                    </div>

                    {rel === 'friend' ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/15 px-3 py-1 text-[11px] font-medium text-emerald-300">
                        <UserCheck className="h-3.5 w-3.5" /> В друзьях
                      </span>
                    ) : rel === 'outgoing' ? (
                      <span className="shrink-0 rounded-full bg-white/[0.06] px-3 py-1 text-[11px] text-zinc-400">
                        Заявка отправлена
                      </span>
                    ) : rel === 'incoming' ? (
                      <button
                        type="button"
                        onClick={() => {
                          const req = incomingRequests.find((r) => r.profile.id === u.id)
                          if (req) void acceptFriendRequest(req.friendship.id)
                        }}
                        className="shrink-0 rounded-xl bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-black"
                      >
                        Принять
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void sendFriendRequest(u.id)}
                        className="flex shrink-0 items-center gap-1.5 rounded-xl border border-violet-400/35 bg-violet-500/20 px-3 py-1.5 text-xs font-semibold text-violet-100 hover:bg-violet-500/30"
                      >
                        <UserPlus className="h-3.5 w-3.5" />
                        <span>Добавить</span>
                      </button>
                    )}
                  </div>
                )
              })
            )}
          </div>
        </div>
      )}

      {/* REQUESTS */}
      {tab === 'requests' && (
        <div className="space-y-4">
          <div>
            <div className="mb-2 text-[11px] font-semibold tracking-wider text-zinc-500 uppercase">
              Входящие ({incomingRequests.length})
            </div>
            {incomingRequests.length === 0 ? (
              <div className="glass-card rounded-2xl p-5 text-center text-xs text-zinc-500">
                Нет входящих заявок
              </div>
            ) : (
              <div className="space-y-2">
                {incomingRequests.map((r) => (
                  <div
                    key={r.friendship.id}
                    className="glass-card flex items-center justify-between gap-3 rounded-2xl p-3.5"
                  >
                    <div className="flex items-center gap-3">
                      <Avatar url={r.profile.avatar_url} name={r.profile.display_name} accent={r.profile.accent_color} size="sm" />
                      <div>
                        <div className="text-sm font-semibold text-white">{r.profile.display_name}</div>
                        <div className="font-mono text-[11px] text-zinc-400">@{r.profile.username}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void acceptFriendRequest(r.friendship.id)}
                        className="rounded-xl bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-black hover:brightness-110"
                      >
                        Принять
                      </button>
                      <button
                        type="button"
                        onClick={() => void removeFriendship(r.friendship.id)}
                        className="rounded-xl border border-white/10 bg-white/[0.06] p-1.5 text-zinc-400 hover:bg-red-500/20 hover:text-red-300"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div>
            <div className="mb-2 text-[11px] font-semibold tracking-wider text-zinc-500 uppercase">
              Исходящие ({outgoingRequests.length})
            </div>
            {outgoingRequests.length === 0 ? (
              <div className="glass-card rounded-2xl p-5 text-center text-xs text-zinc-500">
                Нет исходящих заявок
              </div>
            ) : (
              <div className="space-y-2">
                {outgoingRequests.map((r) => (
                  <div
                    key={r.friendship.id}
                    className="glass-card flex items-center justify-between gap-3 rounded-2xl p-3.5"
                  >
                    <div className="flex items-center gap-3">
                      <Avatar url={r.profile.avatar_url} name={r.profile.display_name} accent={r.profile.accent_color} size="sm" />
                      <div>
                        <div className="text-sm font-semibold text-white">{r.profile.display_name}</div>
                        <div className="font-mono text-[11px] text-zinc-400">@{r.profile.username}</div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void removeFriendship(r.friendship.id)}
                      className="rounded-xl border border-white/10 bg-white/[0.05] px-3 py-1.5 text-xs text-zinc-300 hover:bg-white/[0.1]"
                    >
                      Отменить
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SHARED INBOX */}
      {tab === 'inbox' && (
        <div className="space-y-2.5">
          {inbox.length === 0 ? (
            <div className="glass-card flex flex-col items-center justify-center rounded-3xl px-8 py-12 text-center">
              <Inbox className="mb-3 h-10 w-10 text-zinc-500" />
              <div className="text-sm font-semibold text-white">Входящие пусты</div>
              <p className="mt-1 text-xs text-zinc-400">
                Здесь появятся треки, которые друзья отправят вам прямо из Soundlex.
              </p>
            </div>
          ) : (
            inbox.map((item) => (
              <div
                key={item.id}
                onClick={() => {
                  if (!item.is_read) void markInboxRead(item.id)
                }}
                className={`glass-card flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4 ${
                  !item.is_read ? 'border-violet-400/40 bg-violet-500/10' : ''
                }`}
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-zinc-900">
                    {item.track_cover ? (
                      <img src={item.track_cover} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center">
                        <Disc3 className="h-5 w-5 text-zinc-500" />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-bold text-white">{item.track_title}</div>
                    <div className="truncate text-xs text-zinc-400">
                      {item.track_artist} • от{' '}
                      <span className="text-violet-300">
                        @{item.sender?.username ?? 'friend'}
                      </span>
                    </div>
                    {item.note && (
                      <div className="mt-0.5 text-[11px] text-zinc-300">«{item.note}»</div>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={savingInboxId === item.id}
                    onClick={async (e) => {
                      e.stopPropagation()
                      setSavingInboxId(item.id)
                      try {
                        if (/\/share\/[A-Za-z0-9_-]{4,24}/i.test(item.share_url)) {
                          await saveSharedTrackUrl(item.share_url)
                        } else {
                          await importUrl(item.share_url)
                        }
                        if (!item.is_read) await markInboxRead(item.id)
                      } finally {
                        setSavingInboxId(null)
                      }
                    }}
                    className="flex items-center gap-1.5 rounded-xl border border-emerald-400/35 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
                  >
                    {savingInboxId === item.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    <span>Сохранить</span>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      void deleteInboxItem(item.id)
                    }}
                    className="rounded-xl p-2 text-zinc-500 hover:bg-red-500/15 hover:text-red-400"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Friend Profile Modal */}
      <AnimatePresence>
        {selectedFriend && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setSelectedFriend(null)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 8 }}
              onClick={(e) => e.stopPropagation()}
              className="glass-panel w-full max-w-md overflow-hidden rounded-3xl border border-white/15 shadow-2xl"
            >
              {(() => {
                const fp = selectedFriend.profile
                const online = isUserOnline(fp.last_seen_at)
                const accent = fp.accent_color || '#7c5cff'
                return (
                  <>
                    <div
                      className="relative h-24"
                      style={{
                        background: `radial-gradient(ellipse 80% 140% at 20% 0%, ${accent}70, transparent 65%), #0c0e16`
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedFriend(null)}
                        className="absolute top-3 right-3 rounded-full bg-black/40 p-1.5 text-zinc-200 hover:bg-black/60"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="px-6 pb-6">
                      <div className="-mt-10 flex items-end justify-between gap-3">
                        <div
                          className="rounded-full p-1"
                          style={{
                            background: `linear-gradient(135deg, ${accent}, rgba(255,255,255,0.2))`
                          }}
                        >
                          <div className="rounded-full bg-[#0e1018] p-0.5">
                            <Avatar
                              url={fp.avatar_url}
                              name={fp.display_name}
                              accent={accent}
                              size="lg"
                              online={online}
                            />
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard.writeText(`@${fp.username}`)
                            showToast(`Скопирован @${fp.username}`, 'success')
                          }}
                          className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/[0.06] px-3 py-1 font-mono text-[11px] text-zinc-200 hover:bg-white/[0.12]"
                        >
                          <span>@{fp.username}</span>
                          <Copy className="h-3 w-3 text-zinc-400" />
                        </button>
                      </div>

                      <h2 className="mt-3 text-xl font-bold text-white">{fp.display_name}</h2>
                      <div className="mt-0.5 text-xs text-zinc-400">
                        {online ? fp.status_text || 'В сети' : formatLastSeenRu(fp.last_seen_at)}
                      </div>
                      {fp.bio && (
                        <p className="mt-2.5 rounded-xl bg-white/[0.04] px-3 py-2 text-xs text-zinc-300">
                          {fp.bio}
                        </p>
                      )}

                      {fp.current_track_title && online && (
                        <div className="mt-3 flex items-center gap-3 rounded-2xl border border-emerald-400/20 bg-emerald-500/[0.08] p-3">
                          {fp.current_track_cover ? (
                            <img
                              src={fp.current_track_cover}
                              alt=""
                              className="h-10 w-10 shrink-0 rounded-lg object-cover"
                            />
                          ) : (
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-black/30">
                              <Disc3 className="h-5 w-5 text-emerald-300" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="text-[10px] font-semibold tracking-wider text-emerald-300 uppercase">
                              {fp.is_playing ? 'Сейчас слушает' : 'На паузе'}
                            </div>
                            <div className="truncate text-xs font-bold text-white">
                              {fp.current_track_title}
                            </div>
                            <div className="truncate text-[11px] text-zinc-300">
                              {fp.current_track_artist}
                            </div>
                          </div>
                        </div>
                      )}

                      <div className="mt-4 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => openChatWith(fp.id)}
                          className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.08] px-3 py-2 text-xs font-semibold text-white hover:bg-white/[0.15]"
                        >
                          <MessageCircle className="h-3.5 w-3.5" />
                          <span>Написать</span>
                        </button>
                        {fp.active_room_url && online && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedFriend(null)
                              void joinRoom(fp.active_room_url!).then((ok) => {
                                if (ok) setActiveView('room')
                              })
                            }}
                            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-violet-500 px-3 py-2 text-xs font-semibold text-white hover:bg-violet-400"
                          >
                            <Radio className="h-3.5 w-3.5" />
                            <span>Слушать вместе</span>
                          </button>
                        )}
                        {currentTrack && currentTrack.id > 0 && currentTrack.file_path && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedFriend(null)
                              void openShareModal(currentTrack)
                            }}
                            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.08] px-3 py-2 text-xs font-semibold text-white hover:bg-white/[0.15]"
                          >
                            <Send className="h-3.5 w-3.5" />
                            <span>Отправить трек</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </>
                )
              })()}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
