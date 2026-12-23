export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00'
  const total = Math.floor(seconds)
  const hours = Math.floor(total / 3600)
  const mins = Math.floor((total % 3600) / 60)
  const secs = total % 60
  if (hours > 0) {
    return `${hours}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`
  }
  return `${mins}:${secs.toString().padStart(2, '0')}`
}

export function formatTotalDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0 мин'
  const totalMins = Math.floor(seconds / 60)
  const hours = Math.floor(totalMins / 60)
  const mins = totalMins % 60
  if (hours > 0) {
    return `${hours} ч ${mins} мин`
  }
  return `${Math.max(1, totalMins)} мин`
}

export function toMediaUrl(filePath: string | null | undefined): string | null {
  if (!filePath) return null
  if (filePath.startsWith('http://') || filePath.startsWith('https://')) {
    return filePath
  }
  return `media://local/?path=${encodeURIComponent(filePath)}`
}

export function getTrackAudioUrl(track: { file_path: string | null; source_url: string | null }): string | null {
  if (track.file_path) return toMediaUrl(track.file_path)
  if (track.source_url) return track.source_url
  return null
}

const GENERIC_ALBUM_LABELS = new Set([
  'unknown album',
  'youtube',
  'youtube playlist',
  'soundcloud',
  'soundcloud set',
  'soundcloud playlist',
  'apple music',
  'vk музыка',
  'яндекс музыка',
  'онлайн-поток'
])

export function getTrackContextLabel(
  track: { album?: string | null; file_path?: string | null; source_url?: string | null } | null | undefined,
  queueLabel?: string | null
): string {
  if (queueLabel && queueLabel.trim()) return queueLabel.trim()
  const album = track?.album?.trim()
  if (album && !GENERIC_ALBUM_LABELS.has(album.toLowerCase())) {
    return album
  }
  return track ? 'Все треки' : 'Soundlex'
}

export function getTrackSourceLabel(
  track: { file_path?: string | null; source_url?: string | null } | null | undefined
): string {
  if (!track) return 'Soundlex'
  const src = (track.source_url ?? '').toLowerCase()
  if (src.includes('music.youtube.com')) return 'YouTube Music'
  if (src.includes('youtube.com') || src.includes('youtu.be')) return 'YouTube'
  if (src.includes('soundcloud.com')) return 'SoundCloud'
  if (src.includes('open.spotify.com') || src.includes('spotify:')) return 'Spotify'
  if (src.includes('music.apple.com') || src.includes('applemusic://')) return 'Apple Music'
  if (src.includes('vk.com') || src.includes('vk.ru') || src.includes('vk://')) return 'VK Музыка'
  if (src.includes('music.yandex.') || src.includes('yandex://') || src.includes('ym://')) return 'Яндекс Музыка'
  if (track.file_path) return 'Локальный файл'
  return 'Soundlex'
}

const RU_WEEKDAYS = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб']
const RU_MONTHS = [
  'янв.',
  'фев.',
  'мар.',
  'апр.',
  'мая',
  'июн.',
  'июл.',
  'авг.',
  'сен.',
  'окт.',
  'ноя.',
  'дек.'
]

export function formatRussianDate(date: Date): string {
  const weekday = RU_WEEKDAYS[date.getDay()] ?? ''
  const day = date.getDate()
  const month = RU_MONTHS[date.getMonth()] ?? ''
  return `${weekday}, ${day} ${month}`
}

export function formatClockTime(date: Date): string {
  const hours = date.getHours().toString().padStart(2, '0')
  const minutes = date.getMinutes().toString().padStart(2, '0')
  return `${hours}:${minutes}`
}
