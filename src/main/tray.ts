import { Menu, Tray, nativeImage, type BrowserWindow } from 'electron'
import type { AudioEffectPreset } from '@shared/types'

export interface TrayOptions {
  getMainWindow: () => BrowserWindow | null
  onTogglePlay: () => void
  onPrev: () => void
  onNext: () => void
  onSetEffectPreset: (preset: 'normal' | 'slowed' | 'nightcore') => void
  onOpenScreensaver: () => void
  onToggleWidget: () => void
  onQuit: () => void
}

let activeTray: Tray | null = null
let activeOptions: TrayOptions | null = null
let currentIsPlaying = false
let currentTrackLabel = ''
let currentEffectPreset: AudioEffectPreset = 'normal'
let currentSpeed = 1.0

let iconFrames: Electron.NativeImage[] = []
let animTimer: ReturnType<typeof setInterval> | null = null
let animFrameIdx = 1

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

function sampleNeonGradient(t: number): [number, number, number] {
  const clamped = Math.max(0, Math.min(1, t))
  if (clamped < 0.5) {
    const u = clamped * 2
    return [
      Math.round(lerp(56, 139, u)),
      Math.round(lerp(189, 92, u)),
      Math.round(lerp(248, 246, u))
    ]
  }
  const u = (clamped - 0.5) * 2
  return [
    Math.round(lerp(139, 29, u)),
    Math.round(lerp(92, 185, u)),
    Math.round(lerp(246, 84, u))
  ]
}

function renderSoundlexTrayFrame(barHeights: [number, number, number, number, number]): Electron.NativeImage {
  const size = 32
  const buffer = Buffer.alloc(size * size * 4)

  const cx = (size - 1) / 2
  const cy = (size - 1) / 2
  const half = size / 2 - 1.5
  const corner = 7.5

  const bars = [
    { bx: 8.5, by: 13.5, bw: 2.6, bh: barHeights[0] },
    { bx: 12.2, by: 12.5, bw: 2.6, bh: barHeights[1] },
    { bx: 16.0, by: 16.0, bw: 2.9, bh: barHeights[2] },
    { bx: 19.8, by: 19.5, bw: 2.6, bh: barHeights[3] },
    { bx: 23.5, by: 18.5, bw: 2.6, bh: barHeights[4] }
  ]

  const roundedRectSdf = (x: number, y: number, rcx: number, rcy: number, rx: number, ry: number, cr: number): number => {
    const qx = Math.abs(x - rcx) - (rx - cr)
    const qy = Math.abs(y - rcy) - (ry - cr)
    const ox = Math.max(qx, 0)
    const oy = Math.max(qy, 0)
    return Math.sqrt(ox * ox + oy * oy) + Math.min(Math.max(qx, qy), 0) - cr
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4
      const sdf = roundedRectSdf(x, y, cx, cy, half, half, corner)
      if (sdf > 1) {
        buffer[idx] = 0
        buffer[idx + 1] = 0
        buffer[idx + 2] = 0
        buffer[idx + 3] = 0
        continue
      }

      const edgeAlpha = sdf > 0 ? Math.max(0, Math.min(1, 1 - sdf)) : 1
      const distNorm = Math.min(1, Math.hypot(x - cx, y - cy * 0.9) / (size * 0.6))
      let r = Math.round(lerp(24, 8, distNorm))
      let g = Math.round(lerp(29, 10, distNorm))
      let b = Math.round(lerp(52, 18, distNorm))

      // Subtle glass rim
      if (sdf > -1.4 && sdf <= 0) {
        r = Math.min(255, r + 42)
        g = Math.min(255, g + 46)
        b = Math.min(255, b + 62)
      }

      // Check glowing S-Wave bars
      let hit = false
      let glowStrength = 0
      const gradT = ((x - 7) * 0.65 + (y - 6) * 0.35) / 18
      const [gr, gg, gb] = sampleNeonGradient(gradT)

      for (const bar of bars) {
        const bsdf = roundedRectSdf(x, y, bar.bx, bar.by, bar.bw / 2, bar.bh / 2, bar.bw / 2)
        if (bsdf <= 0.45) {
          const ba = bsdf > 0 ? Math.max(0, Math.min(1, 1 - bsdf / 0.45)) : 1
          r = Math.round(lerp(r, gr, ba))
          g = Math.round(lerp(g, gg, ba))
          b = Math.round(lerp(b, gb, ba))
          hit = true
          break
        } else if (bsdf < 2.2) {
          glowStrength = Math.max(glowStrength, (1 - bsdf / 2.2) * 0.32)
        }
      }

      if (!hit && glowStrength > 0) {
        r = Math.round(lerp(r, gr, glowStrength))
        g = Math.round(lerp(g, gg, glowStrength))
        b = Math.round(lerp(b, gb, glowStrength))
      }

      // BGRA byte order for nativeImage.createFromBitmap on Windows
      buffer[idx] = b
      buffer[idx + 1] = g
      buffer[idx + 2] = r
      buffer[idx + 3] = Math.round(edgeAlpha * 255)
    }
  }

  return nativeImage.createFromBitmap(buffer, { width: size, height: size })
}

function ensureIconFrames(): Electron.NativeImage[] {
  if (iconFrames.length > 0) return iconFrames
  iconFrames = [
    renderSoundlexTrayFrame([8, 12, 16, 12, 8]),    // Frame 0: paused calm S-wave
    renderSoundlexTrayFrame([11, 15, 19, 10, 6]),   // Frame 1: wave pulse A
    renderSoundlexTrayFrame([6, 11, 17, 15, 11]),   // Frame 2: wave pulse B
    renderSoundlexTrayFrame([9, 16, 13, 17, 8])     // Frame 3: wave pulse C
  ]
  return iconFrames
}

function stopTrayAnimation(): void {
  if (animTimer) {
    clearInterval(animTimer)
    animTimer = null
  }
}

function syncTrayAnimation(): void {
  if (!activeTray) return
  const frames = ensureIconFrames()
  if (!currentIsPlaying) {
    stopTrayAnimation()
    try {
      activeTray.setImage(frames[0])
    } catch {
      // Ignore if tray destroyed
    }
    return
  }

  if (animTimer) return
  animTimer = setInterval(() => {
    if (!activeTray || !currentIsPlaying) {
      stopTrayAnimation()
      return
    }
    animFrameIdx = 1 + (animFrameIdx % (frames.length - 1))
    try {
      activeTray.setImage(frames[animFrameIdx])
    } catch {
      stopTrayAnimation()
    }
  }, 450)
}

function showMainWindow(): void {
  const win = activeOptions?.getMainWindow()
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

function formatModeText(preset: AudioEffectPreset, speed: number): string {
  if (preset === 'slowed') return 'Slowed + Reverb'
  if (preset === 'nightcore') return 'Nightcore'
  if (preset === 'custom') return `Custom ${speed.toFixed(2)}x`
  return 'Normal'
}

function truncateLabel(text: string, maxLen = 42): string {
  return text.length > maxLen ? `${text.slice(0, maxLen - 1)}…` : text
}

function rebuildTrayMenu(): void {
  if (!activeTray || !activeOptions) return

  const modeText = formatModeText(currentEffectPreset, currentSpeed)
  const headerText = currentTrackLabel
    ? `${currentIsPlaying ? '▶' : '⏸'} ${truncateLabel(currentTrackLabel)}`
    : 'Soundlex — Ожидание'

  const contextMenu = Menu.buildFromTemplate([
    {
      label: headerText,
      enabled: false
    },
    { type: 'separator' },
    {
      label: 'Открыть Soundlex',
      click: showMainWindow
    },
    {
      label: '⏮ Предыдущий трек',
      click: () => activeOptions?.onPrev()
    },
    {
      label: currentIsPlaying ? '⏸ Пауза' : '▶ Воспроизвести',
      click: () => activeOptions?.onTogglePlay()
    },
    {
      label: '⏭ Следующий трек',
      click: () => activeOptions?.onNext()
    },
    {
      label: '✨ Звуковой режим',
      submenu: [
        {
          label: 'Normal',
          type: 'radio',
          checked: currentEffectPreset === 'normal',
          click: () => activeOptions?.onSetEffectPreset('normal')
        },
        {
          label: 'Slowed + Reverb',
          type: 'radio',
          checked: currentEffectPreset === 'slowed',
          click: () => activeOptions?.onSetEffectPreset('slowed')
        },
        {
          label: 'Nightcore',
          type: 'radio',
          checked: currentEffectPreset === 'nightcore',
          click: () => activeOptions?.onSetEffectPreset('nightcore')
        }
      ]
    },
    { type: 'separator' },
    {
      label: '🌌 Полноэкранная заставка (Alt+S)',
      click: () => {
        activeOptions?.onOpenScreensaver()
      }
    },
    {
      label: 'Показать / Скрыть мини-виджет',
      click: () => activeOptions?.onToggleWidget()
    },
    { type: 'separator' },
    {
      label: 'Выход',
      click: () => activeOptions?.onQuit()
    }
  ])

  activeTray.setContextMenu(contextMenu)

  const tooltipLines = ['Soundlex']
  if (currentTrackLabel) {
    tooltipLines.push(`${currentIsPlaying ? '▶' : '⏸'} ${truncateLabel(currentTrackLabel, 56)}`)
    tooltipLines.push(`Режим: ${modeText}`)
  }
  activeTray.setToolTip(tooltipLines.join('\n'))
}

export function updateTrayState(
  isPlaying: boolean,
  trackLabel?: string,
  effectPreset: AudioEffectPreset = currentEffectPreset,
  speed: number = currentSpeed
): void {
  const nextLabel = trackLabel?.trim() ?? ''
  const changed =
    currentIsPlaying !== isPlaying ||
    currentTrackLabel !== nextLabel ||
    currentEffectPreset !== effectPreset ||
    Math.abs(currentSpeed - speed) > 0.005

  if (!changed) return
  currentIsPlaying = isPlaying
  currentTrackLabel = nextLabel
  currentEffectPreset = effectPreset
  currentSpeed = speed
  rebuildTrayMenu()
  syncTrayAnimation()
}

export function createAppTray(options: TrayOptions): Tray {
  activeOptions = options
  const frames = ensureIconFrames()
  const tray = new Tray(frames[0])
  activeTray = tray

  rebuildTrayMenu()
  syncTrayAnimation()
  tray.on('click', showMainWindow)
  tray.on('double-click', showMainWindow)

  return tray
}

export function destroyAppTray(): void {
  stopTrayAnimation()
  if (activeTray) {
    activeTray.destroy()
    activeTray = null
  }
}
