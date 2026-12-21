import { Menu, Tray, nativeImage, type BrowserWindow } from 'electron'

function createTrayIcon(): Electron.NativeImage {
  const size = 32
  const buffer = Buffer.alloc(size * size * 4)

  const cx = (size - 1) / 2
  const cy = (size - 1) / 2
  const radius = size / 2 - 1

  // Waveform bar specs (xRange, halfHeight, isOrange)
  const bars = [
    { xMin: 7, xMax: 9, halfH: 4, orange: true },
    { xMin: 11, xMax: 13, halfH: 8, orange: true },
    { xMin: 15, xMax: 17, halfH: 10, orange: false },
    { xMin: 19, xMax: 21, halfH: 7, orange: false },
    { xMin: 23, xMax: 25, halfH: 4, orange: false }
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

        // Anti-aliased outer edge
        if (dist > radius - 1) {
          a = Math.round(Math.max(0, Math.min(1, radius - dist + 1)) * 255)
        }

        // Subtle rim ring
        if (dist >= radius - 2 && dist <= radius - 1) {
          r = 44
          g = 44
          b = 54
        }

        // Waveform bars
        for (const bar of bars) {
          if (x >= bar.xMin && x <= bar.xMax && Math.abs(dy) <= bar.halfH) {
            if (bar.orange) {
              // SoundCloud orange #FF5500 (BGRA)
              b = 0
              g = 85
              r = 255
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

export function createAppTray(
  getWindow: () => BrowserWindow | null,
  onQuit: () => void
): Tray {
  const icon = createTrayIcon()
  const tray = new Tray(icon)
  tray.setToolTip('SoundWave')

  const showMainWindow = (): void => {
    const win = getWindow()
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  }

  const contextMenu = Menu.buildFromTemplate([
    {
      label: 'Открыть SoundWave',
      click: showMainWindow
    },
    { type: 'separator' },
    {
      label: 'Выйти',
      click: onQuit
    }
  ])

  tray.setContextMenu(contextMenu)
  tray.on('click', showMainWindow)
  tray.on('double-click', showMainWindow)

  return tray
}
