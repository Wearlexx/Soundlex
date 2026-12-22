import { useEffect, useRef } from 'react'
import { audioEngine } from '@renderer/audio/audioEngine'

interface LiveSpectrumBarProps {
  isPlaying: boolean
  ambientColor: { r: number; g: number; b: number }
  bars?: number
  className?: string
}

export function LiveSpectrumBar({
  isPlaying,
  ambientColor,
  bars = 36,
  className = ''
}: LiveSpectrumBarProps): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const colorRef = useRef(ambientColor)
  colorRef.current = ambientColor

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const drawStatic = (): void => {
      const rect = canvas.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.max(1, Math.round(rect.width * dpr))
      canvas.height = Math.max(1, Math.round(rect.height * dpr))
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, rect.width, rect.height)

      const gap = 3
      const barW = Math.max(2, (rect.width - gap * (bars - 1)) / bars)
      const c = colorRef.current
      for (let i = 0; i < bars; i++) {
        const wave = 0.22 + 0.16 * Math.sin(i * 0.45)
        const h = Math.max(3, rect.height * wave)
        const x = i * (barW + gap)
        const y = rect.height - h
        ctx.fillStyle = `rgba(${c.r}, ${c.g}, ${c.b}, 0.26)`
        ctx.beginPath()
        ctx.roundRect(x, y, barW, h, 3)
        ctx.fill()
      }
    }

    if (!isPlaying) {
      drawStatic()
      const ro = new ResizeObserver(drawStatic)
      ro.observe(canvas)
      return () => ro.disconnect()
    }

    const smoothed = new Float32Array(bars)
    const freqData = new Uint8Array(new ArrayBuffer(128))
    let rafId = 0

    const resize = (): void => {
      const rect = canvas.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.max(1, Math.round(rect.width * dpr))
      canvas.height = Math.max(1, Math.round(rect.height * dpr))
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(canvas)

    const tick = (): void => {
      const rect = canvas.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        const hasFreq = audioEngine.getFrequencyData(freqData)
        ctx.clearRect(0, 0, rect.width, rect.height)

        const gap = 3
        const barW = Math.max(2, (rect.width - gap * (bars - 1)) / bars)
        const c = colorRef.current
        const usableBins = Math.min(freqData.length, 92)

        const grad = ctx.createLinearGradient(0, rect.height, 0, 0)
        grad.addColorStop(0, `rgba(${c.r}, ${c.g}, ${c.b}, 0.35)`)
        grad.addColorStop(0.65, `rgba(${c.r}, ${c.g}, ${c.b}, 0.85)`)
        grad.addColorStop(1, 'rgba(255, 255, 255, 0.92)')
        ctx.fillStyle = grad

        for (let i = 0; i < bars; i++) {
          const binRatio = Math.pow(i / bars, 1.35)
          const idx = Math.min(usableBins - 1, Math.floor(binRatio * usableBins))
          const nextIdx = Math.min(usableBins - 1, idx + 1)
          const raw = hasFreq ? (freqData[idx] * 0.65 + freqData[nextIdx] * 0.35) / 255 : 0
          const boosted = Math.min(1, Math.pow(raw, 0.85) * 1.18)
          const lerp = boosted > smoothed[i] ? 0.42 : 0.14
          smoothed[i] += (boosted - smoothed[i]) * lerp

          const h = Math.max(3, smoothed[i] * (rect.height - 2))
          const x = i * (barW + gap)
          const y = rect.height - h
          ctx.beginPath()
          ctx.roundRect(x, y, barW, h, 3)
          ctx.fill()
        }
      }
      rafId = window.requestAnimationFrame(tick)
    }

    rafId = window.requestAnimationFrame(tick)
    return () => {
      window.cancelAnimationFrame(rafId)
      ro.disconnect()
    }
  }, [isPlaying, bars])

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`block w-full ${className}`}
    />
  )
}
