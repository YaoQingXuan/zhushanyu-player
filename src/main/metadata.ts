import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { parseFile, selectCover, TimestampFormat, type ILyricsTag } from 'music-metadata'
import {
  SUPPORTED_AUDIO_EXTENSIONS,
  type ScanProgressPayload,
  type TrackItem,
  type TrackMetadataDetail
} from '../shared/types'
import { cleanSearchKeywords, readSiblingLrcFile } from './lyricsEngine'

const SUPPORTED_EXT_SET = new Set<string>(SUPPORTED_AUDIO_EXTENSIONS)

export function createTrackId(filePath: string): string {
  const normalized = path.normalize(filePath).toLowerCase()
  return crypto.createHash('sha1').update(normalized).digest('hex').slice(0, 16)
}

function formatMsToLrcTimestamp(ms: number): string {
  const safeMs = Math.max(0, Math.round(ms))
  const totalSeconds = Math.floor(safeMs / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  const millis = safeMs % 1000
  return `[${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}]`
}

/**
 * Safely extracts embedded lyrics from `music-metadata` `common.lyrics` (supporting both
 * legacy `string[]` and modern `ILyricsTag[]` with `text` / `syncText`) plus native tag fallback.
 */
export function extractEmbeddedLyricsFromMetadata(
  commonLyrics: unknown,
  nativeTags?: Record<string, Array<{ id: string; value: unknown }>>
): string | null {
  let plainFallback: string | null = null

  if (Array.isArray(commonLyrics)) {
    for (const item of commonLyrics as Array<string | Partial<ILyricsTag> | null | undefined>) {
      if (!item) continue

      if (typeof item === 'string') {
        const trimmed = item.trim()
        if (!trimmed) continue
        if (/\[\d{1,3}:\d{1,2}/.test(trimmed)) {
          return trimmed
        }
        if (!plainFallback) plainFallback = trimmed
        continue
      }

      if (typeof item === 'object') {
        // 1. Check synchronized ID3v2 SYLT `syncText` array
        if (Array.isArray(item.syncText) && item.syncText.length > 0) {
          const isMillis =
            item.timeStampFormat === undefined ||
            item.timeStampFormat === TimestampFormat.milliseconds
          if (isMillis) {
            const lines: string[] = []
            for (const entry of item.syncText) {
              if (!entry || typeof entry.text !== 'string') continue
              const cleanText = entry.text.replace(/\r?\n/g, ' ').trim()
              if (!cleanText && lines.length === 0) continue
              if (typeof entry.timestamp === 'number' && Number.isFinite(entry.timestamp)) {
                lines.push(`${formatMsToLrcTimestamp(entry.timestamp)}${cleanText}`)
              } else if (cleanText) {
                lines.push(cleanText)
              }
            }
            if (lines.length > 0) {
              return lines.join('\n')
            }
          }
        }

        // 2. Check `text` field (often holds LRC or plain USLT/Vorbis lyrics)
        if (typeof item.text === 'string' && item.text.trim().length > 0) {
          const trimmed = item.text.trim()
          if (/\[\d{1,3}:\d{1,2}/.test(trimmed)) {
            return trimmed
          }
          if (!plainFallback) plainFallback = trimmed
        }
      }
    }
  }

  // Fallback inspection of native Vorbis / iTunes / ID3 tags if not mapped into common.lyrics
  if (nativeTags && typeof nativeTags === 'object') {
    const lyricTagIds = new Set(['lyrics', 'unsyncedlyrics', '©lyr', 'uslt', 'sylt'])
    for (const tagList of Object.values(nativeTags)) {
      if (!Array.isArray(tagList)) continue
      for (const tag of tagList) {
        if (!tag?.id || !lyricTagIds.has(tag.id.toLowerCase())) continue
        const val = tag.value
        if (typeof val === 'string' && val.trim()) {
          const trimmed = val.trim()
          if (/\[\d{1,3}:\d{1,2}/.test(trimmed)) return trimmed
          if (!plainFallback) plainFallback = trimmed
        } else if (
          val &&
          typeof val === 'object' &&
          typeof (val as { text?: unknown }).text === 'string'
        ) {
          const trimmed = ((val as { text: string }).text || '').trim()
          if (trimmed) {
            if (/\[\d{1,3}:\d{1,2}/.test(trimmed)) return trimmed
            if (!plainFallback) plainFallback = trimmed
          }
        }
      }
    }
  }

  return plainFallback
}

/**
 * Full metadata + embedded cover DataURL + embedded lyrics + sibling .lrc parser for IPC.
 */
export async function parseAudioTrackDetail(filePath: string): Promise<TrackMetadataDetail> {
  const fileName = path.basename(filePath)
  const inferred = cleanSearchKeywords('', '', fileName)

  let title = inferred.title
  let artist = inferred.artist || '未知歌手'
  let album = '未知专辑'
  let duration = 0
  let bpm: number | null = null
  let genre: string[] = []
  let coverDataUrl: string | null = null
  let embeddedLyrics: string | null = null

  try {
    const metadata = await parseFile(filePath, {
      duration: true
    })

    if (metadata.common.title?.trim()) {
      title = metadata.common.title.trim()
    }
    if (metadata.common.artists && metadata.common.artists.length > 0) {
      artist = metadata.common.artists.join(' / ').trim()
    } else if (metadata.common.artist?.trim()) {
      artist = metadata.common.artist.trim()
    }
    if (metadata.common.album?.trim()) {
      album = metadata.common.album.trim()
    }
    if (typeof metadata.format.duration === 'number' && Number.isFinite(metadata.format.duration)) {
      duration = metadata.format.duration
    }
    if (typeof metadata.common.bpm === 'number' && Number.isFinite(metadata.common.bpm) && metadata.common.bpm > 0) {
      bpm = Math.round(metadata.common.bpm)
    }
    if (Array.isArray(metadata.common.genre) && metadata.common.genre.length > 0) {
      genre = metadata.common.genre.map((g) => g.trim()).filter(Boolean)
    }

    const cover = selectCover(metadata.common.picture)
    if (cover && cover.data && cover.data.length > 0) {
      const mime = cover.format?.startsWith('image/') ? cover.format : 'image/jpeg'
      const base64 = Buffer.from(cover.data).toString('base64')
      coverDataUrl = `data:${mime};base64,${base64}`
    }

    embeddedLyrics = extractEmbeddedLyricsFromMetadata(metadata.common.lyrics, metadata.native)
  } catch (err) {
    console.warn(`[Metadata] Failed to parse tags for ${filePath}:`, err)
  }

  const localLrc = await readSiblingLrcFile(filePath)

  return {
    title,
    artist,
    album,
    duration,
    bpm,
    genre,
    coverDataUrl,
    localLrc,
    embeddedLyrics
  }
}

/**
 * Lightweight metadata parser used during recursive folder scanning.
 */
async function parseTrackItemSummary(filePath: string): Promise<TrackItem> {
  const ext = path.extname(filePath).toLowerCase()
  const fileName = path.basename(filePath)
  const inferred = cleanSearchKeywords('', '', fileName)

  let title = inferred.title
  let artist = inferred.artist || '未知歌手'
  let album = '未知专辑'
  let duration = 0

  try {
    const metadata = await parseFile(filePath, {
      duration: true,
      skipCovers: true,
      skipPostHeaders: true
    })

    if (metadata.common.title?.trim()) {
      title = metadata.common.title.trim()
    }
    if (metadata.common.artists && metadata.common.artists.length > 0) {
      artist = metadata.common.artists.join(' / ').trim()
    } else if (metadata.common.artist?.trim()) {
      artist = metadata.common.artist.trim()
    }
    if (metadata.common.album?.trim()) {
      album = metadata.common.album.trim()
    }
    if (typeof metadata.format.duration === 'number' && Number.isFinite(metadata.format.duration)) {
      duration = metadata.format.duration
    }
  } catch {
    // Fallback to filename-inferred summary
  }

  return {
    id: createTrackId(filePath),
    filePath: path.normalize(filePath),
    fileName,
    title,
    artist,
    album,
    duration,
    format: ext.replace('.', '').toUpperCase()
  }
}

async function collectAudioFilesRecursively(rootDir: string): Promise<string[]> {
  const results: string[] = []
  const stack: string[] = [rootDir]

  while (stack.length > 0) {
    const currentDir = stack.pop()!
    let entries: fs.Dirent[]
    try {
      entries = await fs.promises.readdir(currentDir, { withFileTypes: true })
    } catch {
      continue
    }

    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      const fullPath = path.join(currentDir, entry.name)
      if (entry.isDirectory()) {
        stack.push(fullPath)
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase()
        if (SUPPORTED_EXT_SET.has(ext)) {
          results.push(fullPath)
        }
      }
    }
  }

  return results.sort((a, b) => a.localeCompare(b, 'zh-CN'))
}

export async function scanFoldersForTracks(
  folders: string[],
  onProgress?: (progress: ScanProgressPayload) => void
): Promise<TrackItem[]> {
  const uniqueFiles = new Map<string, string>()

  for (const folder of folders) {
    const files = await collectAudioFilesRecursively(folder)
    for (const file of files) {
      const normalized = path.normalize(file)
      uniqueFiles.set(normalized.toLowerCase(), normalized)
    }
  }

  const allFiles = Array.from(uniqueFiles.values())
  const total = allFiles.length
  if (total === 0) return []

  const tracks: TrackItem[] = new Array(total)
  let nextIndex = 0
  let scannedCount = 0
  const concurrency = Math.min(6, total)

  const worker = async (): Promise<void> => {
    while (true) {
      const idx = nextIndex++
      if (idx >= total) break
      const targetPath = allFiles[idx]
      tracks[idx] = await parseTrackItemSummary(targetPath)
      scannedCount++
      onProgress?.({
        scanned: scannedCount,
        total,
        currentFile: path.basename(targetPath)
      })
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()))
  return tracks
}
