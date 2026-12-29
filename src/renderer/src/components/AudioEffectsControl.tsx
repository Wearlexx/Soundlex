import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Download, Headphones, Loader2, RotateCcw, SlidersHorizontal } from 'lucide-react'
import { useAppStore } from '@renderer/store/useAppStore'
import { useImportStore } from '@renderer/store/useImportStore'
import { EQ_PRESETS, usePlayerStore } from '@renderer/store/usePlayerStore'
import { useT } from '@renderer/store/useLanguageStore'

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

const EQ_BAND_LABELS = ['60', '230', '910', '3.6k', '14k']

export function AudioEffectsControl(): React.JSX.Element {
  const audioEffect = usePlayerStore((s) => s.audioEffect)
  const eqBands = usePlayerStore((s) => s.eqBands)
  const eqPreset = usePlayerStore((s) => s.eqPreset)
  const spatial8D = usePlayerStore((s) => s.spatial8D)
  const toggleSpatial8D = usePlayerStore((s) => s.toggleSpatial8D)
  const vocalRemoval = usePlayerStore((s) => s.vocalRemoval)
  const setVocalRemoval = usePlayerStore((s) => s.setVocalRemoval)
  const karaokeMode = usePlayerStore((s) => s.karaokeMode)
  const toggleKaraokeMinus = usePlayerStore((s) => s.toggleKaraokeMinus)
  const currentTrack = usePlayerStore((s) => s.currentTrack)
  const setEffectPreset = usePlayerStore((s) => s.setEffectPreset)
  const setEffectParams = usePlayerStore((s) => s.setEffectParams)
  const resetEffect = usePlayerStore((s) => s.resetEffect)
  const setEqBand = usePlayerStore((s) => s.setEqBand)
  const setEqPreset = usePlayerStore((s) => s.setEqPreset)
  const resetEq = usePlayerStore((s) => s.resetEq)

  const backendUrl = useImportStore((s) => s.backendUrl)
  const backendOnline = useImportStore((s) => s.backendOnline)
  const refreshTracks = useAppStore((s) => s.refreshTracks)
  const showToast = useAppStore((s) => s.showToast)
  const t = useT()

  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<'effects' | 'eq'>('effects')
  const [isRendering, setIsRendering] = useState(false)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const eqTrackRefs = useRef<Array<HTMLDivElement | null>>([])
  const activeEqDragRef = useRef<number | null>(null)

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
  const isEqActive = eqPreset !== 'flat'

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

  const updateEqFromPointer = (idx: number, clientY: number): void => {
    const el = eqTrackRefs.current[idx]
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (rect.height <= 0) return
    const ratio = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / rect.height))
    const db = Math.round((ratio * 20 - 10) * 2) / 2
    setEqBand(idx, db)
  }

  return (
    <div ref={containerRef} className="relative flex shrink-0 items-center gap-1.5">
      {/* Full 3-button segmented control on ultra-wide screens (2xl+) */}
      <div className="hidden items-center gap-0.5 rounded-full border border-white/[0.07] bg-white/[0.03] p-0.5 2xl:flex">
        {PRESETS.map((p) => {
          const isActive = audioEffect.preset === p.id
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => setEffectPreset(p.id)}
              title={p.title}
              className={`rounded-full border px-2.5 py-1 text-[10.5px] leading-none font-medium transition-all duration-200 ${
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

      {/* Compact single cycle pill below 2xl so center controls never overlap */}
      <button
        type="button"
        onClick={() => {
          const next =
            audioEffect.preset === 'normal'
              ? 'slowed'
              : audioEffect.preset === 'slowed'
                ? 'nightcore'
                : 'normal'
          setEffectPreset(next)
        }}
        title="Переключить режим (Normal → Slowed → Nightcore)"
        className={`flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[11px] font-semibold transition-all duration-200 2xl:hidden ${
          audioEffect.preset === 'slowed'
            ? 'border-violet-400/50 bg-violet-500/20 text-violet-100'
            : audioEffect.preset === 'nightcore'
              ? 'border-pink-400/50 bg-pink-500/20 text-pink-100'
              : audioEffect.preset === 'custom'
                ? 'border-amber-400/45 bg-amber-500/15 text-amber-100'
                : 'border-white/[0.08] bg-white/[0.04] text-zinc-300 hover:bg-white/[0.09] hover:text-white'
        }`}
      >
        <span
          className={`h-1.5 w-1.5 rounded-full ${
            audioEffect.preset === 'slowed'
              ? 'bg-violet-400'
              : audioEffect.preset === 'nightcore'
                ? 'bg-pink-400'
                : audioEffect.preset === 'custom'
                  ? 'bg-amber-400'
                  : 'bg-zinc-400'
          }`}
        />
        <span>
          {audioEffect.preset === 'slowed'
            ? 'Slowed'
            : audioEffect.preset === 'nightcore'
              ? 'Nightcore'
              : audioEffect.preset === 'custom'
                ? 'Custom'
                : 'Normal'}
        </span>
      </button>

      {/* Fine-tuning / Equalizer popover trigger */}
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        title="Эффекты, 8D звук и 5-полосный эквалайзер"
        aria-label="Эффекты и эквалайзер"
        aria-expanded={open}
        className={`ambient-transition relative flex h-8 w-8 items-center justify-center rounded-xl border transition-all duration-200 ${
          audioEffect.preset === 'custom' || isEqActive || spatial8D
            ? 'text-white'
            : open
              ? 'border-white/20 bg-white/[0.12] text-white'
              : 'border-transparent bg-transparent text-zinc-400 hover:bg-white/[0.08] hover:text-white'
        }`}
        style={
          audioEffect.preset === 'custom' || isEqActive || spatial8D
            ? {
                borderColor: 'rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.55)',
                backgroundColor: 'rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.2)',
                boxShadow: '0 0 14px rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.32)'
              }
            : undefined
        }
      >
        <SlidersHorizontal className="h-3.5 w-3.5" />
        {(isEqActive || spatial8D) && (
          <span
            aria-hidden="true"
            className="ambient-transition absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full ring-2 ring-[#0c0e16]"
            style={{ backgroundColor: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))' }}
          />
        )}
      </button>

      {/* Upward glassmorphic popover with Effects & 5-Band EQ tabs */}
      <AnimatePresence>
        {open && (
          <motion.div
            key="effects-popover"
            initial={{ opacity: 0, y: 10, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 460, damping: 32 }}
            className="absolute right-0 bottom-full z-50 mb-3 w-[312px] rounded-2xl border border-white/[0.14] bg-[rgba(14,16,26,0.94)] p-4 text-zinc-100 shadow-[0_24px_60px_-8px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.12)] backdrop-blur-2xl"
          >
            {/* Tab Header */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-0.5 rounded-lg border border-white/[0.08] bg-white/[0.04] p-0.5">
                <button
                  type="button"
                  onClick={() => setTab('effects')}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    tab === 'effects'
                      ? 'bg-white/[0.14] text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {t.effects}
                </button>
                <button
                  type="button"
                  onClick={() => setTab('eq')}
                  className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    tab === 'eq'
                      ? 'bg-white/[0.14] text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <span>{t.equalizer}</span>
                  {isEqActive && (
                    <span className="h-1.5 w-1.5 rounded-full bg-[#1DB954]" />
                  )}
                </button>
              </div>

              <button
                type="button"
                onClick={tab === 'effects' ? resetEffect : resetEq}
                title={tab === 'effects' ? 'Сбросить к Normal' : 'Сбросить эквалайзер (Flat)'}
                className="flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[10.5px] font-medium text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-white"
              >
                <RotateCcw className="h-3 w-3" />
                <span>{t.reset}</span>
              </button>
            </div>

            {tab === 'effects' ? (
              <>
                {/* Slider 1: Speed / Pitch */}
                <div className="mt-4">
                  <div className="mb-1.5 flex items-center justify-between text-[11px]">
                    <span className="font-medium text-zinc-300">{t.speedPitch}</span>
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
                    <span className="font-medium text-zinc-300">{t.reverbDepth}</span>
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

                {/* 8D Spatial Audio Toggle */}
                <button
                  type="button"
                  role="switch"
                  aria-checked={spatial8D}
                  onClick={toggleSpatial8D}
                  className={`mt-3.5 flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left transition-all ${
                    spatial8D
                      ? 'text-white'
                      : 'border-white/[0.08] bg-white/[0.04] text-zinc-300 hover:bg-white/[0.08]'
                  }`}
                  style={
                    spatial8D
                      ? {
                          borderColor: 'rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.5)',
                          backgroundColor: 'rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.16)'
                        }
                      : undefined
                  }
                >
                  <div className="flex items-center gap-2">
                    <Headphones
                      className="h-3.5 w-3.5"
                      style={
                        spatial8D
                          ? { color: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))' }
                          : undefined
                      }
                    />
                    <div>
                      <div className="text-[11px] font-semibold">8D Spatial Audio</div>
                      <div className="text-[9.5px] text-zinc-400">Плавное 3D-вращение в наушниках</div>
                    </div>
                  </div>
                  <span
                    className={`relative h-4 w-7 shrink-0 rounded-full transition-colors ${
                      spatial8D ? '' : 'bg-white/15'
                    }`}
                    style={
                      spatial8D
                        ? { backgroundColor: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))' }
                        : undefined
                    }
                  >
                    <span
                      className={`absolute top-0.5 left-0.5 h-3 w-3 rounded-full bg-white shadow transition-transform ${
                        spatial8D ? 'translate-x-3' : 'translate-x-0'
                      }`}
                    />
                  </span>
                </button>

                {/* Karaoke Vocal Minus */}
                <div className="mt-2.5 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-zinc-200">
                      Караоке-минус (вокал)
                    </span>
                    <button
                      type="button"
                      disabled={karaokeMode === 'loading'}
                      onClick={() => void toggleKaraokeMinus()}
                      className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold transition-colors disabled:opacity-60 ${
                        karaokeMode === 'instrumental'
                          ? 'border-emerald-400/50 bg-emerald-500/25 text-emerald-100'
                          : karaokeMode === 'dsp' || vocalRemoval > 0.1
                            ? 'border-fuchsia-400/50 bg-fuchsia-500/25 text-fuchsia-100'
                            : 'border-white/10 bg-white/[0.06] text-zinc-300 hover:bg-white/[0.12]'
                      }`}
                    >
                      {karaokeMode === 'loading'
                        ? 'AI разделяет...'
                        : karaokeMode === 'instrumental'
                          ? 'AI Минус'
                          : karaokeMode === 'dsp'
                            ? `DSP ${Math.round(vocalRemoval * 100)}%`
                            : 'Выкл'}
                    </button>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round(vocalRemoval * 100)}
                    onChange={(e) => setVocalRemoval(Number(e.target.value) / 100)}
                    className="mt-2 h-1 w-full cursor-pointer accent-fuchsia-400"
                  />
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
              </>
            ) : (
              <div className="mt-3.5">
                {/* EQ Preset pills */}
                <div className="flex flex-wrap gap-1">
                  {EQ_PRESETS.map((p) => {
                    const active = eqPreset === p.id
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setEqPreset(p.id)}
                        className={`rounded-full border px-2.5 py-1 text-[10px] font-medium transition-all ${
                          active
                            ? 'border-sky-400/60 bg-sky-500/20 text-sky-200 shadow-[0_0_12px_rgba(56,189,248,0.3)]'
                            : 'border-white/[0.08] bg-white/[0.04] text-zinc-400 hover:bg-white/[0.09] hover:text-white'
                        }`}
                      >
                        {p.label}
                      </button>
                    )
                  })}
                </div>

                {/* 5 vertical glowing sliders */}
                <div className="mt-4 grid grid-cols-5 gap-2">
                  {EQ_BAND_LABELS.map((label, idx) => {
                    const val = eqBands[idx] ?? 0
                    const pct = Math.max(0, Math.min(100, ((val + 10) / 20) * 100))
                    const barBottom = Math.min(50, pct)
                    const barHeight = Math.abs(pct - 50)
                    return (
                      <div key={label} className="flex flex-col items-center gap-1.5">
                        <span className="font-mono text-[10px] text-zinc-300 tabular-nums">
                          {val > 0 ? `+${val}` : val}
                        </span>
                        <div
                          ref={(el) => {
                            eqTrackRefs.current[idx] = el
                          }}
                          role="slider"
                          tabIndex={0}
                          aria-label={`Эквалайзер ${label} Гц`}
                          aria-valuemin={-10}
                          aria-valuemax={10}
                          aria-valuenow={val}
                          onPointerDown={(e) => {
                            if (e.button !== 0) return
                            e.preventDefault()
                            activeEqDragRef.current = idx
                            try {
                              e.currentTarget.setPointerCapture(e.pointerId)
                            } catch {
                              // Ignore
                            }
                            updateEqFromPointer(idx, e.clientY)
                          }}
                          onPointerMove={(e) => {
                            if (activeEqDragRef.current !== idx) return
                            updateEqFromPointer(idx, e.clientY)
                          }}
                          onPointerUp={(e) => {
                            if (activeEqDragRef.current !== idx) return
                            activeEqDragRef.current = null
                            try {
                              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                                e.currentTarget.releasePointerCapture(e.pointerId)
                              }
                            } catch {
                              // Ignore
                            }
                          }}
                          onDoubleClick={() => setEqBand(idx, 0)}
                          onKeyDown={(e) => {
                            if (e.key === 'ArrowUp') {
                              e.preventDefault()
                              setEqBand(idx, val + 1)
                            } else if (e.key === 'ArrowDown') {
                              e.preventDefault()
                              setEqBand(idx, val - 1)
                            }
                          }}
                          title="Двойной клик — сбросить полосу в 0 dB"
                          className="relative flex h-[112px] w-7 cursor-pointer touch-none items-center justify-center outline-none"
                        >
                          <div className="relative h-full w-1.5 overflow-hidden rounded-full bg-white/12">
                            {/* Center 0 dB tick */}
                            <div
                              aria-hidden="true"
                              className="absolute right-0 left-0 top-1/2 h-px bg-white/30"
                            />
                            {/* Active delta fill from 0 dB center */}
                            <div
                              aria-hidden="true"
                              className="absolute right-0 left-0 rounded-full"
                              style={{
                                bottom: `${barBottom}%`,
                                height: `${Math.max(0, barHeight)}%`,
                                background:
                                  val >= 0
                                    ? 'linear-gradient(to top, #38bdf8, #8b5cf6)'
                                    : 'linear-gradient(to bottom, #38bdf8, #1db954)'
                              }}
                            />
                          </div>
                          <div
                            aria-hidden="true"
                            className="pointer-events-none absolute left-1/2 h-3.5 w-3.5 -translate-x-1/2 translate-y-1/2 rounded-full bg-white shadow-[0_0_10px_rgba(56,189,248,0.55)]"
                            style={{ bottom: `${pct}%` }}
                          />
                        </div>
                        <span className="font-mono text-[9.5px] text-zinc-500">{label}</span>
                      </div>
                    )
                  })}
                </div>

                <div className="mt-2 text-center text-[10px] text-zinc-500">
                  ±10 dB в реальном времени • двойной клик сбрасывает полосу
                </div>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
