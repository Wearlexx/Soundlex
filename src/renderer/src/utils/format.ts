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
  return `media://local/?path=${encodeURIComponent(filePath)}`
}

export function getTrackAudioUrl(track: { file_path: string | null; source_url: string | null }): string | null {
  if (track.file_path) return toMediaUrl(track.file_path)
  if (track.source_url) return track.source_url
  return null
}
