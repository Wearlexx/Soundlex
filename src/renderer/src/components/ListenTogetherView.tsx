import { useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Check,
  Copy,
  Disc3,
  Download,
  ExternalLink,
  Globe,
  Headphones,
  ListMusic,
  Loader2,
  LogOut,
  MessageCircle,
  Pause,
  Play,
  Plus,
  Radio,
  Search,
  Send,
  Share2,
  Trash2,
  UserPlus,
  Users,
  Wifi,
  X
} from 'lucide-react'
import { isUserOnline } from '@renderer/services/supabase'
import { useAppStore } from '@renderer/store/useAppStore'
import { usePlayerStore } from '@renderer/store/usePlayerStore'
import { useRoomStore } from '@renderer/store/useRoomStore'
import { useSocialStore } from '@renderer/store/useSocialStore'
import { formatDuration, toMediaUrl } from '@renderer/utils/format'

const QUICK_REACTIONS = ['🔥', '💜', '🎧', '✨', '👏', '💀']

export function ListenTogetherView(): React.JSX.Element {
  const mode = useRoomStore((s) => s.mode)
  const nickname = useRoomStore((s) => s.nickname)
  const setNickname = useRoomStore((s) => s.setNickname)
  const roomState = useRoomStore((s) => s.roomState)
  const roomBaseUrl = useRoomStore((s) => s.roomBaseUrl)
  const inviteUrl = useRoomStore((s) => s.inviteUrl)
  const lanInviteUrl = useRoomStore((s) => s.lanInviteUrl)
  const tunnelStatus = useRoomStore((s) => s.tunnelStatus)
  const wsConnected = useRoomStore((s) => s.wsConnected)
  const latencyMs = useRoomStore((s) => s.latencyMs)
  const isBusy = useRoomStore((s) => s.isBusy)
  const floatingReactions = useRoomStore((s) => s.floatingReactions)
  const savingItemIds = useRoomStore((s) => s.savingItemIds)

  const refreshTunnelStatus = useRoomStore((s) => s.refreshTunnelStatus)
  const createRoom = useRoomStore((s) => s.createRoom)
  const joinRoom = useRoomStore((s) => s.joinRoom)
  const leaveRoom = useRoomStore((s) => s.leaveRoom)
  const addLocalTrackToRoom = useRoomStore((s) => s.addLocalTrackToRoom)
  const addPlaylistToRoom = useRoomStore((s) => s.addPlaylistToRoom)
  const playRoomItem = useRoomStore((s) => s.playRoomItem)
  const removeRoomItem = useRoomStore((s) => s.removeRoomItem)
  const updateRoomSettings = useRoomStore((s) => s.updateRoomSettings)
  const sendGuestControl = useRoomStore((s) => s.sendGuestControl)
  const sendChat = useRoomStore((s) => s.sendChat)
  const sendReaction = useRoomStore((s) => s.sendReaction)
  const saveRemoteTrack = useRoomStore((s) => s.saveRemoteTrack)
  const saveSharedTrackUrl = useRoomStore((s) => s.saveSharedTrackUrl)
  const openShareModal = useRoomStore((s) => s.openShareModal)

  const tracks = useAppStore((s) => s.tracks)
  const playlists = useAppStore((s) => s.playlists)
  const friends = useSocialStore((s) => s.friends)
  const socialProfile = useSocialStore((s) => s.profile)
  const sendRoomInviteToFriend = useSocialStore((s) => s.sendRoomInviteToFriend)
  const showToast = useAppStore((s) => s.showToast)
  const setActiveView = useAppStore((s) => s.setActiveView)
  const currentTrack = usePlayerStore((s) => s.currentTrack)
  const isPlaying = usePlayerStore((s) => s.isPlaying)
  const togglePlay = usePlayerStore((s) => s.togglePlay)

  const [roomName, setRoomName] = useState('Вечерний вайб')
  const [inviteModalOpen, setInviteModalOpen] = useState(false)
  const [invitedFriendIds, setInvitedFriendIds] = useState<Record<string, boolean>>({})
  const [starterPlaylistId, setStarterPlaylistId] = useState<string>('')
  const [enableTunnel, setEnableTunnel] = useState(true)
  const [allowGuestQueue, setAllowGuestQueue] = useState(true)
  const [allowGuestControl, setAllowGuestControl] = useState(false)
  const [joinInput, setJoinInput] = useState('')
  const [shareUrlInput, setShareUrlInput] = useState('')
  const [savingShare, setSavingShare] = useState(false)
  const [chatText, setChatText] = useState('')
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerTab, setPickerTab] = useState<'tracks' | 'playlists'>('tracks')
  const [pickerQuery, setPickerQuery] = useState('')
  const [addingPlaylistId, setAddingPlaylistId] = useState<number | null>(null)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  useEffect(() => {
    void refreshTunnelStatus()
  }, [refreshTunnelStatus])

  const filteredLibrary = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase()
    const base = tracks.filter((t) => Boolean(t.file_path))
    if (!q) return base.slice(0, 25)
    return base
      .filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          t.artist.toLowerCase().includes(q) ||
          t.album.toLowerCase().includes(q)
      )
      .slice(0, 25)
  }, [tracks, pickerQuery])

  const filteredPlaylists = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase()
    if (!q) return playlists
    return playlists.filter((pl) => pl.name.toLowerCase().includes(q))
  }, [playlists, pickerQuery])

  const friendsInRooms = useMemo(
    () =>
      friends.filter(
        (f) => isUserOnline(f.profile.last_seen_at) && Boolean(f.profile.active_room_url)
      ),
    [friends]
  )

  const copyText = (text: string, key: string, toastMsg: string): void => {
    void navigator.clipboard.writeText(text)
    setCopiedKey(key)
    showToast(toastMsg, 'success')
    setTimeout(() => setCopiedKey(null), 1600)
  }

  const resolveCover = (raw: string | null | undefined): string | null => {
    if (!raw) return null
    if (raw.startsWith('http://') || raw.startsWith('https://')) return raw
    if (roomBaseUrl) return `${roomBaseUrl.replace(/\/+$/, '')}${raw.startsWith('/') ? '' : '/'}${raw}`
    return toMediaUrl(raw)
  }

  // ---------------- LOBBY VIEW ----------------
  if (mode === 'idle' || !roomState) {
    const tunnelHint =
      tunnelStatus?.status === 'downloading'
        ? `Загрузка cloudflared: ${Math.round(tunnelStatus.download_progress)}%`
        : tunnelStatus?.status === 'starting'
          ? 'Поднятие публичной ссылки Cloudflare...'
          : null

    return (
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 pb-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="mb-1 inline-flex items-center gap-1.5 rounded-full border border-violet-400/30 bg-violet-500/15 px-2.5 py-0.5 text-[10px] font-medium tracking-wide text-violet-200 uppercase">
              <Users className="h-3 w-3" />
              Listen Together
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-white">
              Совместное прослушивание
            </h1>
            <p className="mt-1 text-xs text-zinc-400">
              Слушайте один трек синхронно с друзьями (работает и в Soundlex, и прямо в браузере), делитесь треками по ссылке.
            </p>
          </div>

          <div className="flex items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.04] px-3 py-2">
            <span className="text-[11px] text-zinc-400">Ваш ник:</span>
            <input
              type="text"
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              maxLength={28}
              className="w-36 bg-transparent text-xs font-semibold text-white outline-none"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {/* Create Room */}
          <div className="glass-card flex flex-col justify-between gap-4 rounded-3xl p-6">
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-violet-500/20 text-violet-300 ring-1 ring-violet-400/30">
                  <Headphones className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-white">Создать комнату</h2>
                  <p className="text-[11px] text-zinc-400">Вы станете диджеем и ведущим</p>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-zinc-300">
                  Название комнаты
                </label>
                <input
                  type="text"
                  value={roomName}
                  onChange={(e) => setRoomName(e.target.value)}
                  maxLength={64}
                  placeholder="Вечерний вайб"
                  className="w-full rounded-xl border border-white/10 bg-black/35 px-3 py-2 text-xs text-white placeholder-zinc-500 outline-none focus:border-violet-400/50"
                />
              </div>

              {playlists.length > 0 && (
                <div>
                  <label className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-zinc-300">
                    <ListMusic className="h-3.5 w-3.5 text-violet-300" />
                    <span>Стартовый плейлист (необязательно)</span>
                  </label>
                  <select
                    value={starterPlaylistId}
                    onChange={(e) => setStarterPlaylistId(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-zinc-950/85 px-3 py-2 text-xs text-white outline-none focus:border-violet-400/50"
                  >
                    <option value="">Без плейлиста (текущий трек)</option>
                    {playlists.map((pl) => (
                      <option key={pl.id} value={String(pl.id)}>
                        {pl.name} ({pl.track_count ?? 0} треков)
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="space-y-2 text-xs">
                <label className="flex cursor-pointer items-center justify-between rounded-xl bg-white/[0.03] px-3 py-2">
                  <span className="flex items-center gap-2 text-zinc-200">
                    <Globe className="h-3.5 w-3.5 text-sky-400" />
                    Публичная ссылка (Cloudflare)
                  </span>
                  <input
                    type="checkbox"
                    checked={enableTunnel}
                    onChange={(e) => setEnableTunnel(e.target.checked)}
                    className="accent-violet-500"
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between rounded-xl bg-white/[0.03] px-3 py-2">
                  <span className="text-zinc-200">Друзья могут добавлять треки</span>
                  <input
                    type="checkbox"
                    checked={allowGuestQueue}
                    onChange={(e) => setAllowGuestQueue(e.target.checked)}
                    className="accent-violet-500"
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between rounded-xl bg-white/[0.03] px-3 py-2">
                  <span className="text-zinc-200">Общее управление паузой / треками</span>
                  <input
                    type="checkbox"
                    checked={allowGuestControl}
                    onChange={(e) => setAllowGuestControl(e.target.checked)}
                    className="accent-violet-500"
                  />
                </label>
              </div>
            </div>

            <div className="space-y-2">
              {tunnelHint && (
                <div className="flex items-center gap-2 rounded-xl bg-violet-500/15 px-3 py-2 text-[11px] text-violet-200">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>{tunnelHint}</span>
                </div>
              )}
              <button
                type="button"
                disabled={isBusy}
                onClick={() => {
                  const chosen = starterPlaylistId
                    ? playlists.find((p) => String(p.id) === starterPlaylistId)
                    : undefined
                  void createRoom({
                    name: roomName,
                    hostName: nickname,
                    allowGuestQueue,
                    allowGuestControl,
                    enablePublicTunnel: enableTunnel,
                    initialPlaylistId: chosen?.id ?? null,
                    initialPlaylistName: chosen?.name
                  })
                }}
                className="ambient-transition flex w-full items-center justify-center gap-2 rounded-2xl py-3 text-xs font-bold text-black shadow-lg transition-transform hover:brightness-110 active:scale-[0.99] disabled:opacity-60"
                style={{
                  backgroundColor: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
                }}
              >
                {isBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Users className="h-4 w-4" />}
                <span>{isBusy ? 'Создание комнаты...' : 'Создать комнату'}</span>
              </button>
            </div>
          </div>

          {/* Join Room & Save Shared Track */}
          <div className="flex flex-col gap-4">
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void joinRoom(joinInput, nickname)
              }}
              className="glass-card flex flex-col gap-3 rounded-3xl p-6"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/30">
                  <Wifi className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-white">Войти к другу</h2>
                  <p className="text-[11px] text-zinc-400">По ссылке из Discord или локальной сети</p>
                </div>
              </div>
              <input
                type="text"
                value={joinInput}
                onChange={(e) => setJoinInput(e.target.value)}
                placeholder="https://xxxx.trycloudflare.com/room/AB12CD"
                className="w-full rounded-xl border border-white/10 bg-black/35 px-3 py-2.5 text-xs text-white placeholder-zinc-500 outline-none focus:border-emerald-400/50"
              />
              <button
                type="submit"
                disabled={isBusy || !joinInput.trim()}
                className="flex w-full items-center justify-center gap-2 rounded-2xl border border-white/15 bg-white/[0.08] py-2.5 text-xs font-semibold text-white transition-colors hover:bg-white/[0.15] disabled:opacity-50"
              >
                {isBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-3.5 w-3.5 fill-current" />}
                <span>Подключиться</span>
              </button>
            </form>

            <form
              onSubmit={(e) => {
                e.preventDefault()
                if (!shareUrlInput.trim() || savingShare) return
                setSavingShare(true)
                void saveSharedTrackUrl(shareUrlInput).finally(() => {
                  setSavingShare(false)
                  setShareUrlInput('')
                })
              }}
              className="glass-card flex flex-col gap-3 rounded-3xl p-6"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/30">
                  <Share2 className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-white">Трек друга по ссылке</h2>
                  <p className="text-[11px] text-zinc-400">Вставьте /share/-ссылку, чтобы сохранить в базу</p>
                </div>
              </div>
              <input
                type="text"
                value={shareUrlInput}
                onChange={(e) => setShareUrlInput(e.target.value)}
                placeholder="https://xxxx.trycloudflare.com/share/Ab12Cd34"
                className="w-full rounded-xl border border-white/10 bg-black/35 px-3 py-2.5 text-xs text-white placeholder-zinc-500 outline-none focus:border-sky-400/50"
              />
              <button
                type="submit"
                disabled={savingShare || !shareUrlInput.trim()}
                className="flex w-full items-center justify-center gap-2 rounded-2xl border border-white/15 bg-white/[0.08] py-2.5 text-xs font-semibold text-white transition-colors hover:bg-white/[0.15] disabled:opacity-50"
              >
                {savingShare ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                <span>{savingShare ? 'Загрузка трека...' : 'Сохранить к себе'}</span>
              </button>
            </form>
          </div>
        </div>

        {/* Friends currently in active rooms */}
        {friendsInRooms.length > 0 && (
          <div className="glass-card rounded-3xl p-5">
            <div className="mb-3 flex items-center gap-2 text-xs font-bold tracking-wider text-violet-200 uppercase">
              <Radio className="h-3.5 w-3.5 animate-pulse text-emerald-400" />
              <span>Друзья сейчас в комнатах</span>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {friendsInRooms.map((f) => {
                const p = f.profile
                return (
                  <div
                    key={f.friendship.id}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-violet-400/20 bg-violet-500/[0.08] px-3.5 py-2.5"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="relative shrink-0">
                        <div
                          className="flex h-9 w-9 items-center justify-center overflow-hidden rounded-full border border-white/15 text-xs font-bold text-white"
                          style={{
                            background: p.avatar_url
                              ? '#18181b'
                              : `linear-gradient(135deg, ${p.accent_color || '#7c5cff'}, #0f172a)`
                          }}
                        >
                          {p.avatar_url ? (
                            <img src={p.avatar_url} alt="" className="h-full w-full object-cover" />
                          ) : (
                            p.display_name.charAt(0).toUpperCase()
                          )}
                        </div>
                        <span className="absolute right-0 bottom-0 h-2.5 w-2.5 rounded-full border-2 border-[#111320] bg-emerald-400" />
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-xs font-bold text-white">
                          {p.display_name} <span className="font-mono text-[10px] font-normal text-zinc-400">@{p.username}</span>
                        </div>
                        <div className="truncate text-[11px] text-violet-200/90">
                          {p.active_room_name || 'Комната Soundlex'}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void joinRoom(p.active_room_url!, nickname)}
                      className="shrink-0 rounded-xl bg-violet-500 px-3 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-violet-400 disabled:opacity-50"
                    >
                      Зайти
                    </button>
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </div>
    )
  }

  // ---------------- ACTIVE ROOM VIEW ----------------
  const activeItem =
    roomState.queue.find((q) => q.item_id === roomState.playback.current_item_id) ?? null
  const activeCover = resolveCover(activeItem?.cover_url ?? activeItem?.public_cover_url)
  const canControl = mode === 'host' || roomState.allow_guest_control
  const canAdd = mode === 'host' || roomState.allow_guest_queue

  return (
    <div className="relative flex min-h-0 flex-1 flex-col gap-4">
      {/* Floating Emoji Reactions */}
      <div className="pointer-events-none fixed right-8 bottom-28 z-40 flex flex-col items-end gap-1.5">
        <AnimatePresence>
          {floatingReactions.map((r) => (
            <motion.div
              key={r.id}
              initial={{ opacity: 0, y: 16, scale: 0.8 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -24, scale: 0.9 }}
              className="glass-panel flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium text-white shadow-xl"
            >
              <span className="text-base">{r.emoji}</span>
              <span className="text-zinc-300">{r.sender}</span>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

      {/* Room Header */}
      <div className="glass-card flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-2xl px-5 py-3.5">
        <div className="flex min-w-0 items-center gap-3">
          <span
            className={`h-2.5 w-2.5 shrink-0 rounded-full ${
              wsConnected ? 'animate-pulse bg-emerald-400 shadow-[0_0_12px_#34d399]' : 'bg-amber-400'
            }`}
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-lg font-bold text-white">{roomState.name}</h1>
              <span className="rounded-lg bg-white/[0.08] px-2 py-0.5 font-mono text-[11px] font-semibold text-zinc-200">
                {roomState.code}
              </span>
              {latencyMs !== null && (
                <span className="rounded-lg bg-white/[0.05] px-2 py-0.5 font-mono text-[10px] text-zinc-400">
                  {latencyMs} мс
                </span>
              )}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-400">
              <span>{mode === 'host' ? 'Вы хост' : `Хост: ${roomState.host_name}`}</span>
              <span>•</span>
              <span>{roomState.participants.map((p) => p.name).join(', ')}</span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (!socialProfile) {
                showToast('Войдите в аккаунт во вкладке «Друзья», чтобы приглашать друзей', 'info')
                setActiveView('friends')
                return
              }
              setInvitedFriendIds({})
              setInviteModalOpen(true)
            }}
            className="flex items-center gap-1.5 rounded-xl border border-emerald-400/35 bg-emerald-500/18 px-3 py-1.5 text-xs font-semibold text-emerald-100 transition-colors hover:bg-emerald-500/28"
          >
            <UserPlus className="h-3.5 w-3.5" />
            <span>Позвать друга</span>
          </button>
          {inviteUrl && (
            <button
              type="button"
              onClick={() =>
                copyText(
                  `🎧 Залетай слушать музыку вместе в Soundlex!\nКомната: **${roomState.name}** (\`${roomState.code}\`)\n${inviteUrl}`,
                  'invite',
                  'Ссылка-приглашение для Discord скопирована'
                )
              }
              className="flex items-center gap-1.5 rounded-xl border border-violet-400/35 bg-violet-500/20 px-3 py-1.5 text-xs font-semibold text-violet-100 transition-colors hover:bg-violet-500/30"
            >
              {copiedKey === 'invite' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>Пригласить в Discord</span>
            </button>
          )}
          {lanInviteUrl && lanInviteUrl !== inviteUrl && (
            <button
              type="button"
              onClick={() => copyText(lanInviteUrl, 'lan', 'Локальная LAN-ссылка скопирована')}
              className="rounded-xl border border-white/10 bg-white/[0.05] px-3 py-1.5 text-[11px] font-medium text-zinc-300 hover:bg-white/[0.1]"
            >
              LAN
            </button>
          )}
          {inviteUrl && (
            <button
              type="button"
              onClick={() => void window.api.system.openExternal(inviteUrl)}
              title="Открыть веб-версию комнаты"
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/10 bg-white/[0.05] text-zinc-300 hover:bg-white/[0.1] hover:text-white"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => void leaveRoom()}
            className="flex items-center gap-1.5 rounded-xl border border-red-500/30 bg-red-500/15 px-3 py-1.5 text-xs font-medium text-red-200 transition-colors hover:bg-red-500/25"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>{mode === 'host' ? 'Закрыть' : 'Выйти'}</span>
          </button>
        </div>
      </div>

      {/* Now Playing Room Stage */}
      <div className="glass-card flex shrink-0 flex-wrap items-center justify-between gap-4 rounded-2xl p-4">
        <div className="flex min-w-0 flex-1 items-center gap-4">
          <div className="h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-white/15 bg-zinc-900 shadow-lg">
            {activeCover ? (
              <img src={activeCover} alt="" className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-violet-600/30 to-emerald-500/20">
                <Disc3 className={`h-7 w-7 text-zinc-300 ${roomState.playback.is_playing ? 'animate-spin' : ''}`} />
              </div>
            )}
          </div>
          <div className="min-w-0">
            <div className="text-[10px] font-semibold tracking-wider text-zinc-400 uppercase">
              {activeItem
                ? roomState.playback.is_playing
                  ? 'Синхронно играет'
                  : 'На паузе'
                : 'Ожидание трека'}
            </div>
            <div className="truncate text-lg font-bold text-white">
              {activeItem?.title ?? 'Добавьте трек в очередь'}
            </div>
            <div className="truncate text-xs text-zinc-400">
              {activeItem ? `${activeItem.artist} • добавил(а) ${activeItem.added_by}` : '—'}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canControl && activeItem && (
            <button
              type="button"
              onClick={() =>
                mode === 'host' ? togglePlay() : sendGuestControl('toggle_play')
              }
              className="flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-bold text-black shadow hover:scale-105"
            >
              {isPlaying && mode === 'host' ? (
                <Pause className="h-3.5 w-3.5 fill-current" />
              ) : roomState.playback.is_playing ? (
                <Pause className="h-3.5 w-3.5 fill-current" />
              ) : (
                <Play className="h-3.5 w-3.5 fill-current" />
              )}
              <span>{roomState.playback.is_playing ? 'Пауза' : 'Играть'}</span>
            </button>
          )}
          {activeItem && mode === 'guest' && (
            <button
              type="button"
              disabled={Boolean(savingItemIds[activeItem.item_id])}
              onClick={() => void saveRemoteTrack(activeItem)}
              className="flex items-center gap-1.5 rounded-full border border-emerald-400/35 bg-emerald-500/15 px-3.5 py-2 text-xs font-medium text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
            >
              {savingItemIds[activeItem.item_id] ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              <span>Сохранить себе</span>
            </button>
          )}
          {activeItem && mode === 'host' && activeItem.track_id && (
            <button
              type="button"
              onClick={() => {
                const found = tracks.find((t) => t.id === activeItem.track_id)
                if (found) void openShareModal(found)
              }}
              className="flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-white/[0.12]"
            >
              <Share2 className="h-3.5 w-3.5" />
              <span>Поделиться</span>
            </button>
          )}
          <div className="flex items-center gap-1 rounded-full border border-white/10 bg-black/25 p-1">
            {QUICK_REACTIONS.map((em) => (
              <button
                key={em}
                type="button"
                onClick={() => sendReaction(em)}
                className="rounded-full px-1.5 py-0.5 text-sm transition-transform hover:scale-125"
              >
                {em}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Host quick toggles */}
      {mode === 'host' && (
        <div className="flex shrink-0 flex-wrap items-center gap-3 px-1 text-[11px] text-zinc-400">
          <label className="flex cursor-pointer items-center gap-1.5">
            <input
              type="checkbox"
              checked={roomState.allow_guest_queue}
              onChange={(e) => void updateRoomSettings({ allow_guest_queue: e.target.checked })}
              className="accent-violet-500"
            />
            <span>Гости могут добавлять треки</span>
          </label>
          <label className="flex cursor-pointer items-center gap-1.5">
            <input
              type="checkbox"
              checked={roomState.allow_guest_control}
              onChange={(e) => void updateRoomSettings({ allow_guest_control: e.target.checked })}
              className="accent-violet-500"
            />
            <span>Общее управление паузой / переключением</span>
          </label>
        </div>
      )}

      {/* Main Split: Shared Queue + Chat */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-[1.35fr_1fr]">
        {/* Shared Queue */}
        <div className="glass-card flex min-h-0 flex-col overflow-hidden rounded-2xl p-4">
          <div className="mb-3 flex shrink-0 items-center justify-between gap-2">
            <span className="text-xs font-bold tracking-wider text-zinc-400 uppercase">
              Общая очередь ({roomState.queue.length})
            </span>
            {canAdd && (
              <div className="flex items-center gap-1.5">
                {currentTrack && currentTrack.id > 0 && currentTrack.file_path && (
                  <button
                    type="button"
                    onClick={() => void addLocalTrackToRoom(currentTrack)}
                    className="rounded-lg border border-white/10 bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-white/[0.12]"
                  >
                    + Текущий
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (pickerOpen && pickerTab === 'playlists') {
                      setPickerOpen(false)
                    } else {
                      setPickerTab('playlists')
                      setPickerQuery('')
                      setPickerOpen(true)
                    }
                  }}
                  className={`flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    pickerOpen && pickerTab === 'playlists'
                      ? 'border-emerald-400/50 bg-emerald-500/25 text-emerald-100'
                      : 'border-emerald-400/30 bg-emerald-500/12 text-emerald-200 hover:bg-emerald-500/22'
                  }`}
                >
                  <ListMusic className="h-3 w-3" />
                  <span>+ Плейлист</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (pickerOpen && pickerTab === 'tracks') {
                      setPickerOpen(false)
                    } else {
                      setPickerTab('tracks')
                      setPickerQuery('')
                      setPickerOpen(true)
                    }
                  }}
                  className={`flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    pickerOpen && pickerTab === 'tracks'
                      ? 'border-violet-400/55 bg-violet-500/30 text-white'
                      : 'border-violet-400/35 bg-violet-500/20 text-violet-100 hover:bg-violet-500/30'
                  }`}
                >
                  <Plus className="h-3 w-3" />
                  <span>Из медиатеки</span>
                </button>
              </div>
            )}
          </div>

          {pickerOpen && canAdd && (
            <div className="mb-3 shrink-0 rounded-xl border border-white/10 bg-black/35 p-2.5">
              <div className="mb-2 flex items-center gap-1 rounded-lg bg-white/[0.04] p-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setPickerTab('tracks')
                    setPickerQuery('')
                  }}
                  className={`flex-1 rounded-md py-1 text-[11px] font-semibold transition-colors ${
                    pickerTab === 'tracks' ? 'bg-white/[0.12] text-white' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Треки
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPickerTab('playlists')
                    setPickerQuery('')
                  }}
                  className={`flex-1 rounded-md py-1 text-[11px] font-semibold transition-colors ${
                    pickerTab === 'playlists' ? 'bg-white/[0.12] text-white' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Плейлисты ({playlists.length})
                </button>
              </div>

              <div className="mb-2 flex items-center gap-2 rounded-lg bg-white/[0.05] px-2.5 py-1.5">
                <Search className="h-3.5 w-3.5 text-zinc-500" />
                <input
                  type="text"
                  value={pickerQuery}
                  onChange={(e) => setPickerQuery(e.target.value)}
                  placeholder={
                    pickerTab === 'tracks'
                      ? 'Найти трек в медиатеке...'
                      : 'Найти плейлист...'
                  }
                  className="w-full bg-transparent text-xs text-white placeholder-zinc-500 outline-none"
                />
              </div>

              {pickerTab === 'tracks' ? (
                <div className="max-h-44 space-y-1 overflow-y-auto pr-1">
                  {filteredLibrary.length === 0 ? (
                    <div className="py-4 text-center text-[11px] text-zinc-500">
                      Треки не найдены
                    </div>
                  ) : (
                    filteredLibrary.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          void addLocalTrackToRoom(t)
                          setPickerOpen(false)
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-zinc-200 hover:bg-white/10"
                      >
                        <span className="truncate">
                          <b>{t.title}</b> <span className="text-zinc-400">— {t.artist}</span>
                        </span>
                        <Plus className="h-3.5 w-3.5 shrink-0 text-violet-300" />
                      </button>
                    ))
                  )}
                </div>
              ) : (
                <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                  {filteredPlaylists.length === 0 ? (
                    <div className="py-4 text-center text-[11px] text-zinc-500">
                      Плейлисты не найдены
                    </div>
                  ) : (
                    filteredPlaylists.map((pl) => {
                      const plCover = toMediaUrl(pl.cover_path)
                      const busyPl = addingPlaylistId === pl.id
                      return (
                        <div
                          key={pl.id}
                          className="flex items-center justify-between gap-2.5 rounded-lg border border-white/[0.06] bg-white/[0.03] px-2.5 py-2 hover:bg-white/[0.07]"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <div className="h-8 w-8 shrink-0 overflow-hidden rounded-md bg-zinc-800">
                              {plCover ? (
                                <img src={plCover} alt="" className="h-full w-full object-cover" />
                              ) : (
                                <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-violet-500/30 to-emerald-500/20">
                                  <ListMusic className="h-3.5 w-3.5 text-zinc-200" />
                                </div>
                              )}
                            </div>
                            <div className="min-w-0">
                              <div className="truncate text-xs font-semibold text-white">
                                {pl.name}
                              </div>
                              <div className="text-[10px] text-zinc-400">
                                {pl.track_count ?? 0} треков
                              </div>
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              disabled={busyPl}
                              onClick={async () => {
                                setAddingPlaylistId(pl.id)
                                try {
                                  await addPlaylistToRoom(pl.id, pl.name)
                                  setPickerOpen(false)
                                } finally {
                                  setAddingPlaylistId(null)
                                }
                              }}
                              className="inline-flex items-center gap-1 rounded-md border border-white/12 bg-white/[0.08] px-2 py-1 text-[10.5px] font-semibold text-zinc-100 hover:bg-white/[0.16] disabled:opacity-50"
                            >
                              {busyPl ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Plus className="h-3 w-3" />
                              )}
                              <span>Добавить</span>
                            </button>
                            {mode === 'host' && (
                              <button
                                type="button"
                                disabled={busyPl}
                                onClick={async () => {
                                  setAddingPlaylistId(pl.id)
                                  try {
                                    await addPlaylistToRoom(pl.id, pl.name, { playFirst: true })
                                    setPickerOpen(false)
                                  } finally {
                                    setAddingPlaylistId(null)
                                  }
                                }}
                                title="Добавить и сразу включить"
                                className="inline-flex items-center gap-1 rounded-md bg-violet-500 px-2 py-1 text-[10.5px] font-semibold text-white hover:bg-violet-400 disabled:opacity-50"
                              >
                                <Play className="h-2.5 w-2.5 fill-current" />
                                <span>Играть</span>
                              </button>
                            )}
                          </div>
                        </div>
                      )
                    })
                  )}
                </div>
              )}
            </div>
          )}

          <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1">
            {roomState.queue.length === 0 ? (
              <div className="flex h-full items-center justify-center text-xs text-zinc-500">
                Очередь пуста. Добавьте трек из медиатеки!
              </div>
            ) : (
              roomState.queue.map((item) => {
                const isCur = item.item_id === roomState.playback.current_item_id
                const cov = resolveCover(item.cover_url ?? item.public_cover_url)
                return (
                  <div
                    key={item.item_id}
                    className={`flex items-center gap-3 rounded-xl border px-3 py-2 transition-colors ${
                      isCur
                        ? 'border-violet-400/40 bg-violet-500/15'
                        : 'border-transparent bg-white/[0.03] hover:bg-white/[0.06]'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={!canControl}
                      onClick={() => void playRoomItem(item.item_id)}
                      className="h-9 w-9 shrink-0 overflow-hidden rounded-lg bg-zinc-800 disabled:cursor-default"
                    >
                      {cov ? (
                        <img src={cov} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center">
                          <Disc3 className="h-4 w-4 text-zinc-400" />
                        </div>
                      )}
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-semibold text-white">{item.title}</div>
                      <div className="truncate text-[10.5px] text-zinc-400">
                        {item.artist} • {formatDuration(item.duration)} • от {item.added_by}
                      </div>
                    </div>
                    {canControl && (
                      <button
                        type="button"
                        onClick={() => void playRoomItem(item.item_id)}
                        title="Включить"
                        className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                      </button>
                    )}
                    {(mode === 'guest' || !item.track_id) && (
                      <button
                        type="button"
                        disabled={Boolean(savingItemIds[item.item_id])}
                        onClick={() => void saveRemoteTrack(item)}
                        title="Сохранить в медиатеку"
                        className="rounded-lg p-1.5 text-emerald-300 hover:bg-emerald-500/15 disabled:opacity-50"
                      >
                        {savingItemIds[item.item_id] ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Download className="h-3.5 w-3.5" />
                        )}
                      </button>
                    )}
                    {mode === 'host' && (
                      <button
                        type="button"
                        onClick={() => void removeRoomItem(item.item_id)}
                        title="Убрать из очереди"
                        className="rounded-lg p-1.5 text-zinc-500 hover:bg-red-500/15 hover:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                )
              })
            )}
          </div>
        </div>

        {/* Room Chat */}
        <div className="glass-card flex min-h-0 flex-col overflow-hidden rounded-2xl p-4">
          <div className="mb-3 flex shrink-0 items-center gap-2 text-xs font-bold tracking-wider text-zinc-400 uppercase">
            <MessageCircle className="h-3.5 w-3.5" />
            <span>Чат комнаты</span>
          </div>
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
            {roomState.messages.map((m) => (
              <div
                key={m.id}
                className={`rounded-xl px-3 py-2 text-xs leading-relaxed ${
                  m.kind === 'system'
                    ? 'bg-violet-500/12 text-center text-[11px] text-violet-200'
                    : 'bg-white/[0.05] text-zinc-100'
                }`}
              >
                {m.kind === 'system' ? (
                  m.text
                ) : (
                  <>
                    <span className="mr-1.5 font-semibold text-violet-300">{m.sender}:</span>
                    <span>{m.text}</span>
                  </>
                )}
              </div>
            ))}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (!chatText.trim()) return
              sendChat(chatText)
              setChatText('')
            }}
            className="mt-3 flex shrink-0 gap-2"
          >
            <input
              type="text"
              value={chatText}
              onChange={(e) => setChatText(e.target.value)}
              maxLength={350}
              placeholder="Написать в чат..."
              className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/35 px-3 py-2 text-xs text-white placeholder-zinc-500 outline-none focus:border-violet-400/50"
            />
            <button
              type="submit"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-500 text-white transition-transform hover:brightness-110 active:scale-95"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </form>
        </div>
      </div>

      {/* Invite Friends Modal */}
      <AnimatePresence>
        {inviteModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setInviteModalOpen(false)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 8 }}
              onClick={(e) => e.stopPropagation()}
              className="glass-panel w-full max-w-md rounded-3xl border border-white/15 p-5 shadow-2xl"
            >
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h2 className="text-base font-bold text-white">Позвать друзей в комнату</h2>
                  <p className="text-[11px] text-zinc-400">
                    Приглашение придёт прямо в чат и всплывающим баннером
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setInviteModalOpen(false)}
                  className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {friends.length === 0 ? (
                <div className="rounded-2xl border border-white/[0.07] bg-white/[0.03] px-4 py-8 text-center text-xs text-zinc-400">
                  Пока нет друзей. Добавьте их по @username во вкладке «Друзья».
                </div>
              ) : (
                <>
                  {friends.some((f) => isUserOnline(f.profile.last_seen_at)) && (
                    <button
                      type="button"
                      onClick={async () => {
                        const onlineOnes = friends.filter((f) =>
                          isUserOnline(f.profile.last_seen_at)
                        )
                        for (const f of onlineOnes) {
                          if (!invitedFriendIds[f.profile.id]) {
                            const ok = await sendRoomInviteToFriend(f.profile.id)
                            if (ok) {
                              setInvitedFriendIds((prev) => ({ ...prev, [f.profile.id]: true }))
                            }
                          }
                        }
                      }}
                      className="mb-3 flex w-full items-center justify-center gap-1.5 rounded-xl bg-violet-500 py-2 text-xs font-semibold text-white hover:bg-violet-400"
                    >
                      <Radio className="h-3.5 w-3.5" />
                      <span>Позвать всех онлайн</span>
                    </button>
                  )}

                  <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                    {[...friends]
                      .sort(
                        (a, b) =>
                          Number(isUserOnline(b.profile.last_seen_at)) -
                          Number(isUserOnline(a.profile.last_seen_at))
                      )
                      .map((f) => {
                        const p = f.profile
                        const online = isUserOnline(p.last_seen_at)
                        const sent = Boolean(invitedFriendIds[p.id])
                        return (
                          <div
                            key={f.friendship.id}
                            className="flex items-center justify-between gap-3 rounded-2xl border border-white/[0.07] bg-white/[0.04] px-3 py-2.5"
                          >
                            <div className="flex min-w-0 items-center gap-3">
                              <div className="relative shrink-0">
                                <div
                                  className="flex h-9 w-9 items-center justify-center overflow-hidden rounded-full border border-white/15 text-xs font-bold text-white"
                                  style={{
                                    background: p.avatar_url
                                      ? '#18181b'
                                      : `linear-gradient(135deg, ${p.accent_color || '#7c5cff'}, #0f172a)`
                                  }}
                                >
                                  {p.avatar_url ? (
                                    <img
                                      src={p.avatar_url}
                                      alt=""
                                      className="h-full w-full object-cover"
                                    />
                                  ) : (
                                    p.display_name.charAt(0).toUpperCase()
                                  )}
                                </div>
                                <span
                                  className={`absolute right-0 bottom-0 h-2.5 w-2.5 rounded-full border-2 border-[#121420] ${
                                    online ? 'bg-emerald-400' : 'bg-zinc-600'
                                  }`}
                                />
                              </div>
                              <div className="min-w-0">
                                <div className="truncate text-xs font-semibold text-white">
                                  {p.display_name}
                                </div>
                                <div className="truncate font-mono text-[10px] text-zinc-400">
                                  @{p.username}
                                </div>
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={sent}
                              onClick={async () => {
                                const ok = await sendRoomInviteToFriend(p.id)
                                if (ok) {
                                  setInvitedFriendIds((prev) => ({ ...prev, [p.id]: true }))
                                }
                              }}
                              className={`shrink-0 rounded-xl px-3 py-1.5 text-[11px] font-semibold transition-colors ${
                                sent
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : 'bg-white/[0.1] text-white hover:bg-violet-500'
                              }`}
                            >
                              {sent ? 'Отправлено ✓' : 'Позвать'}
                            </button>
                          </div>
                        )
                      })}
                  </div>
                </>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
