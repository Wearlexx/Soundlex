import { AnimatePresence, motion } from 'framer-motion'
import { AlertTriangle, Download, Loader2, X } from 'lucide-react'
import { useImportStore } from '@renderer/store/useImportStore'

const LABELS: Record<string, string> = {
  ffmpeg: 'FFmpeg',
  yt_dlp: 'yt-dlp',
  spotdl: 'spotdl'
}

export function DependencyBanner(): React.JSX.Element {
  const backendOnline = useImportStore((s) => s.backendOnline)
  const missingDependencies = useImportStore((s) => s.missingDependencies)
  const isInstallingDeps = useImportStore((s) => s.isInstallingDeps)
  const depsInstallStage = useImportStore((s) => s.depsInstallStage)
  const depsBannerDismissed = useImportStore((s) => s.depsBannerDismissed)
  const installMissingDependencies = useImportStore((s) => s.installMissingDependencies)
  const dismissDepsBanner = useImportStore((s) => s.dismissDepsBanner)

  const visible = backendOnline && missingDependencies.length > 0 && !depsBannerDismissed

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={{ opacity: 0, height: 0 }}
          transition={{ duration: 0.2 }}
          className="relative z-20 overflow-hidden border-b border-amber-500/25 bg-amber-500/10 px-4 backdrop-blur-xl"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 py-2">
            <div className="flex min-w-0 items-center gap-2.5 text-xs text-amber-100">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
              <div className="min-w-0">
                <span className="font-semibold">Не найдены зависимости: </span>
                <span className="font-mono text-amber-300">
                  {missingDependencies.map((m) => LABELS[m] ?? m).join(', ')}
                </span>
                <span className="ml-1.5 text-amber-200/80">
                  {isInstallingDeps && depsInstallStage
                    ? `— ${depsInstallStage}`
                    : '— нужны для загрузки и конвертации в MP3 320 kbps.'}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isInstallingDeps}
                onClick={() => void installMissingDependencies(missingDependencies)}
                className="flex items-center gap-1.5 rounded-full bg-amber-400 px-3.5 py-1 text-[11px] font-semibold text-black transition-colors hover:bg-amber-300 disabled:opacity-60"
              >
                {isInstallingDeps ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Download className="h-3 w-3" />
                )}
                <span>{isInstallingDeps ? 'Установка...' : 'Установить зависимости'}</span>
              </button>
              <button
                type="button"
                onClick={dismissDepsBanner}
                aria-label="Скрыть предупреждение"
                className="rounded-md p-1 text-amber-200/70 hover:bg-white/10 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
