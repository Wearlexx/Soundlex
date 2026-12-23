import { useCallback, useEffect, useRef, useState } from 'react'
import { formatDuration } from '@renderer/utils/format'

interface SeekBarProps {
  trackKey: string | number | null
  currentTime: number
  duration: number
  playbackRate?: number
  disabled?: boolean
  isPlaying?: boolean
  onSeek: (seconds: number) => void
  getLiveTime?: () => number
  fillBackground: string
  timeClassName?: string
  trackClassName?: string
  ariaLabel?: string
}

export function SeekBar({
  trackKey,
  currentTime,
  duration,
  playbackRate = 1,
  disabled = false,
  isPlaying = false,
  onSeek,
  getLiveTime,
  fillBackground,
  timeClassName = 'w-11 font-mono text-[10px] text-zinc-500',
  trackClassName = 'h-1',
  ariaLabel = 'Позиция воспроизведения'
}: SeekBarProps): React.JSX.Element {
  const sliderRef = useRef<HTMLDivElement | null>(null)
  const fillRef = useRef<HTMLDivElement | null>(null)
  const thumbRef = useRef<HTMLDivElement | null>(null)
  const timeTextRef = useRef<HTMLSpanElement | null>(null)
  const rightTimeTextRef = useRef<HTMLSpanElement | null>(null)

  const [showRemainingOverride, setShowRemainingOverride] = useState<boolean | null>(null)

  const isScrubbingRef = useRef(false)
  const scrubTimeRef = useRef<number | null>(null)
  const committedTargetRef = useRef<{ value: number; until: number } | null>(null)

  const safeRate = Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1
  const showRemaining =
    showRemainingOverride !== null ? showRemainingOverride : Math.abs(safeRate - 1) > 0.005

  const paint = useCallback(
    (time: number): void => {
      const safeDur = Number.isFinite(duration) && duration > 0 ? duration : 0
      const clamped = safeDur > 0 ? Math.max(0, Math.min(safeDur, time)) : 0
      const pct = safeDur > 0 ? (clamped / safeDur) * 100 : 0

      if (fillRef.current) {
        fillRef.current.style.width = `${pct}%`
      }
      if (thumbRef.current) {
        thumbRef.current.style.left = `${pct}%`
      }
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
    },
    [duration, safeRate, showRemaining]
  )

  const timeFromClientX = useCallback(
    (clientX: number): number => {
      const el = sliderRef.current
      if (!el || !Number.isFinite(duration) || duration <= 0) return 0
      const rect = el.getBoundingClientRect()
      if (rect.width <= 0) return 0
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
      return ratio * duration
    },
    [duration]
  )

  const shouldHoldCommitted = useCallback((candidate: number): boolean => {
    const committed = committedTargetRef.current
    if (!committed) return false
    if (performance.now() >= committed.until || Math.abs(candidate - committed.value) < 1.5) {
      committedTargetRef.current = null
      return false
    }
    return true
  }, [])

  // Reset scrub & commit lock on track change
  useEffect(() => {
    isScrubbingRef.current = false
    scrubTimeRef.current = null
    committedTargetRef.current = null
  }, [trackKey])

  // Sync from props when not actively scrubbing or holding a committed seek
  useEffect(() => {
    if (isScrubbingRef.current) return
    if (shouldHoldCommitted(currentTime)) {
      if (committedTargetRef.current) {
        paint(committedTargetRef.current.value)
      }
      return
    }
    paint(currentTime)
  }, [currentTime, duration, disabled, safeRate, showRemaining, paint, shouldHoldCommitted])

  // Smooth 60 FPS playback loop driven directly from audioEngine (no React re-renders)
  useEffect(() => {
    if (!isPlaying || disabled || !getLiveTime) return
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
  }, [isPlaying, disabled, getLiveTime, paint, shouldHoldCommitted])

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
    const val = timeFromClientX(e.clientX)
    scrubTimeRef.current = val
    e.currentTarget.dataset.scrubbing = 'true'
    paint(val)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (!isScrubbingRef.current) return
    const val = timeFromClientX(e.clientX)
    scrubTimeRef.current = val
    paint(val)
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
    delete e.currentTarget.dataset.scrubbing
    const finalTime =
      e.type === 'pointerup'
        ? timeFromClientX(e.clientX)
        : (scrubTimeRef.current ?? timeFromClientX(e.clientX))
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
        className={`text-right tabular-nums ${timeClassName}`}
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
        onPointerUp={finishPointer}
        onPointerCancel={finishPointer}
        onKeyDown={handleKeyDown}
        className={`group relative flex h-5 min-w-0 flex-1 touch-none items-center outline-none ${
          disabled ? 'cursor-default opacity-50' : 'cursor-pointer'
        }`}
      >
        <div className={`w-full overflow-hidden rounded-full bg-white/15 ${trackClassName}`}>
          <div
            ref={fillRef}
            className="h-full rounded-full"
            style={{
              background: fillBackground
            }}
          />
        </div>

        <div
          ref={thumbRef}
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-0 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_2px_8px_rgba(0,0,0,0.55)] transition-transform duration-100 group-hover:scale-115 group-data-[scrubbing=true]:scale-125"
        />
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
        className={`cursor-pointer select-none transition-colors hover:text-zinc-200 tabular-nums ${timeClassName}`}
      >
        {formatDuration(duration / safeRate)}
      </span>
    </div>
  )
}
