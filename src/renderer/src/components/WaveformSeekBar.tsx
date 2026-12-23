import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { SeekBar } from '@renderer/components/SeekBar'
import { formatDuration } from '@renderer/utils/format'

interface WaveformSeekBarProps {
  trackKey: string | number | null
  waveformJson?: string | null
  currentTime: number
  duration: number
  playbackRate?: number
  disabled?: boolean
  isPlaying?: boolean
  ambientColor: { r: number; g: number; b: number }
  onSeek: (seconds: number) => void
  getLiveTime?: () => number
  ariaLabel?: string
}

function parseWaveform(raw?: string | null): number[] | null {
  if (!raw || typeof raw !== 'string') return null
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed) || parsed.length < 20) return null
    const peaks: number[] = []
    for (const item of parsed) {
      const n = Number(item)
      if (!Number.isFinite(n)) return null
      peaks.push(Math.max(0.1, Math.min(1.0, n)))
    }
    return peaks
  } catch {
    return null
  }
}

export function WaveformSeekBar({
  trackKey,
  waveformJson,
  currentTime,
  duration,
  playbackRate = 1,
  disabled = false,
  isPlaying = false,
  ambientColor,
  onSeek,
  getLiveTime,
  ariaLabel = 'Позиция воспроизведения'
}: WaveformSeekBarProps): React.JSX.Element {
  const peaks = useMemo(() => parseWaveform(waveformJson), [waveformJson])

  const sliderRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const tooltipRef = useRef<HTMLDivElement | null>(null)
  const timeTextRef = useRef<HTMLSpanElement | null>(null)
  const rightTimeTextRef = useRef<HTMLSpanElement | null>(null)

  const [showRemainingOverride, setShowRemainingOverride] = useState<boolean | null>(null)

  const isScrubbingRef = useRef(false)
  const scrubTimeRef = useRef<number | null>(null)
  const committedTargetRef = useRef<{ value: number; until: number } | null>(null)
  const hoverRatioRef = useRef<number | null>(null)
  const sizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 })
  const latestTimeRef = useRef(currentTime)

  const safeRate = Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1
  const showRemaining =
    showRemainingOverride !== null ? showRemainingOverride : Math.abs(safeRate - 1) > 0.005

  const drawWaveform = useCallback(
    (time: number, hoverRatio: number | null): void => {
      const canvas = canvasRef.current
      if (!canvas || !peaks || peaks.length === 0) return

      const rect = canvas.getBoundingClientRect()
      const width = rect.width > 0 ? rect.width : sizeRef.current.width
      const height = rect.height > 0 ? rect.height : sizeRef.current.height
      if (width <= 0 || height <= 0) return

      const dpr = window.devicePixelRatio || 1
      const targetW = Math.max(1, Math.round(width * dpr))
      const targetH = Math.max(1, Math.round(height * dpr))
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW
        canvas.height = targetH
      }
      sizeRef.current = { width, height }

      const ctx = canvas.getContext('2d')
      if (!ctx) return

      ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0)
      ctx.clearRect(0, 0, width, height)

      const safeDur = Number.isFinite(duration) && duration > 0 ? duration : 0
      const clamped = safeDur > 0 ? Math.max(0, Math.min(safeDur, time)) : 0
      const progressRatio = safeDur > 0 ? clamped / safeDur : 0
      const progressX = progressRatio * width

      const barCount = peaks.length
      const slotWidth = width / barCount
      const gap = Math.max(1, Math.min(2, slotWidth * 0.32))
      const barWidth = Math.max(1, slotWidth - gap)
      const radius = barWidth / 2
      const maxBarHeight = Math.max(6, height - 4)

      const traceAllBars = (): void => {
        ctx.beginPath()
        for (let i = 0; i < barCount; i++) {
          const peak = peaks[i]
          const barH = Math.max(3, peak * maxBarHeight)
          const x = i * slotWidth + gap * 0.5
          const y = (height - barH) * 0.5
          if (typeof ctx.roundRect === 'function') {
            ctx.roundRect(x, y, barWidth, barH, radius)
          } else {
            ctx.rect(x, y, barWidth, barH)
          }
        }
      }

      const { r, g, b } = ambientColor
      const playedGrad = ctx.createLinearGradient(0, 0, 0, height)
      playedGrad.addColorStop(
        0,
        `rgba(${Math.min(255, r + 32)}, ${Math.min(255, g + 32)}, ${Math.min(255, b + 32)}, 0.98)`
      )
      playedGrad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0.84)`)

      const hasHover = hoverRatio !== null && !disabled && safeDur > 0
      const hoverX = hasHover ? Math.max(0, Math.min(width, hoverRatio * width)) : 0

      // Base unplayed bars
      ctx.fillStyle = 'rgba(255, 255, 255, 0.2)'
      traceAllBars()
      ctx.fill()

      // Pixel-accurate played region clipped exactly at progressX
      if (progressX > 0) {
        ctx.save()
        ctx.beginPath()
        ctx.rect(0, 0, progressX, height)
        ctx.clip()
        ctx.fillStyle = playedGrad
        traceAllBars()
        ctx.fill()
        ctx.restore()
      }

      // Hover preview band between progressX and hoverX
      if (hasHover) {
        if (hoverX < progressX) {
          ctx.save()
          ctx.beginPath()
          ctx.rect(hoverX, 0, progressX - hoverX, height)
          ctx.clip()
          ctx.fillStyle = 'rgba(0, 0, 0, 0.35)'
          traceAllBars()
          ctx.fill()
          ctx.restore()
        } else if (hoverX > progressX) {
          ctx.save()
          ctx.beginPath()
          ctx.rect(progressX, 0, hoverX - progressX, height)
          ctx.clip()
          ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.5)`
          traceAllBars()
          ctx.fill()
          ctx.restore()
        }

        const cursorX = Math.max(1, Math.min(width - 1, hoverX))
        ctx.fillStyle = 'rgba(255, 255, 255, 0.88)'
        ctx.fillRect(cursorX - 0.75, 0, 1.5, height)
      }
    },
    [peaks, duration, ambientColor, disabled]
  )

  const paint = useCallback(
    (time: number): void => {
      latestTimeRef.current = time
      const safeDur = Number.isFinite(duration) && duration > 0 ? duration : 0
      const clamped = safeDur > 0 ? Math.max(0, Math.min(safeDur, time)) : 0

      if (timeTextRef.current) {
        timeTextRef.current.textContent = formatDuration(clamped / safeRate)
      }
      if (rightTimeTextRef.current) {
        if (showRemaining && safeDur > 0) {
          const remaining = Math.max(0, safeDur - clamped) / safeRate
          rightTimeTextRef.current.textContent = `-${formatDuration(remaining)}`
        } else {
          rightTimeTextRef.current.textContent = formatDuration(safeDur / safeRate)
        }
      }
      if (sliderRef.current) {
        sliderRef.current.setAttribute('aria-valuenow', String(Math.round(clamped * 10) / 10))
      }
      drawWaveform(clamped, hoverRatioRef.current)
    },
    [duration, safeRate, showRemaining, drawWaveform]
  )

  const updateTooltip = useCallback(
    (ratio: number | null): void => {
      const tip = tooltipRef.current
      if (!tip) return
      const width = sizeRef.current.width
      if (ratio === null || disabled || duration <= 0 || width <= 0) {
        tip.style.opacity = '0'
        return
      }
      const clampedRatio = Math.max(0, Math.min(1, ratio))
      const hoverSec = clampedRatio * duration
      const clampedX = Math.max(24, Math.min(width - 24, clampedRatio * width))
      tip.textContent = formatDuration(hoverSec / safeRate)
      tip.style.left = `${clampedX}px`
      tip.style.opacity = '1'
    },
    [disabled, duration, safeRate]
  )

  const ratioFromClientX = useCallback((clientX: number): number => {
    const el = canvasRef.current ?? sliderRef.current
    if (!el) return 0
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0) return 0
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
  }, [])

  const shouldHoldCommitted = useCallback((candidate: number): boolean => {
    const committed = committedTargetRef.current
    if (!committed) return false
    if (performance.now() >= committed.until || Math.abs(candidate - committed.value) < 1.5) {
      committedTargetRef.current = null
      return false
    }
    return true
  }, [])

  // Resize canvas sharply according to DPR whenever container resizes or canvas remounts
  useEffect(() => {
    if (!peaks) {
      sizeRef.current = { width: 0, height: 0 }
      return
    }
    const container = sliderRef.current
    const canvas = canvasRef.current
    if (!container || !canvas) return

    const syncSize = (): void => {
      const rect = canvas.getBoundingClientRect()
      const w = Math.max(0, rect.width)
      const h = Math.max(0, rect.height)
      const dpr = window.devicePixelRatio || 1
      const targetW = Math.max(1, Math.round(w * dpr))
      const targetH = Math.max(1, Math.round(h * dpr))
      if (
        Math.abs(w - sizeRef.current.width) < 0.01 &&
        Math.abs(h - sizeRef.current.height) < 0.01 &&
        canvas.width === targetW &&
        canvas.height === targetH
      ) {
        return
      }
      sizeRef.current = { width: w, height: h }
      canvas.width = targetW
      canvas.height = targetH
      drawWaveform(latestTimeRef.current, hoverRatioRef.current)
    }

    syncSize()
    const observer = new ResizeObserver(syncSize)
    observer.observe(container)
    return () => {
      observer.disconnect()
      sizeRef.current = { width: 0, height: 0 }
    }
  }, [peaks, drawWaveform])

  // Reset scrub & commit lock on track change
  useEffect(() => {
    isScrubbingRef.current = false
    scrubTimeRef.current = null
    committedTargetRef.current = null
    hoverRatioRef.current = null
    updateTooltip(null)
  }, [trackKey, updateTooltip])

  // Sync from props when not actively scrubbing or holding a committed seek
  useEffect(() => {
    if (!peaks || isScrubbingRef.current) return
    if (shouldHoldCommitted(currentTime)) {
      if (committedTargetRef.current) {
        paint(committedTargetRef.current.value)
      }
      return
    }
    paint(currentTime)
  }, [peaks, currentTime, duration, disabled, safeRate, showRemaining, paint, shouldHoldCommitted])

  // Smooth 60 FPS playback loop driven directly from audioEngine (no React re-renders)
  useEffect(() => {
    if (!peaks || !isPlaying || disabled || !getLiveTime) return
    let rafId = 0
    const tick = (): void => {
      if (!isScrubbingRef.current) {
        const live = getLiveTime()
        if (shouldHoldCommitted(live)) {
          if (committedTargetRef.current) {
            paint(committedTargetRef.current.value)
          }
        } else {
          paint(live)
        }
      }
      rafId = window.requestAnimationFrame(tick)
    }
    rafId = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(rafId)
  }, [peaks, isPlaying, disabled, getLiveTime, paint, shouldHoldCommitted])

  // Graceful fallback to standard SeekBar while waveform is not yet generated
  if (!peaks) {
    return (
      <SeekBar
        trackKey={trackKey}
        currentTime={currentTime}
        duration={duration}
        playbackRate={playbackRate}
        disabled={disabled}
        isPlaying={isPlaying}
        onSeek={onSeek}
        getLiveTime={getLiveTime}
        fillBackground="linear-gradient(90deg, rgba(255, 85, 0, 0.9), rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b)))"
        ariaLabel={ariaLabel}
      />
    )
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (disabled || duration <= 0 || e.button !== 0) return
    e.preventDefault()
    e.currentTarget.focus()
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // Ignore if pointer capture is unavailable
    }
    isScrubbingRef.current = true
    committedTargetRef.current = null
    const ratio = ratioFromClientX(e.clientX)
    const val = ratio * duration
    scrubTimeRef.current = val
    hoverRatioRef.current = ratio
    updateTooltip(ratio)
    paint(val)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (disabled || duration <= 0) return
    const ratio = ratioFromClientX(e.clientX)
    hoverRatioRef.current = ratio
    updateTooltip(ratio)
    if (isScrubbingRef.current) {
      const val = ratio * duration
      scrubTimeRef.current = val
      paint(val)
    } else {
      drawWaveform(latestTimeRef.current, ratio)
    }
  }

  const handlePointerLeave = (): void => {
    if (isScrubbingRef.current) return
    hoverRatioRef.current = null
    updateTooltip(null)
    drawWaveform(latestTimeRef.current, null)
  }

  const finishPointer = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (!isScrubbingRef.current) return
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId)
      }
    } catch {
      // Ignore release errors
    }
    const ratio = ratioFromClientX(e.clientX)
    const finalTime =
      e.type === 'pointerup'
        ? ratio * duration
        : (scrubTimeRef.current ?? ratio * duration)
    isScrubbingRef.current = false
    scrubTimeRef.current = null
    committedTargetRef.current = { value: finalTime, until: performance.now() + 700 }
    paint(finalTime)
    onSeek(finalTime)
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (disabled || duration <= 0) return
    const base = committedTargetRef.current?.value ?? (getLiveTime ? getLiveTime() : currentTime)
    let target: number | null = null
    if (e.key === 'ArrowLeft') target = Math.max(0, base - 5)
    else if (e.key === 'ArrowRight') target = Math.min(duration, base + 5)
    else if (e.key === 'Home') target = 0
    else if (e.key === 'End') target = duration
    if (target === null) return
    e.preventDefault()
    committedTargetRef.current = { value: target, until: performance.now() + 700 }
    paint(target)
    onSeek(target)
  }

  const rateNote =
    Math.abs(safeRate - 1) > 0.005 ? ` (скорость ${safeRate.toFixed(2)}x)` : ''

  return (
    <div className="flex w-full items-center gap-2.5">
      <span
        ref={timeTextRef}
        title={`Прошло реального времени${rateNote}`}
        className="w-11 text-right font-mono text-[10px] text-zinc-500 tabular-nums"
      >
        0:00
      </span>

      <div
        ref={sliderRef}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={ariaLabel}
        aria-disabled={disabled}
        aria-valuemin={0}
        aria-valuemax={duration || 0}
        aria-valuenow={0}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        onPointerUp={finishPointer}
        onPointerCancel={finishPointer}
        onKeyDown={handleKeyDown}
        className={`relative flex h-8 min-w-0 flex-1 touch-none items-center outline-none ${
          disabled ? 'cursor-default opacity-50' : 'cursor-pointer'
        }`}
      >
        <canvas ref={canvasRef} className="absolute inset-0 block h-full w-full" />
        <div
          ref={tooltipRef}
          aria-hidden="true"
          className="pointer-events-none absolute bottom-full left-0 z-30 mb-1.5 -translate-x-1/2 rounded-md border border-white/15 bg-zinc-950/92 px-1.5 py-0.5 font-mono text-[10px] font-medium text-white shadow-lg backdrop-blur-md transition-opacity duration-100"
          style={{ opacity: 0 }}
        >
          0:00
        </div>
      </div>

      <span
        ref={rightTimeTextRef}
        role="button"
        tabIndex={0}
        onClick={() => setShowRemainingOverride(!showRemaining)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            setShowRemainingOverride(!showRemaining)
          }
        }}
        title={
          showRemaining
            ? `Осталось реального времени${rateNote} — нажмите для показа длительности`
            : `Общая длительность${rateNote} — нажмите для показа остатка`
        }
        className="w-11 cursor-pointer font-mono text-[10px] text-zinc-500 transition-colors select-none tabular-nums hover:text-zinc-200"
      >
        {formatDuration(duration / safeRate)}
      </span>
    </div>
  )
}
