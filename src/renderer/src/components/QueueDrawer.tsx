import { AnimatePresence, motion } from 'framer-motion'
import {
  ChevronDown,
  ChevronUp,
  Disc3,
  ListMusic,
  Play,
  Shuffle,
  Trash2,
  X
} from 'lucide-react'
import { usePlayerStore } from '@renderer/store/usePlayerStore'
import { toMediaUrl } from '@renderer/utils/format'

interface QueueDrawerProps {
  open: boolean
  onClose: () => void
}

export function QueueDrawer({ open, onClose }: QueueDrawerProps): React.JSX.Element {
  const queue = usePlayerStore((s) => s.queue)
  const currentTrack = usePlayerStore((s) => s.currentTrack)
  const isPlaying = usePlayerStore((s) => s.isPlaying)
  const playTrack = usePlayerStore((s) => s.playTrack)
  const moveQueueItem = usePlayerStore((s) => s.moveQueueItem)
  const removeFromQueue = usePlayerStore((s) => s.removeFromQueue)
  const clearUpcomingQueue = usePlayerStore((s) => s.clearUpcomingQueue)
  const shuffleUpcomingQueue = usePlayerStore((s) => s.shuffleUpcomingQueue)

  const curIdx = currentTrack ? queue.findIndex((t) => t.id === currentTrack.id) : -1
  const upcoming = curIdx >= 0 ? queue.slice(curIdx + 1) : queue

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={onClose}
            className="fixed inset-0 top-11 z-40 bg-black/25 backdrop-blur-[2px]"
          />

          <motion.aside
            initial={{ x: 380, opacity: 0.85 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 380, opacity: 0.85 }}
            transition={{ type: 'spring', stiffness: 360, damping: 32 }}
            className="fixed top-11 right-0 bottom-0 z-50 flex w-[360px] max-w-[92vw] flex-col border-l border-white/[0.12] bg-[rgba(11,12,20,0.88)] shadow-[-24px_0_64px_rgba(0,0,0,0.58)] backdrop-blur-2xl"
          >
            {/* Header */}
            <div className="flex shrink-0 items-center justify-between border-b border-white/[0.08] px-5 py-4">
              <div className="flex items-center gap-2.5">
                <div
                  className="ambient-transition flex h-8 w-8 items-center justify-center rounded-xl border border-white/15"
                  style={{
                    backgroundColor: 'rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.18)',
                    color: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
                  }}
                >
                  <ListMusic className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-white">Очередь</h2>
                  <p className="text-[11px] text-zinc-400">
                    {upcoming.length > 0
                      ? `Далее: ${upcoming.length} трек(ов)`
                      : 'Очередь пуста'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Закрыть очередь"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Body */}
            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
              {/* Now playing */}
              {currentTrack && (
                <section className="mb-5">
                  <div className="mb-2 px-1 text-[10px] font-semibold tracking-wider text-zinc-400 uppercase">
                    Сейчас играет
                  </div>
                  <div
                    className="ambient-transition flex items-center gap-3 rounded-2xl border p-2.5"
                    style={{
                      borderColor: 'rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.45)',
                      background:
                        'linear-gradient(90deg, rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.2), rgba(255,255,255,0.04))'
                    }}
                  >
                    <div className="h-11 w-11 shrink-0 overflow-hidden rounded-xl border border-white/10 bg-zinc-900">
                      {toMediaUrl(currentTrack.cover_path) ? (
                        <img
                          src={toMediaUrl(currentTrack.cover_path) ?? ''}
                          alt=""
                          className="h-full w-full object-cover"
                          draggable={false}
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center">
                          <Disc3 className={`h-5 w-5 text-zinc-300 ${isPlaying ? 'animate-spin' : ''}`} />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-semibold text-white">
                        {currentTrack.title}
                      </div>
                      <div className="truncate text-[11px] text-zinc-300/80">
                        {currentTrack.artist}
                      </div>
                    </div>
                    <div className="flex h-3.5 shrink-0 items-end gap-[2px] pr-1">
                      {[0, 0.2, 0.4].map((delay, i) => (
                        <span
                          key={i}
                          className="w-[2.5px] rounded-full"
                          style={{
                            height: isPlaying ? '100%' : '32%',
                            backgroundColor: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))',
                            animation: isPlaying ? `eq-bounce 0.72s ease-in-out ${delay}s infinite` : 'none',
                            transformOrigin: 'bottom'
                          }}
                        />
                      ))}
                    </div>
                  </div>
                </section>
              )}

              {/* Upcoming header + actions */}
              <div className="mb-2 flex items-center justify-between px-1">
                <span className="text-[10px] font-semibold tracking-wider text-zinc-400 uppercase">
                  Далее в очереди
                </span>
                {upcoming.length > 0 && (
                  <div className="flex items-center gap-1">
                    {upcoming.length > 1 && (
                      <button
                        type="button"
                        onClick={shuffleUpcomingQueue}
                        title="Перемешать следующие треки"
                        className="flex items-center gap-1 rounded-full bg-white/[0.06] px-2 py-1 text-[10px] font-medium text-zinc-300 transition-colors hover:bg-white/[0.12] hover:text-white"
                      >
                        <Shuffle className="h-2.5 w-2.5" />
                        <span>Микс</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={clearUpcomingQueue}
                      title="Очистить следующие треки"
                      className="flex items-center gap-1 rounded-full bg-white/[0.06] px-2 py-1 text-[10px] font-medium text-zinc-300 transition-colors hover:bg-red-500/20 hover:text-red-300"
                    >
                      <Trash2 className="h-2.5 w-2.5" />
                      <span>Очистить</span>
                    </button>
                  </div>
                )}
              </div>

              {upcoming.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-white/10 bg-white/[0.02] px-4 py-8 text-center text-xs text-zinc-500">
                  Нажмите «Играть следующим» на любом треке, чтобы добавить его сюда.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {upcoming.map((track, offset) => {
                    const absoluteIndex = curIdx >= 0 ? curIdx + 1 + offset : offset
                    const cover = toMediaUrl(track.cover_path)
                    return (
                      <div
                        key={`${track.id}-${absoluteIndex}`}
                        className="group flex items-center gap-2.5 rounded-xl border border-white/[0.05] bg-white/[0.03] p-2 transition-colors hover:border-white/[0.14] hover:bg-white/[0.07]"
                      >
                        <button
                          type="button"
                          onClick={() => playTrack(track, queue)}
                          className="relative h-9 w-9 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-zinc-900"
                        >
                          {cover ? (
                            <img
                              src={cover}
                              alt=""
                              className="h-full w-full object-cover"
                              draggable={false}
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center">
                              <Disc3 className="h-4 w-4 text-zinc-400" />
                            </div>
                          )}
                          <div className="absolute inset-0 flex items-center justify-center bg-black/50 opacity-0 transition-opacity group-hover:opacity-100">
                            <Play className="ml-0.5 h-3.5 w-3.5 fill-white text-white" />
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => playTrack(track, queue)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="truncate text-xs font-medium text-zinc-100 group-hover:text-white">
                            {track.title}
                          </div>
                          <div className="truncate text-[10px] text-zinc-400">{track.artist}</div>
                        </button>

                        <div className="flex shrink-0 items-center gap-0.5 opacity-60 transition-opacity group-hover:opacity-100">
                          <button
                            type="button"
                            disabled={offset === 0}
                            onClick={() => moveQueueItem(absoluteIndex, absoluteIndex - 1)}
                            title="Выше"
                            aria-label="Выше"
                            className="flex h-6 w-6 items-center justify-center rounded-md text-zinc-400 hover:bg-white/10 hover:text-white disabled:opacity-25"
                          >
                            <ChevronUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={offset === upcoming.length - 1}
                            onClick={() => moveQueueItem(absoluteIndex, absoluteIndex + 1)}
                            title="Ниже"
                            aria-label="Ниже"
                            className="flex h-6 w-6 items-center justify-center rounded-md text-zinc-400 hover:bg-white/10 hover:text-white disabled:opacity-25"
                          >
                            <ChevronDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeFromQueue(track.id)}
                            title="Убрать из очереди"
                            aria-label="Убрать из очереди"
                            className="flex h-6 w-6 items-center justify-center rounded-md text-zinc-400 hover:bg-red-500/20 hover:text-red-300"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  )
}
