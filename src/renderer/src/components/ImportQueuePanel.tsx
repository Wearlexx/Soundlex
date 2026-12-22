import { motion, AnimatePresence } from 'framer-motion'
import { AlertCircle, CheckCircle2, Loader2, SkipForward, Trash2 } from 'lucide-react'
import {
  useImportStore,
  type ImportPlatform,
  type QueueItem
} from '@renderer/store/useImportStore'

const PLATFORM_LABELS: Record<ImportPlatform, { label: string; color: string }> = {
  youtube: { label: 'YouTube', color: 'bg-red-500/20 text-red-300 border-red-500/30' },
  youtube_music: { label: 'YT Music', color: 'bg-rose-500/20 text-rose-300 border-rose-500/30' },
  soundcloud: { label: 'SoundCloud', color: 'bg-[#FF5500]/20 text-orange-300 border-[#FF5500]/30' },
  spotify: { label: 'Spotify', color: 'bg-[#1DB954]/20 text-emerald-300 border-[#1DB954]/30' },
  apple_music: { label: 'Apple Music', color: 'bg-pink-500/20 text-pink-300 border-pink-500/30' },
  vk: { label: 'VK Музыка', color: 'bg-sky-500/20 text-sky-300 border-sky-500/30' },
  yandex_music: { label: 'Яндекс Музыка', color: 'bg-amber-400/20 text-amber-200 border-amber-400/35' },
  telegram: { label: 'Telegram', color: 'bg-cyan-500/20 text-cyan-200 border-cyan-400/35' }
}

function StatusIcon({ status }: { status: QueueItem['status'] }): React.JSX.Element {
  if (status === 'done') return <CheckCircle2 className="h-4 w-4 text-[#1DB954]" />
  if (status === 'skipped') return <SkipForward className="h-4 w-4 text-sky-400" />
  if (status === 'error') return <AlertCircle className="h-4 w-4 text-red-400" />
  return <Loader2 className="h-4 w-4 animate-spin text-zinc-300" />
}

export function ImportQueuePanel(): React.JSX.Element {
  const items = useImportStore((s) => s.items)
  const channelProgress = useImportStore((s) => s.channelProgress)
  const clearCompleted = useImportStore((s) => s.clearCompleted)

  if (items.length === 0) return <></>

  const completedCount = items.filter(
    (i) => i.status === 'done' || i.status === 'skipped' || i.status === 'error'
  ).length
  const totalProgress =
    items.reduce((sum, i) => sum + (Number.isFinite(i.progress) ? i.progress : 0), 0) /
    items.length

  return (
    <div className="glass-card mt-6 rounded-2xl p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-white">
            {channelProgress ? channelProgress.message : 'Очередь загрузки'}
          </h3>
          <p className="text-[11px] text-zinc-400">
            Выполнено: {completedCount} из {items.length} • {Math.round(totalProgress)}%
          </p>
        </div>

        {completedCount > 0 && (
          <button
            type="button"
            onClick={() => void clearCompleted()}
            className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.05] px-2.5 py-1.5 text-[11px] text-zinc-300 transition-colors hover:bg-white/[0.1] hover:text-white"
          >
            <Trash2 className="h-3 w-3" />
            <span>Очистить</span>
          </button>
        )}
      </div>

      {/* Overall progress bar */}
      <div className="mb-4 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
        <motion.div
          className="h-full rounded-full"
          initial={false}
          animate={{ width: `${Math.min(100, Math.max(0, totalProgress))}%` }}
          transition={{ duration: 0.35, ease: 'easeOut' }}
          style={{
            background:
              'linear-gradient(90deg, rgba(255, 85, 0, 0.9), rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b)))'
          }}
        />
      </div>

      <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
        <AnimatePresence initial={false}>
          {items.map((item) => {
            const badge = PLATFORM_LABELS[item.platform] ?? PLATFORM_LABELS.youtube
            const pct = Math.min(100, Math.max(0, item.progress))

            return (
              <motion.div
                key={item.id}
                layout
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.2 }}
                className="rounded-xl border border-white/[0.06] bg-black/25 p-3"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <StatusIcon status={item.status} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-xs font-medium text-zinc-100">
                          {item.title}
                        </span>
                        <span
                          className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[9px] font-semibold ${badge.color}`}
                        >
                          {badge.label}
                        </span>
                      </div>
                      <div className="truncate text-[11px] text-zinc-400">
                        {item.artist ? `${item.artist} • ` : ''}
                        <span className={item.status === 'error' ? 'text-red-400' : ''}>
                          {item.error || item.stage}
                        </span>
                      </div>
                    </div>
                  </div>

                  <span className="shrink-0 font-mono text-[11px] text-zinc-300">
                    {Math.round(pct)}%
                  </span>
                </div>

                <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-white/10">
                  <motion.div
                    className={`h-full rounded-full ${
                      item.status === 'error'
                        ? 'bg-red-500'
                        : item.status === 'skipped'
                          ? 'bg-sky-400'
                          : ''
                    }`}
                    initial={false}
                    animate={{ width: `${pct}%` }}
                    transition={{ duration: 0.3, ease: 'easeOut' }}
                    style={
                      item.status === 'error' || item.status === 'skipped'
                        ? undefined
                        : {
                            background:
                              'linear-gradient(90deg, rgba(255, 85, 0, 0.85), rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b)))'
                          }
                    }
                  />
                </div>
              </motion.div>
            )
          })}
        </AnimatePresence>
      </div>
    </div>
  )
}
