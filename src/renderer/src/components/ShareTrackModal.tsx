import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Check, Copy, Disc3, ExternalLink, Loader2, Share2, Users, X } from 'lucide-react'
import { useAppStore } from '@renderer/store/useAppStore'
import { useRoomStore } from '@renderer/store/useRoomStore'
import { useSocialStore } from '@renderer/store/useSocialStore'
import { formatDuration, toMediaUrl } from '@renderer/utils/format'

export function ShareTrackModal(): React.JSX.Element {
  const track = useRoomStore((s) => s.sharingTrack)
  const shareInfo = useRoomStore((s) => s.shareInfo)
  const loading = useRoomStore((s) => s.shareLoading)
  const error = useRoomStore((s) => s.shareError)
  const tunnelStatus = useRoomStore((s) => s.tunnelStatus)
  const roomMode = useRoomStore((s) => s.mode)
  const closeShareModal = useRoomStore((s) => s.closeShareModal)
  const addLocalTrackToRoom = useRoomStore((s) => s.addLocalTrackToRoom)
  const showToast = useAppStore((s) => s.showToast)
  const socialFriends = useSocialStore((s) => s.friends)
  const sendTrackToFriend = useSocialStore((s) => s.sendTrackToFriend)

  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [friendNote, setFriendNote] = useState('')
  const [sendingTo, setSendingTo] = useState<string | null>(null)

  useEffect(() => {
    if (!track) return
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') closeShareModal()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [track, closeShareModal])

  const shareUrl = shareInfo?.public_url || shareInfo?.lan_url || null
  const coverUrl = toMediaUrl(track?.cover_path) || track?.public_cover_url || null

  const copy = (text: string, key: string, toast: string): void => {
    void navigator.clipboard.writeText(text)
    setCopiedKey(key)
    showToast(toast, 'success')
    setTimeout(() => setCopiedKey(null), 1600)
  }

  return (
    <AnimatePresence>
      {track && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={closeShareModal}
          className="fixed inset-0 z-[72] flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="glass-panel w-full max-w-md overflow-hidden rounded-3xl border border-white/12 p-6 shadow-2xl"
          >
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-bold text-white">
                <Share2 className="h-4 w-4 text-violet-300" />
                <span>Поделиться треком</span>
              </div>
              <button
                type="button"
                onClick={closeShareModal}
                aria-label="Закрыть"
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex items-center gap-4 rounded-2xl border border-white/[0.08] bg-white/[0.03] p-3">
              <div className="h-16 w-16 shrink-0 overflow-hidden rounded-xl bg-zinc-900">
                {coverUrl ? (
                  <img src={coverUrl} alt="" className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full w-full items-center justify-center">
                    <Disc3 className="h-7 w-7 text-zinc-500" />
                  </div>
                )}
              </div>
              <div className="min-w-0">
                <div className="truncate text-sm font-bold text-white">{track.title}</div>
                <div className="truncate text-xs text-zinc-400">{track.artist}</div>
                <div className="mt-0.5 text-[10.5px] text-zinc-500">
                  {track.album} {track.duration > 0 ? `• ${formatDuration(track.duration)}` : ''}
                </div>
              </div>
            </div>

            <div className="mt-4">
              {loading ? (
                <div className="flex items-center justify-center gap-2 rounded-2xl border border-white/10 bg-black/30 px-4 py-4 text-xs text-zinc-300">
                  <Loader2 className="h-4 w-4 animate-spin text-violet-400" />
                  <span>
                    {tunnelStatus?.status === 'downloading'
                      ? `Подготовка публичного туннеля: ${Math.round(tunnelStatus.download_progress)}%`
                      : tunnelStatus?.status === 'starting'
                        ? 'Создание публичной ссылки Cloudflare...'
                        : 'Генерация ссылки...'}
                  </span>
                </div>
              ) : error ? (
                <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2.5 text-xs text-red-200">
                  {error}
                </div>
              ) : shareUrl ? (
                <div className="space-y-3">
                  <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-black/40 px-3 py-2">
                    <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-zinc-200">
                      {shareUrl}
                    </span>
                    <button
                      type="button"
                      onClick={() => copy(shareUrl, 'url', 'Ссылка на трек скопирована')}
                      className="shrink-0 rounded-lg bg-white/10 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-white/20"
                    >
                      {copiedKey === 'url' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    </button>
                  </div>

                  {!shareInfo?.public_url && (
                    <div className="text-[10.5px] text-amber-300/90">
                      Публичный туннель недоступен — показана локальная LAN-ссылка.
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() =>
                        copy(
                          `🎵 **${track.artist} — ${track.title}**\nСлушать или сохранить в Soundlex:\n${shareUrl}`,
                          'discord',
                          'Карточка для Discord скопирована!'
                        )
                      }
                      className="flex items-center justify-center gap-1.5 rounded-xl border border-violet-400/35 bg-violet-500/20 px-3 py-2.5 text-xs font-semibold text-violet-100 hover:bg-violet-500/30"
                    >
                      {copiedKey === 'discord' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      <span>Для Discord</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void window.api.system.openExternal(shareUrl)}
                      className="flex items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.06] px-3 py-2.5 text-xs font-medium text-zinc-100 hover:bg-white/[0.12]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>Открыть превью</span>
                    </button>
                  </div>

                  {track.source_url && (
                    <button
                      type="button"
                      onClick={() =>
                        copy(track.source_url!, 'src', 'Исходная ссылка скопирована')
                      }
                      className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-[11px] font-medium text-zinc-300 hover:bg-white/[0.1]"
                    >
                      {copiedKey === 'src' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      <span>Скопировать исходную ссылку</span>
                    </button>
                  )}

                  {roomMode !== 'idle' && (
                    <button
                      type="button"
                      onClick={() => {
                        void addLocalTrackToRoom(track)
                        closeShareModal()
                      }}
                      className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-emerald-400/30 bg-emerald-500/15 px-3 py-2 text-xs font-medium text-emerald-200 hover:bg-emerald-500/25"
                    >
                      <Users className="h-3.5 w-3.5" />
                      <span>Добавить в текущую комнату</span>
                    </button>
                  )}

                  {socialFriends.length > 0 && (
                    <div className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-3">
                      <div className="mb-2 text-[10.5px] font-semibold tracking-wider text-zinc-400 uppercase">
                        Отправить другу в Soundlex
                      </div>
                      <input
                        type="text"
                        value={friendNote}
                        onChange={(e) => setFriendNote(e.target.value)}
                        maxLength={120}
                        placeholder="Короткое сообщение (необязательно)..."
                        className="mb-2 w-full rounded-lg border border-white/10 bg-black/35 px-2.5 py-1.5 text-[11px] text-white placeholder-zinc-500 outline-none"
                      />
                      <div className="flex flex-wrap gap-1.5">
                        {socialFriends.map((f) => (
                          <button
                            key={f.profile.id}
                            type="button"
                            disabled={sendingTo === f.profile.id}
                            onClick={async () => {
                              setSendingTo(f.profile.id)
                              try {
                                const ok = await sendTrackToFriend(
                                  f.profile.id,
                                  track,
                                  shareUrl,
                                  friendNote
                                )
                                if (ok) setFriendNote('')
                              } finally {
                                setSendingTo(null)
                              }
                            }}
                            className="flex items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-zinc-100 hover:bg-violet-500/25 disabled:opacity-50"
                          >
                            {sendingTo === f.profile.id ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <span>@{f.profile.username}</span>
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <p className="text-center text-[10px] text-zinc-500">
                    Ссылка действует 24 часа, пока запущен Soundlex.
                  </p>
                </div>
              ) : null}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
