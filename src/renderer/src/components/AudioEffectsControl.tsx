import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Download, Loader2, RotateCcw, SlidersHorizontal } from 'lucide-react'
import type { AudioEffectPreset } from '@shared/types'
import { useAppStore } from '@renderer/store/useAppStore'
import { useImportStore } from '@renderer/store/useImportStore'
import { usePlayerStore } from '@renderer/store/usePlayerStore'

const PRESETS: Array<{
  id: 'normal' | 'slowed' | 'nightcore'
  label: string
  activeClass: string
  title: string
}> = [
  {
    id: 'normal',
    label: 'Normal',
    activeClass: 'border-white/25 bg-white/[0.14] text-white shadow-[0_0_10px_rgba(255,255,255,0.12)]',
    title: 'Обычный режим (1.00x, Reverb 0%)'
  },
  {
    id: 'slowed',
    label: 'Slowed',
    activeClass:
      'border-violet-400/60 bg-violet-500/25 text-violet-200 shadow-[0_0_16px_rgba(139,92,246,0.45)]',
    title: 'Slowed + Reverb (0.85x, Reverb 35%)'
  },
  {
    id: 'nightcore',
    label: 'Nightcore',
    activeClass:
      'border-pink-400/60 bg-pink-500/25 text-pink-200 shadow-[0_0_16px_rgba(236,72,153,0.45)]',
    title: 'Nightcore (1.22x, Reverb 5%)'
  }
]

const PRESET_BADGE_LABELS: Record<AudioEffectPreset, string> = {
  normal: 'Normal',
  slowed: 'Slowed + Reverb',
  nightcore: 'Nightcore',
  custom: 'Custom'
}

export function AudioEffectsControl(): React.JSX.Element {
  const audioEffect = usePlayerStore((s) => s.audioEffect)
  const currentTrack = usePlayerStore((s) => s.currentTrack)
  const setEffectPreset = usePlayerStore((s) => s.setEffectPreset)
  const setEffectParams = usePlayerStore((s) => s.setEffectParams)
  const resetEffect = usePlayerStore((s) => s.resetEffect)

  const backendUrl = useImportStore((s) => s.backendUrl)
  const backendOnline = useImportStore((s) => s.backendOnline)
  const refreshTracks = useAppStore((s) => s.refreshTracks)
  const showToast = useAppStore((s) => s.showToast)

  const [open, setOpen] = useState(false)
  const [isRendering, setIsRendering] = useState(false)
  const containerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return

    const onPointerDown = (e: PointerEvent): void => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        setOpen(false)
      }
    }

    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const semitones = 12 * Math.log2(Math.max(0.5, audioEffect.speed))
  const semitoneText = `${semitones >= 0 ? '+' : ''}${semitones.toFixed(1)} st`
  const canExport = Boolean(currentTrack?.file_path) && backendOnline && !isRendering

  const speedPct = ((audioEffect.speed - 0.7) / (1.4 - 0.7)) * 100
  const reverbPct = (audioEffect.reverb / 80) * 100

  const handleRenderExport = async (): Promise<void> => {
    if (!currentTrack || !currentTrack.file_path || isRendering) return
    setIsRendering(true)
    try {
      const res = await fetch(`${backendUrl}/api/render-effect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          track_id: currentTrack.id,
          speed: audioEffect.speed,
          reverb: audioEffect.reverb,
          preset: audioEffect.preset
        })
      })
      const data = (await res.json().catch(() => ({}))) as {
        title?: string
        detail?: string
      }
      if (!res.ok) {
        throw new Error(data.detail || 'Не удалось сохранить MP3 версию')
      }
      await refreshTracks()
      showToast(`Сохранено в медиатеку: ${data.title ?? 'новая версия'}`, 'success')
      setOpen(false)
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Ошибка рендеринга MP3', 'error')
    } finally {
      setIsRendering(false)
    }
  }

  return (
    <div ref={containerRef} className="relative flex shrink-0 items-center gap-1.5">
      {/* Compact mode segmented control */}
      <div className="flex items-center gap-0.5 rounded-lg border border-white/[0.08] bg-white/[0.04] p-0.5">
        {PRESETS.map((p) => {
          const isActive = audioEffect.preset === p.id
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => setEffectPreset(p.id)}
              title={p.title}
              className={`rounded-md border px-2 py-1 text-[11px] leading-none font-medium transition-all duration-200 ${
                isActive
                  ? p.activeClass
                  : 'border-transparent text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200'
              }`}
            >
              {p.label}
            </button>
          )
        })}
      </div>

      {/* Fine-tuning popover trigger */}
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        title="Тонкая настройка звуковых эффектов"
        aria-label="Тонкая настройка эффектов"
        aria-expanded={open}
        className={`flex h-7 w-7 items-center justify-center rounded-lg border transition-all duration-200 ${
          audioEffect.preset === 'custom'
            ? 'border-sky-400/60 bg-sky-500/20 text-sky-200 shadow-[0_0_14px_rgba(56,189,248,0.4)]'
            : open
              ? 'border-white/25 bg-white/[0.14] text-white'
              : 'border-white/[0.08] bg-white/[0.05] text-zinc-300 hover:bg-white/[0.12] hover:text-white'
        }`}
      >
        <SlidersHorizontal className="h-3.5 w-3.5" />
      </button>

      {/* Upward glassmorphic popover */}
      <AnimatePresence>
        {open && (
          <motion.div
            key="effects-popover"
            initial={{ opacity: 0, y: 10, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 460, damping: 32 }}
            className="absolute right-0 bottom-full z-50 mb-3 w-[292px] rounded-2xl border border-white/[0.14] bg-[rgba(14,16,26,0.94)] p-4 text-zinc-100 shadow-[0_24px_60px_-8px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.12)] backdrop-blur-2xl"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate text-xs font-semibold text-white">Звуковые эффекты</span>
                <span
                  className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                    audioEffect.preset === 'slowed'
                      ? 'border-violet-400/50 bg-violet-500/20 text-violet-200'
                      : audioEffect.preset === 'nightcore'
                        ? 'border-pink-400/50 bg-pink-500/20 text-pink-200'
                        : audioEffect.preset === 'custom'
                          ? 'border-sky-400/50 bg-sky-500/20 text-sky-200'
                          : 'border-white/15 bg-white/[0.08] text-zinc-300'
                  }`}
                >
                  {PRESET_BADGE_LABELS[audioEffect.preset]}
                </span>
              </div>

              <button
                type="button"
                onClick={resetEffect}
                title="Сбросить к Normal (1.00x, 0%)"
                className="flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[10.5px] font-medium text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-white"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Сбросить</span>
              </button>
            </div>

            {/* Slider 1: Speed / Pitch */}
            <div className="mt-4">
              <div className="mb-1.5 flex items-center justify-between text-[11px]">
                <span className="font-medium text-zinc-300">Скорость / Тон</span>
                <span className="font-mono text-zinc-200 tabular-nums">
                  {audioEffect.speed.toFixed(2)}x{' '}
                  <span className="text-zinc-500">({semitoneText})</span>
                </span>
              </div>
              <div className="relative flex h-4 items-center">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-violet-500 via-sky-400 to-pink-500"
                    style={{ width: `${Math.max(0, Math.min(100, speedPct))}%` }}
                  />
                </div>
                <input
                  type="range"
                  min={0.7}
                  max={1.4}
                  step={0.01}
                  value={audioEffect.speed}
                  onChange={(e) => setEffectParams({ speed: Number(e.target.value) })}
                  aria-label="Скорость и тон"
                  className="sw-range absolute inset-0 h-full w-full"
                />
              </div>
              <div className="mt-1 flex justify-between font-mono text-[9.5px] text-zinc-500">
                <span>0.70x</span>
                <span>1.00x</span>
                <span>1.40x</span>
              </div>
            </div>

            {/* Slider 2: Reverb Depth */}
            <div className="mt-3.5">
              <div className="mb-1.5 flex items-center justify-between text-[11px]">
                <span className="font-medium text-zinc-300">Глубина Reverb</span>
                <span className="font-mono text-zinc-200 tabular-nums">
                  {Math.round(audioEffect.reverb)}%
                </span>
              </div>
              <div className="relative flex h-4 items-center">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-sky-500 to-violet-400"
                    style={{ width: `${Math.max(0, Math.min(100, reverbPct))}%` }}
                  />
                </div>
                <input
                  type="range"
                  min={0}
                  max={80}
                  step={1}
                  value={audioEffect.reverb}
                  onChange={(e) => setEffectParams({ reverb: Number(e.target.value) })}
                  aria-label="Глубина Reverb"
                  className="sw-range absolute inset-0 h-full w-full"
                />
              </div>
              <div className="mt-1 flex justify-between font-mono text-[9.5px] text-zinc-500">
                <span>0%</span>
                <span>40%</span>
                <span>80%</span>
              </div>
            </div>

            {/* Render to MP3 */}
            <div className="mt-4 border-t border-white/[0.08] pt-3">
              <button
                type="button"
                onClick={() => void handleRenderExport()}
                disabled={!canExport}
                title={
                  !currentTrack?.file_path
                    ? 'Выберите локальный трек для экспорта'
                    : !backendOnline
                      ? 'Локальный Python-сервер недоступен'
                      : 'Отрендерить и добавить копию трека с текущим эффектом в медиатеку'
                }
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/[0.14] bg-white/[0.08] px-3 py-2 text-xs font-medium text-white transition-all hover:border-violet-400/50 hover:bg-violet-500/20 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {isRendering ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Рендеринг MP3...</span>
                  </>
                ) : (
                  <>
                    <Download className="h-3.5 w-3.5" />
                    <span>Сохранить версию в MP3</span>
                  </>
                )}
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
