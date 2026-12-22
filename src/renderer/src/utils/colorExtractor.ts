export interface RgbColor {
  r: number
  g: number
  b: number
}

export const DEFAULT_AMBIENT_COLOR: RgbColor = { r: 29, g: 185, b: 84 }

let lastDynamicAmbient: RgbColor = DEFAULT_AMBIENT_COLOR
let accentOverride: RgbColor | null = null

function clampChannel(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)))
}

export function rgbToHex(rgb: RgbColor): string {
  const toHex = (n: number): string => clampChannel(n).toString(16).padStart(2, '0')
  return `#${toHex(rgb.r)}${toHex(rgb.g)}${toHex(rgb.b)}`
}

export function hexToRgb(hex: string): RgbColor | null {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex.trim())
  if (!m) return null
  return {
    r: Number.parseInt(m[1], 16),
    g: Number.parseInt(m[2], 16),
    b: Number.parseInt(m[3], 16)
  }
}

function boostVibrancy(r: number, g: number, b: number): RgbColor {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const delta = max - min
  const avg = (r + g + b) / 3

  // Push slightly brighter and more saturated so ambient glow looks lush on dark glass
  const satBoost = delta < 30 ? 1.15 : 1.35
  let nr = avg + (r - avg) * satBoost
  let ng = avg + (g - avg) * satBoost
  let nb = avg + (b - avg) * satBoost

  const peak = Math.max(nr, ng, nb, 1)
  if (peak < 165) {
    const lift = 165 / peak
    nr *= lift
    ng *= lift
    nb *= lift
  }

  return {
    r: clampChannel(nr),
    g: clampChannel(ng),
    b: clampChannel(nb)
  }
}

function writeAmbientVars(rgb: RgbColor): void {
  if (typeof document === 'undefined' || !document.documentElement) return
  const root = document.documentElement.style
  root.setProperty('--ambient-r', String(clampChannel(rgb.r)))
  root.setProperty('--ambient-g', String(clampChannel(rgb.g)))
  root.setProperty('--ambient-b', String(clampChannel(rgb.b)))
}

export function applyAmbientCssVars(rgb: RgbColor): void {
  lastDynamicAmbient = rgb
  if (accentOverride) return
  writeAmbientVars(rgb)
}

export function setAmbientAccentOverride(rgb: RgbColor | null): void {
  accentOverride = rgb
  writeAmbientVars(rgb ?? lastDynamicAmbient)
}

export function rgbToCss(rgb: RgbColor, alpha = 1): string {
  return `rgba(${clampChannel(rgb.r)}, ${clampChannel(rgb.g)}, ${clampChannel(rgb.b)}, ${alpha})`
}

export async function extractDominantColor(imageUrl: string | null): Promise<RgbColor> {
  if (!imageUrl || typeof Image === 'undefined' || typeof document === 'undefined') {
    return DEFAULT_AMBIENT_COLOR
  }

  return new Promise<RgbColor>((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'

    img.onload = () => {
      try {
        const size = 32
        const canvas = document.createElement('canvas')
        canvas.width = size
        canvas.height = size
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        if (!ctx) {
          resolve(DEFAULT_AMBIENT_COLOR)
          return
        }

        ctx.drawImage(img, 0, 0, size, size)
        const { data } = ctx.getImageData(0, 0, size, size)

        let totalR = 0
        let totalG = 0
        let totalB = 0
        let totalWeight = 0

        let fallbackR = 0
        let fallbackG = 0
        let fallbackB = 0
        let fallbackCount = 0

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i]
          const g = data[i + 1]
          const b = data[i + 2]
          const a = data[i + 3]

          if (a < 180) continue

          fallbackR += r
          fallbackG += g
          fallbackB += b
          fallbackCount += 1

          const max = Math.max(r, g, b)
          const min = Math.min(r, g, b)
          const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
          const saturation = max === 0 ? 0 : (max - min) / max

          // Skip near-black and near-white pixels
          if (luma < 28 || luma > 235) continue

          const weight = 0.25 + saturation * saturation * 2.5
          totalR += r * weight
          totalG += g * weight
          totalB += b * weight
          totalWeight += weight
        }

        if (totalWeight > 0) {
          resolve(boostVibrancy(totalR / totalWeight, totalG / totalWeight, totalB / totalWeight))
          return
        }

        if (fallbackCount > 0) {
          resolve(
            boostVibrancy(
              fallbackR / fallbackCount,
              fallbackG / fallbackCount,
              fallbackB / fallbackCount
            )
          )
          return
        }

        resolve(DEFAULT_AMBIENT_COLOR)
      } catch {
        resolve(DEFAULT_AMBIENT_COLOR)
      }
    }

    img.onerror = () => {
      resolve(DEFAULT_AMBIENT_COLOR)
    }

    img.src = imageUrl
  })
}
