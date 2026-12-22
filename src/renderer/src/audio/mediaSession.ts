import type { Track } from '@shared/types'
import { toMediaUrl } from '@renderer/utils/format'

export interface MediaSessionHandlers {
  onPlay: () => void
  onPause: () => void
  onNextTrack: () => void
  onPreviousTrack: () => void
  onSeekTo?: (seekTime: number) => void
  onSeekBackward?: (offset: number) => void
  onSeekForward?: (offset: number) => void
}

const FALLBACK_ARTWORK_SVG =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
      <defs>
        <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#FF5500"/>
          <stop offset="100%" stop-color="#1DB954"/>
        </linearGradient>
      </defs>
      <rect width="512" height="512" rx="96" fill="#101016"/>
      <rect x="36" y="36" width="440" height="440" rx="80" fill="url(#g)" fill-opacity="0.22"/>
      <rect x="132" y="216" width="32" height="80" rx="16" fill="#FF5500"/>
      <rect x="186" y="156" width="32" height="200" rx="16" fill="#FF7724"/>
      <rect x="240" y="116" width="32" height="280" rx="16" fill="#1DB954"/>
      <rect x="294" y="166" width="32" height="180" rx="16" fill="#22C95D"/>
      <rect x="348" y="216" width="32" height="80" rx="16" fill="#1DB954"/>
    </svg>`
  )

function hasMediaSession(): boolean {
  return typeof navigator !== 'undefined' && 'mediaSession' in navigator && !!navigator.mediaSession
}

function safeSetActionHandler(
  action: MediaSessionAction,
  handler: MediaSessionActionHandler | null
): void {
  if (!hasMediaSession()) return
  try {
    navigator.mediaSession.setActionHandler(action, handler)
  } catch {
    // Action not supported on this platform
  }
}

export function initMediaSession(handlers: MediaSessionHandlers): void {
  if (!hasMediaSession()) return

  safeSetActionHandler('play', () => handlers.onPlay())
  safeSetActionHandler('pause', () => handlers.onPause())
  safeSetActionHandler('nexttrack', () => handlers.onNextTrack())
  safeSetActionHandler('previoustrack', () => handlers.onPreviousTrack())

  if (handlers.onSeekTo) {
    const seekTo = handlers.onSeekTo
    safeSetActionHandler('seekto', (details) => {
      if (typeof details.seekTime === 'number' && Number.isFinite(details.seekTime)) {
        seekTo(details.seekTime)
      }
    })
  }

  if (handlers.onSeekBackward) {
    const seekBackward = handlers.onSeekBackward
    safeSetActionHandler('seekbackward', (details) => {
      seekBackward(details.seekOffset ?? 10)
    })
  }

  if (handlers.onSeekForward) {
    const seekForward = handlers.onSeekForward
    safeSetActionHandler('seekforward', (details) => {
      seekForward(details.seekOffset ?? 10)
    })
  }
}

export function updateMediaSessionMetadata(track: Track | null): void {
  if (!hasMediaSession() || typeof MediaMetadata === 'undefined') return

  if (!track) {
    try {
      navigator.mediaSession.metadata = null
    } catch {
      // Ignore
    }
    return
  }

  const coverUrl = toMediaUrl(track.cover_path) ?? FALLBACK_ARTWORK_SVG

  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist,
      album: track.album,
      artwork: [
        { src: coverUrl, sizes: '256x256', type: coverUrl.startsWith('data:') ? 'image/svg+xml' : 'image/jpeg' },
        { src: coverUrl, sizes: '512x512', type: coverUrl.startsWith('data:') ? 'image/svg+xml' : 'image/jpeg' }
      ]
    })
  } catch {
    // Ignore metadata creation errors
  }
}

export function updateMediaSessionPlaybackState(state: MediaSessionPlaybackState): void {
  if (!hasMediaSession()) return
  try {
    navigator.mediaSession.playbackState = state
  } catch {
    // Ignore
  }
}

export function updateMediaSessionPosition(
  duration: number,
  position: number,
  playbackRate = 1
): void {
  if (!hasMediaSession()) return
  if (typeof navigator.mediaSession.setPositionState !== 'function') return
  if (!Number.isFinite(duration) || duration <= 0) return
  if (!Number.isFinite(position) || position < 0 || position > duration) return

  const safeRate =
    Number.isFinite(playbackRate) && playbackRate > 0
      ? Math.max(0.5, Math.min(2, playbackRate))
      : 1

  try {
    navigator.mediaSession.setPositionState({
      duration,
      playbackRate: safeRate,
      position
    })
  } catch {
    // Ignore
  }
}
