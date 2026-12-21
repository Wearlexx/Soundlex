import { motion, AnimatePresence } from 'framer-motion'
import { UploadCloud } from 'lucide-react'

const FORMATS = ['MP3', 'FLAC', 'WAV', 'M4A', 'OGG', 'AAC']

export function DropZoneOverlay({ visible }: { visible: boolean }): React.JSX.Element {
  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-black/65 p-6 backdrop-blur-xl"
        >
          <motion.div
            initial={{ scale: 0.94, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.96, opacity: 0 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="flex h-full w-full flex-col items-center justify-center rounded-3xl border-2 border-dashed text-center"
            style={{
              borderColor: 'rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.78)',
              background:
                'radial-gradient(circle at center, rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.16), transparent 65%)',
              boxShadow:
                'inset 0 0 80px rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.18)'
            }}
          >
            <motion.div
              animate={{ y: [0, -8, 0] }}
              transition={{ duration: 1.4, repeat: Infinity, ease: 'easeInOut' }}
              className="mb-5 flex h-20 w-20 items-center justify-center rounded-3xl border border-white/15 bg-black/40 shadow-2xl"
            >
              <UploadCloud
                className="h-10 w-10"
                style={{ color: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))' }}
              />
            </motion.div>
            <h2 className="text-2xl font-bold tracking-tight text-white">
              Перетащите аудиофайлы или папки
            </h2>
            <p className="mt-2 max-w-md text-xs text-zinc-300">
              Метаданные и встроенные обложки автоматически считает music-metadata и сохранит в SQLite.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              {FORMATS.map((fmt) => (
                <span
                  key={fmt}
                  className="rounded-full border border-white/15 bg-white/[0.08] px-3 py-1 font-mono text-[10px] font-semibold tracking-wider text-zinc-200"
                >
                  {fmt}
                </span>
              ))}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
