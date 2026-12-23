import { useEffect, useState } from 'react'
import {
  Camera,
  Check,
  Copy,
  Disc3,
  Download,
  Inbox,
  Loader2,
  LogOut,
  Pencil,
  Radio,
  Search,
  Trash2,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  X
} from 'lucide-react'
import { isUserOnline, normalizeUsername } from '@renderer/services/supabase'
import { useAppStore } from '@renderer/store/useAppStore'
import { useImportStore } from '@renderer/store/useImportStore'
import { useRoomStore } from '@renderer/store/useRoomStore'
import { useSocialStore } from '@renderer/store/useSocialStore'

const PROFILE_ACCENTS = ['#7c5cff', '#1db954', '#38bdf8', '#f43f5e', '#f59e0b', '#ec4899']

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
  const friends = useSocialStore((s) => s.friends)
  const incomingRequests = useSocialStore((s) => s.incomingRequests)
  const outgoingRequests = useSocialStore((s) => s.outgoingRequests)
  const inbox = useSocialStore((s) => s.inbox)
  const searchResults = useSocialStore((s) => s.searchResults)
  const searching = useSocialStore((s) => s.searching)

  const clearAuthError = useSocialStore((s) => s.clearAuthError)
  const signIn = useSocialStore((s) => s.signIn)
  const signUp = useSocialStore((s) => s.signUp)
  const signOut = useSocialStore((s) => s.signOut)
  const updateProfile = useSocialStore((s) => s.updateProfile)
  const uploadAvatar = useSocialStore((s) => s.uploadAvatar)
  const searchUsers = useSocialStore((s) => s.searchUsers)
  const sendFriendRequest = useSocialStore((s) => s.sendFriendRequest)
  const acceptFriendRequest = useSocialStore((s) => s.acceptFriendRequest)
  const removeFriendship = useSocialStore((s) => s.removeFriendship)
  const markInboxRead = useSocialStore((s) => s.markInboxRead)
  const deleteInboxItem = useSocialStore((s) => s.deleteInboxItem)
  const refreshSocialData = useSocialStore((s) => s.refreshSocialData)

  const showToast = useAppStore((s) => s.showToast)
  const setActiveView = useAppStore((s) => s.setActiveView)
  const joinRoom = useRoomStore((s) => s.joinRoom)
  const saveSharedTrackUrl = useRoomStore((s) => s.saveSharedTrackUrl)
  const importUrl = useImportStore((s) => s.importUrl)

  const [authMode, setAuthMode] = useState<'login' | 'register'>('login')
  const [usernameInput, setUsernameInput] = useState('')
  const [displayNameInput, setDisplayNameInput] = useState('')
  const [passwordInput, setPasswordInput] = useState('')

  const [tab, setTab] = useState<'friends' | 'search' | 'requests' | 'inbox'>('friends')
  const [searchQuery, setSearchQuery] = useState('')
  const [editingProfile, setEditingProfile] = useState(false)
  const [editDisplay, setEditDisplay] = useState('')
  const [editBio, setEditBio] = useState('')
  const [editStatus, setEditStatus] = useState('')
  const [editAccent, setEditAccent] = useState('#7c5cff')
  const [savingInboxId, setSavingInboxId] = useState<string | null>(null)
  const [copiedUser, setCopiedUser] = useState(false)

  useEffect(() => {
    if (!userId) return
    void refreshSocialData()
  }, [userId, refreshSocialData])

  useEffect(() => {
    if (!editingProfile || !profile) return
    setEditDisplay(profile.display_name)
    setEditBio(profile.bio || '')
    setEditStatus(profile.status_text || '')
    setEditAccent(profile.accent_color || '#7c5cff')
  }, [editingProfile, profile])

  useEffect(() => {
    if (!userId || tab !== 'search') return
    const timer = setTimeout(() => {
      void searchUsers(searchQuery)
    }, 280)
    return () => clearTimeout(timer)
  }, [searchQuery, tab, userId, searchUsers])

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
              disabled={authLoading}
              className="ambient-transition mt-2 flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-bold text-black shadow-lg transition-transform hover:brightness-110 active:scale-[0.99] disabled:opacity-60"
              style={{
                backgroundColor: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
              }}
            >
              {authLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{authMode === 'login' ? 'Войти' : 'Создать аккаунт'}</span>
            </button>
          </form>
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

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 pb-6">
      {/* Profile Hero Card */}
      <div
        className="glass-card relative overflow-hidden rounded-3xl p-6"
        style={{
          backgroundImage: `radial-gradient(ellipse 65% 80% at 10% 0%, ${profile.accent_color || '#7c5cff'}33, transparent 65%)`
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-5">
          <div className="flex min-w-0 items-center gap-4">
            <button
              type="button"
              disabled={avatarUploading}
              onClick={() => void uploadAvatar()}
              title="Сменить аватар"
              className="group relative rounded-full"
            >
              <Avatar
                url={profile.avatar_url}
                name={profile.display_name || profile.username}
                accent={profile.accent_color}
                size="lg"
                online
              />
              <div className="absolute inset-0 flex items-center justify-center rounded-full bg-black/55 opacity-0 transition-opacity group-hover:opacity-100">
                {avatarUploading ? (
                  <Loader2 className="h-5 w-5 animate-spin text-white" />
                ) : (
                  <Camera className="h-5 w-5 text-white" />
                )}
              </div>
            </button>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-2xl font-bold text-white">{profile.display_name}</h1>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(`@${profile.username}`)
                    setCopiedUser(true)
                    showToast(`Скопирован @${profile.username}`, 'success')
                    setTimeout(() => setCopiedUser(false), 1500)
                  }}
                  className="inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/[0.06] px-2.5 py-0.5 font-mono text-[11px] text-zinc-200 hover:bg-white/[0.12]"
                >
                  <span>@{profile.username}</span>
                  {copiedUser ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3 text-zinc-400" />}
                </button>
              </div>
              {profile.status_text && (
                <div className="mt-1 text-xs font-medium text-violet-200">{profile.status_text}</div>
              )}
              <p className="mt-1 max-w-md text-xs text-zinc-400">
                {profile.bio || 'Расскажите о своём музыкальном вкусе...'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setEditingProfile((p) => !p)}
              className="flex items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.06] px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-white/[0.12]"
            >
              <Pencil className="h-3.5 w-3.5" />
              <span>Изменить</span>
            </button>
            <button
              type="button"
              onClick={() => void signOut()}
              className="flex items-center gap-1.5 rounded-xl border border-red-500/30 bg-red-500/12 px-3 py-2 text-xs font-medium text-red-200 hover:bg-red-500/20"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Выйти</span>
            </button>
          </div>
        </div>

        {/* Inline profile editor */}
        {editingProfile && (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void updateProfile({
                display_name: editDisplay.trim() || profile.username,
                bio: editBio.trim(),
                status_text: editStatus.trim(),
                accent_color: editAccent
              }).then((ok) => {
                if (ok) setEditingProfile(false)
              })
            }}
            className="mt-5 grid grid-cols-1 gap-3 rounded-2xl border border-white/10 bg-black/35 p-4 sm:grid-cols-2"
          >
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">Имя</label>
              <input
                type="text"
                value={editDisplay}
                onChange={(e) => setEditDisplay(e.target.value)}
                maxLength={32}
                className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-1.5 text-xs text-white outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">Статус</label>
              <input
                type="text"
                value={editStatus}
                onChange={(e) => setEditStatus(e.target.value)}
                placeholder="В наушниках..."
                maxLength={48}
                className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-1.5 text-xs text-white outline-none"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] text-zinc-400">О себе</label>
              <input
                type="text"
                value={editBio}
                onChange={(e) => setEditBio(e.target.value)}
                maxLength={140}
                className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-1.5 text-xs text-white outline-none"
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
                className="rounded-lg bg-white px-4 py-1.5 text-xs font-semibold text-black"
              >
                Сохранить
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'friends' as const, label: 'Друзья', count: friends.length },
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
          {friends.length === 0 ? (
            <div className="glass-card flex flex-col items-center justify-center rounded-3xl px-8 py-12 text-center">
              <Users className="mb-3 h-10 w-10 text-zinc-500" />
              <div className="text-sm font-semibold text-white">Пока нет друзей</div>
              <p className="mt-1 text-xs text-zinc-400">
                Откройте вкладку «Поиск по @юзу», чтобы найти друзей и добавить их.
              </p>
              <button
                type="button"
                onClick={() => setTab('search')}
                className="mt-4 rounded-full bg-white px-4 py-2 text-xs font-semibold text-black"
              >
                Найти друзей
              </button>
            </div>
          ) : (
            friends.map((entry) => {
              const p = entry.profile
              const online = isUserOnline(p.last_seen_at)
              return (
                <div
                  key={entry.friendship.id}
                  className="glass-card flex flex-wrap items-center justify-between gap-4 rounded-2xl p-4"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3.5">
                    <Avatar
                      url={p.avatar_url}
                      name={p.display_name}
                      accent={p.accent_color}
                      online={online}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-bold text-white">
                          {p.display_name}
                        </span>
                        <span className="font-mono text-[11px] text-zinc-400">@{p.username}</span>
                      </div>
                      {p.current_track_title && online ? (
                        <div className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-emerald-300">
                          <Disc3 className={`h-3.5 w-3.5 shrink-0 ${p.is_playing ? 'animate-spin' : ''}`} />
                          <span className="truncate">
                            {p.is_playing ? 'Слушает:' : 'На паузе:'} {p.current_track_artist} — {p.current_track_title}
                          </span>
                          {p.current_effect && (
                            <span className="shrink-0 rounded bg-violet-500/25 px-1.5 py-0.5 text-[9.5px] text-violet-200">
                              {p.current_effect}
                            </span>
                          )}
                        </div>
                      ) : (
                        <div className="mt-0.5 text-xs text-zinc-500">
                          {online ? p.status_text || 'В сети' : 'Не в сети'}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {p.active_room_url && online && (
                      <button
                        type="button"
                        onClick={() => {
                          void joinRoom(p.active_room_url!).then((ok) => {
                            if (ok) setActiveView('room')
                          })
                        }}
                        className="flex items-center gap-1.5 rounded-xl border border-violet-400/40 bg-violet-500/20 px-3 py-1.5 text-xs font-semibold text-violet-100 hover:bg-violet-500/30"
                      >
                        <Radio className="h-3.5 w-3.5" />
                        <span>Зайти в комнату</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void removeFriendship(entry.friendship.id)}
                      title="Удалить из друзей"
                      className="rounded-xl p-2 text-zinc-500 hover:bg-red-500/15 hover:text-red-400"
                    >
                      <UserMinus className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              )
            })
          )}
        </div>
      )}

      {/* SEARCH USERS */}
      {tab === 'search' && (
        <div className="space-y-3">
          <div className="glass-card flex items-center gap-2.5 rounded-2xl px-4 py-3">
            <Search className="h-4 w-4 text-zinc-400" />
            <input
              type="text"
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Введите @username или имя друга (минимум 2 символа)..."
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
                return (
                  <div
                    key={u.id}
                    className="glass-card flex items-center justify-between gap-3 rounded-2xl p-3.5"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <Avatar url={u.avatar_url} name={u.display_name} accent={u.accent_color} size="sm" />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-white">{u.display_name}</div>
                        <div className="font-mono text-[11px] text-zinc-400">@{u.username}</div>
                      </div>
                    </div>

                    {rel === 'friend' ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-3 py-1 text-[11px] font-medium text-emerald-300">
                        <UserCheck className="h-3.5 w-3.5" /> В друзьях
                      </span>
                    ) : rel === 'outgoing' ? (
                      <span className="rounded-full bg-white/[0.06] px-3 py-1 text-[11px] text-zinc-400">
                        Заявка отправлена
                      </span>
                    ) : rel === 'incoming' ? (
                      <button
                        type="button"
                        onClick={() => {
                          const req = incomingRequests.find((r) => r.profile.id === u.id)
                          if (req) void acceptFriendRequest(req.friendship.id)
                        }}
                        className="rounded-xl bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-black"
                      >
                        Принять
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void sendFriendRequest(u.id)}
                        className="flex items-center gap-1.5 rounded-xl border border-violet-400/35 bg-violet-500/20 px-3 py-1.5 text-xs font-semibold text-violet-100 hover:bg-violet-500/30"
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
    </div>
  )
}
