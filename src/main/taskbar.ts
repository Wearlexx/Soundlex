import { nativeImage, type BrowserWindow } from 'electron'
import type { PlayerSyncState } from '@shared/types'

export interface TaskbarMediaCallbacks {
  onPrev: () => void
  onTogglePlay: () => void
  onNext: () => void
}

let cachedPlayOverlay: Electron.NativeImage | null = null
let cachedPauseOverlay: Electron.NativeImage | null = null
let cachedPrevBtn: Electron.NativeImage | null = null
let cachedPlayBtn: Electron.NativeImage | null = null
let cachedPauseBtn: Electron.NativeImage | null = null
let cachedNextBtn: Electron.NativeImage | null = null

let lastTitle = ''
let lastThumbarKey = ''
let lastOverlayKey = ''

function drawBitmap(
  size: number,
  drawPixel: (x: number, y: number) => [number, number, number, number]
): Electron.NativeImage {
  const buf = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = drawPixel(x, y)
      const idx = (y * size + x) * 4
      // BGRA order for nativeImage.createFromBitmap on Windows
      buf[idx] = b
      buf[idx + 1] = g
      buf[idx + 2] = r
      buf[idx + 3] = a
    }
  }
  return nativeImage.createFromBitmap(buf, { width: size, height: size })
}

function getOverlayIcon(playing: boolean): Electron.NativeImage {
  if (playing) {
    if (!cachedPlayOverlay) {
      cachedPlayOverlay = drawBitmap(16, (x, y) => {
        const dx = x - 7.5
        const dy = y - 7.5
        const dist = Math.hypot(dx, dy)
        if (dist > 7.4) return [0, 0, 0, 0]
        const edgeA = dist > 6.4 ? Math.round((7.4 - dist) * 255) : 255
        // Dark crisp play triangle inside emerald circle
        const inTri = x >= 5.5 && x <= 11.2 && Math.abs(dy) <= (11.2 - x) * 0.62
        if (inTri) return [8, 12, 16, edgeA]
        return [29, 185, 84, edgeA]
      })
    }
    return cachedPlayOverlay
  }

  if (!cachedPauseOverlay) {
    cachedPauseOverlay = drawBitmap(16, (x, y) => {
      const dx = x - 7.5
      const dy = y - 7.5
      const dist = Math.hypot(dx, dy)
      if (dist > 7.4) return [0, 0, 0, 0]
      const edgeA = dist > 6.4 ? Math.round((7.4 - dist) * 255) : 255
      const inBars = ((x >= 5 && x <= 6.7) || (x >= 8.3 && x <= 10)) && y >= 4.2 && y <= 10.8
      if (inBars) return [12, 12, 16, edgeA]
      return [245, 158, 11, edgeA]
    })
  }
  return cachedPauseOverlay
}

function getThumbarIcons(): {
  prev: Electron.NativeImage
  play: Electron.NativeImage
  pause: Electron.NativeImage
  next: Electron.NativeImage
} {
  if (!cachedPrevBtn) {
    cachedPrevBtn = drawBitmap(24, (x, y) => {
      const dy = Math.abs(y - 11.5)
      const inBar = x >= 5 && x <= 7.2 && dy <= 5.5
      const inTri = x >= 8 && x <= 17.5 && dy <= (x - 8) * 0.58
      if (inBar || inTri) return [242, 245, 250, 255]
      return [0, 0, 0, 0]
    })
  }
  if (!cachedNextBtn) {
    cachedNextBtn = drawBitmap(24, (x, y) => {
      const dy = Math.abs(y - 11.5)
      const inBar = x >= 16.8 && x <= 19 && dy <= 5.5
      const inTri = x >= 6.5 && x <= 16 && dy <= (16 - x) * 0.58
      if (inBar || inTri) return [242, 245, 250, 255]
      return [0, 0, 0, 0]
    })
  }
  if (!cachedPlayBtn) {
    cachedPlayBtn = drawBitmap(24, (x, y) => {
      const dy = Math.abs(y - 11.5)
      const inTri = x >= 7.5 && x <= 18 && dy <= (18 - x) * 0.62
      if (inTri) return [29, 185, 84, 255]
      return [0, 0, 0, 0]
    })
  }
  if (!cachedPauseBtn) {
    cachedPauseBtn = drawBitmap(24, (x, y) => {
      const dy = Math.abs(y - 11.5)
      const inBars = ((x >= 6.5 && x <= 9.8) || (x >= 13.8 && x <= 17.1)) && dy <= 6.2
      if (inBars) return [56, 189, 248, 255]
      return [0, 0, 0, 0]
    })
  }
  return { prev: cachedPrevBtn, play: cachedPlayBtn, pause: cachedPauseBtn, next: cachedNextBtn }
}

function formatModeSuffix(state: PlayerSyncState): string {
  const effect = state.audioEffect
  if (!effect || effect.preset === 'normal') return ''
  if (effect.preset === 'slowed') return ' [Slowed]'
  if (effect.preset === 'nightcore') return ' [Nightcore]'
  return ` [${effect.speed.toFixed(2)}x]`
}

export function updateWindowTaskbarState(
  mainWin: BrowserWindow | null,
  state: PlayerSyncState,
  callbacks: TaskbarMediaCallbacks
): void {
  if (!mainWin || mainWin.isDestroyed()) return

  const hasTrack = Boolean(state.track)
  const isPlaying = Boolean(state.isPlaying && hasTrack)

  // Live Task Manager / Alt+Tab title
  const nextTitle = state.track
    ? `${isPlaying ? '▶' : '⏸'} ${state.track.artist} — ${state.track.title}${formatModeSuffix(state)} • Soundlex`
    : 'Soundlex'
  if (nextTitle !== lastTitle) {
    lastTitle = nextTitle
    try {
      mainWin.setTitle(nextTitle)
    } catch {
      // Ignore
    }
  }

  if (process.platform !== 'win32') return

  // Taskbar progress indicator
  try {
    if (!hasTrack || !Number.isFinite(state.duration) || state.duration <= 0) {
      mainWin.setProgressBar(-1)
    } else {
      const pct = Math.max(0.01, Math.min(1, state.currentTime / state.duration))
      mainWin.setProgressBar(pct, { mode: isPlaying ? 'normal' : 'paused' })
    }
  } catch {
    // Ignore platform errors
  }

  // Taskbar overlay badge (emerald play / amber pause)
  const overlayKey = hasTrack ? (isPlaying ? 'play' : 'pause') : 'none'
  if (overlayKey !== lastOverlayKey) {
    lastOverlayKey = overlayKey
    try {
      if (overlayKey === 'none') {
        mainWin.setOverlayIcon(null, '')
      } else if (overlayKey === 'play') {
        mainWin.setOverlayIcon(getOverlayIcon(true), 'Воспроизведение')
      } else {
        mainWin.setOverlayIcon(getOverlayIcon(false), 'Пауза')
      }
    } catch {
      // Ignore overlay errors
    }
  }

  // Thumbnail toolbar buttons (Prev / Play-Pause / Next)
  const thumbarKey = hasTrack ? (isPlaying ? 'playing' : 'paused') : 'idle'
  if (thumbarKey !== lastThumbarKey) {
    lastThumbarKey = thumbarKey
    try {
      const icons = getThumbarIcons()
      const flags = hasTrack ? [] : (['disabled'] as Electron.ThumbarButton['flags'])
      mainWin.setThumbarButtons([
        {
          tooltip: 'Предыдущий трек',
          icon: icons.prev,
          flags,
          click: () => callbacks.onPrev()
        },
        {
          tooltip: isPlaying ? 'Пауза' : 'Воспроизвести',
          icon: isPlaying ? icons.pause : icons.play,
          flags,
          click: () => callbacks.onTogglePlay()
        },
        {
          tooltip: 'Следующий трек',
          icon: icons.next,
          flags,
          click: () => callbacks.onNext()
        }
      ])
    } catch {
      // Ignore if window isn't ready yet
    }
  }
}
