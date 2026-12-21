import { app } from 'electron'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import type { CreateTrackInput } from '@shared/types'

export const SUPPORTED_AUDIO_EXTENSIONS = new Set([
  '.mp3',
  '.flac',
  '.wav',
  '.m4a',
  '.ogg',
  '.aac',
  '.opus'
])

function getExtensionFromMime(mime?: string): string {
  if (!mime) return 'jpg'
  const lower = mime.toLowerCase()
  if (lower.includes('png')) return 'png'
  if (lower.includes('webp')) return 'webp'
  if (lower.includes('gif')) return 'gif'
  if (lower.includes('bmp')) return 'bmp'
  return 'jpg'
}

export function collectAudioFiles(inputPaths: string[]): string[] {
  const seen = new Set<string>()
  const collected: string[] = []

  const visit = (targetPath: string): void => {
    const normalized = path.resolve(path.normalize(targetPath))
    let stat: fs.Stats
    try {
      stat = fs.statSync(normalized)
    } catch {
      return
    }

    if (stat.isDirectory()) {
      let entries: fs.Dirent[]
      try {
        entries = fs.readdirSync(normalized, { withFileTypes: true })
      } catch {
        return
      }
      for (const entry of entries) {
        visit(path.join(normalized, entry.name))
      }
      return
    }

    if (!stat.isFile()) return
    const ext = path.extname(normalized).toLowerCase()
    if (!SUPPORTED_AUDIO_EXTENSIONS.has(ext)) return

    const key = process.platform === 'win32' ? normalized.toLowerCase() : normalized
    if (seen.has(key)) return
    seen.add(key)
    collected.push(normalized)
  }

  for (const inputPath of inputPaths) {
    if (typeof inputPath === 'string' && inputPath.trim().length > 0) {
      visit(inputPath)
    }
  }

  return collected
}

export async function extractTrackMetadata(filePath: string): Promise<CreateTrackInput> {
  const fallbackTitle = path.basename(filePath, path.extname(filePath))

  try {
    const { parseFile, selectCover } = await import('music-metadata')
    const metadata = await parseFile(filePath, { duration: true })

    let coverPath: string | null = null
    const cover = selectCover(metadata.common.picture)
    if (cover && cover.data && cover.data.length > 0) {
      const coversDir = path.join(app.getPath('userData'), 'covers')
      fs.mkdirSync(coversDir, { recursive: true })
      const hash = crypto.createHash('sha256').update(filePath).digest('hex').slice(0, 16)
      const ext = getExtensionFromMime(cover.format)
      const targetPath = path.join(coversDir, `${hash}.${ext}`)
      fs.writeFileSync(targetPath, Buffer.from(cover.data))
      coverPath = targetPath
    }

    return {
      title: metadata.common.title?.trim() || fallbackTitle,
      artist: metadata.common.artist?.trim() || 'Unknown Artist',
      album: metadata.common.album?.trim() || 'Unknown Album',
      duration: metadata.format.duration ?? 0,
      file_path: filePath,
      cover_path: coverPath,
      source_url: null
    }
  } catch (error) {
    console.warn(`Failed to parse metadata for "${filePath}":`, error)
    return {
      title: fallbackTitle,
      artist: 'Unknown Artist',
      album: 'Unknown Album',
      duration: 0,
      file_path: filePath,
      cover_path: null,
      source_url: null
    }
  }
}
