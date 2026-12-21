import { Menu, Tray, nativeImage, type BrowserWindow } from 'electron'

export interface TrayOptions {
  getMainWindow: () => BrowserWindow | null
  onTogglePlay: () => void
  onOpenScreensaver: () => void
  onToggleWidget: () => void
  onQuit: () => void
}

let activeTray: Tray | null = null
let activeOptions: TrayOptions | null = null
let currentIsPlaying = false
let currentTrackLabel = ''

function createTrayIcon(): Electron.NativeImage {
  const size = 32
  const buffer = Buffer.alloc(size * size * 4)

  const cx = (size - 1) / 2
  const cy = (size - 1) / 2
  const radius = size / 2 - 1

  // Waveform bar specs (xRange, halfHeight, accent)
  const bars = [
    { xMin: 7, xMax: 9, halfH: 4, blue: false },
    { xMin: 11, xMax: 13, halfH: 8, blue: false },
    { xMin: 15, xMax: 17, halfH: 10, blue: true },
    { xMin: 19, xMax: 21, halfH: 7, blue: true },
    { xMin: 23, xMax: 25, halfH: 4, blue: true }
  ]

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4
      const dx = x - cx
      const dy = y - cy
      const dist = Math.sqrt(dx * dx + dy * dy)

      if (dist <= radius) {
        // Dark obsidian disc background (#121218) in BGRA
        let b = 24
        let g = 18
        let r = 18
        let a = 255

        if (dist > radius - 1) {
          a = Math.round(Math.max(0, Math.min(1, radius - dist + 1)) * 255)
        }

        if (dist >= radius - 2 && dist <= radius - 1) {
          r = 44
          g = 48
          b = 62
        }

        for (const bar of bars) {
          if (x >= bar.xMin && x <= bar.xMax && Math.abs(dy) <= bar.halfH) {
            if (bar.blue) {
              // Electric sky blue #38BDF8 (BGRA)
              b = 248
              g = 189
              r = 56
            } else {
              // Spotify green #1DB954 (BGRA)
              b = 84
              g = 185
              r = 29
            }
            break
          }
        }

        buffer[idx] = b
        buffer[idx + 1] = g
        buffer[idx + 2] = r
        buffer[idx + 3] = a
      } else {
        buffer[idx] = 0
        buffer[idx + 1] = 0
        buffer[idx + 2] = 0
        buffer[idx + 3] = 0
      }
    }
  }

  return nativeImage.createFromBitmap(buffer, { width: size, height: size })
}

function showMainWindow(): void {
  const win = activeOptions?.getMainWindow()
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

function rebuildTrayMenu(): void {
  if (!activeTray || !activeOptions) return

  const playPauseLabel = currentIsPlaying ? 'Пауза' : 'Плей'

  const contextMenu = Menu.buildFromTemplate([
    {
      label: 'Открыть плеер',
      click: showMainWindow
    },
    {
      label: playPauseLabel,
      click: () => activeOptions?.onTogglePlay()
    },
    {
      label: 'Режим заставки',
      click: () => {
        showMainWindow()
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
  activeTray.setToolTip(currentTrackLabel ? `SoundWave — ${currentTrackLabel}` : 'SoundWave')
}

export function updateTrayState(isPlaying: boolean, trackLabel?: string): void {
  const nextLabel = trackLabel?.trim() ?? ''
  if (currentIsPlaying === isPlaying && currentTrackLabel === nextLabel) return
  currentIsPlaying = isPlaying
  currentTrackLabel = nextLabel
  rebuildTrayMenu()
}

export function createAppTray(options: TrayOptions): Tray {
  activeOptions = options
  const icon = createTrayIcon()
  const tray = new Tray(icon)
  activeTray = tray

  rebuildTrayMenu()
  tray.on('click', showMainWindow)
  tray.on('double-click', showMainWindow)

  return tray
}
