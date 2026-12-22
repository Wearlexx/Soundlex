import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowUpCircle, Download, Loader2, RefreshCw, X } from 'lucide-react'
import type { UpdateStatus } from '@shared/types'

export function UpdateBanner(): React.JSX.Element {
  const [status, setStatus] = useState<UpdateStatus>({
    state: 'idle',
    currentVersion: '',
    supported: false
  })
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    let active = true
    void window.api.updater.getStatus().then((initial) => {
      if (active && initial) setStatus(initial)
    })
    const unsubscribe = window.api.updater.onStatusChange((next) => {
      setStatus((prev) => {
        if (next.state === 'downloaded' || (next.state === 'available' && prev.state !== 'available')) {
          setDismissed(false)
        }
        return next
      })
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [])

  const visible =
    !dismissed &&
    (status.state === 'available' ||
      status.state === 'downloading' ||
      status.state === 'downloaded')

  const progressPct = Math.max(0, Math.min(100, status.progress ?? 0))

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={{ opacity: 0, height: 0 }}
          transition={{ duration: 0.2 }}
          className="relative z-20 overflow-hidden border-b border-sky-400/25 bg-sky-500/12 px-4 backdrop-blur-xl"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 py-2">
            <div className="flex min-w-0 flex-1 items-center gap-2.5 text-xs text-sky-50">
              <ArrowUpCircle className="h-4 w-4 shrink-0 text-sky-300" />
              <div className="min-w-0 flex-1">
                {status.state === 'available' && (
                  <span>
                    <span className="font-semibold">
                      Доступно обновление Soundlex v{status.latestVersion}
                    </span>
                    {status.releaseNotes && (
                      <span className="ml-1.5 hidden text-sky-200/80 sm:inline">
                        — {status.releaseNotes}
                      </span>
                    )}
                  </span>
                )}
                {status.state === 'downloading' && (
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-semibold">
                      Скачивание обновления v{status.latestVersion}... {progressPct}%
                    </span>
                    <div className="h-1.5 w-36 overflow-hidden rounded-full bg-white/15">
                      <div
                        className="h-full rounded-full bg-sky-400 transition-[width] duration-200"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                  </div>
                )}
                {status.state === 'downloaded' && (
                  <span className="font-semibold">
                    Обновление Soundlex v{status.latestVersion} загружено и готово к установке
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2">
              {status.state === 'available' && (
                <button
                  type="button"
                  onClick={() => void window.api.updater.download()}
                  className="flex items-center gap-1.5 rounded-full bg-sky-400 px-3.5 py-1 text-[11px] font-semibold text-black transition-colors hover:bg-sky-300"
                >
                  <Download className="h-3 w-3" />
                  <span>Скачать</span>
                </button>
              )}
              {status.state === 'downloading' && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-[11px] font-medium text-sky-100">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  <span>Загрузка...</span>
                </span>
              )}
              {status.state === 'downloaded' && (
                <button
                  type="button"
                  onClick={() => void window.api.updater.install()}
                  className="ambient-transition flex items-center gap-1.5 rounded-full px-3.5 py-1 text-[11px] font-semibold text-black transition-transform hover:scale-[1.03]"
                  style={{
                    backgroundColor: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
                  }}
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Перезапустить и установить</span>
                </button>
              )}
              {status.state !== 'downloading' && (
                <button
                  type="button"
                  onClick={() => setDismissed(true)}
                  aria-label="Скрыть уведомление об обновлении"
                  className="rounded-md p-1 text-sky-200/70 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
