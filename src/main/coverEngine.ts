import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import { parseFile, selectCover } from 'music-metadata'
import type {
  CoverHitSource,
  ResolvedCoverPayload,
  ResolveCoverRequest
} from '../shared/types'
import { cleanSearchKeywords } from './lyricsEngine'

const COVER_TIMEOUT_MS = 5000
const USER_AGENT = 'ZhushanyuPlayer/2.0'
const CACHE_EXTS = ['.jpg', '.png', '.webp'] as const
const LOCAL_SCAN_EXTS = ['.jpg', '.jpeg', '.png', '.webp']
const GENERIC_COVER_BASES = ['cover', 'folder', 'front', 'album']

export interface ImageMagicInfo {
  mime: 'image/jpeg' | 'image/png' | 'image/webp'
  ext: '.jpg' | '.png' | '.webp'
}

/**
 * Validates binary image payload by magic header bytes (ignoring 0-byte or corrupted payloads)
 * rather than blindly trusting ID3/FLAC MIME format tags.
 */
export function detectImageMagicInfo(data: Uint8Array | Buffer | null | undefined): ImageMagicInfo | null {
  if (!data || data.length < 12) return null
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data)

  // JPEG: FF D8
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    return { mime: 'image/jpeg', ext: '.jpg' }
  }
  // PNG: 89 50 4E 47
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { mime: 'image/png', ext: '.png' }
  }
  // WebP: RIFF .... WEBP
  if (
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return { mime: 'image/webp', ext: '.webp' }
  }

  return null
}

function getCoversCacheDir(): string {
  return path.join(app.getPath('userData'), 'covers-cache')
}

function getCoverCacheKey(filePath: string): string {
  return crypto.createHash('sha256').update(filePath.toLowerCase()).digest('hex').slice(0, 20)
}

export function buildLocalCoverUrl(cachedFilePath: string, versionStamp?: number): string {
  const stamp = versionStamp ?? Date.now()
  return `local-cover://cache/image?path=${encodeURIComponent(cachedFilePath)}&v=${stamp}`
}

async function findExistingCachedCover(key: string): Promise<{ path: string; mtimeMs: number } | null> {
  const dir = getCoversCacheDir()
  for (const ext of CACHE_EXTS) {
    const candidate = path.join(dir, `${key}${ext}`)
    try {
      const stat = await fs.promises.stat(candidate)
      if (stat.isFile() && stat.size >= 12) {
        return { path: candidate, mtimeMs: stat.mtimeMs }
      }
    } catch {
      // not found
    }
  }
  return null
}

export async function clearTrackCoverCache(filePath: string): Promise<void> {
  const key = getCoverCacheKey(filePath)
  const dir = getCoversCacheDir()
  for (const ext of CACHE_EXTS) {
    const candidate = path.join(dir, `${key}${ext}`)
    try {
      await fs.promises.unlink(candidate)
    } catch {
      // ignore missing
    }
  }
}

async function writeCoverBufferToCache(
  key: string,
  bytes: Buffer,
  ext: '.jpg' | '.png' | '.webp'
): Promise<string> {
  const dir = getCoversCacheDir()
  await fs.promises.mkdir(dir, { recursive: true })

  // Remove any stale extension variants for this track key
  for (const oldExt of CACHE_EXTS) {
    if (oldExt === ext) continue
    try {
      await fs.promises.unlink(path.join(dir, `${key}${oldExt}`))
    } catch {
      // ignore
    }
  }

  const target = path.join(dir, `${key}${ext}`)
  const tmp = `${target}.tmp`
  await fs.promises.writeFile(tmp, bytes)
  await fs.promises.rename(tmp, target)
  return target
}

/**
 * Tier 2: Hardened embedded picture extraction with magic-byte validation.
 */
async function extractEmbeddedCoverBytes(
  filePath: string
): Promise<{ bytes: Buffer; info: ImageMagicInfo } | null> {
  try {
    const metadata = await parseFile(filePath, { duration: false })
    const picture = selectCover(metadata.common.picture)
    if (!picture || !picture.data || picture.data.length === 0) return null
    const bytes = Buffer.from(picture.data)
    const info = detectImageMagicInfo(bytes)
    if (!info) return null
    return { bytes, info }
  } catch {
    return null
  }
}

/**
 * Tier 3: Scan same directory for <audioName>.(jpg|png|webp) or cover/folder/front/album.
 */
async function findSiblingExternalCover(
  audioFilePath: string
): Promise<{ bytes: Buffer; info: ImageMagicInfo } | null> {
  try {
    const dir = path.dirname(audioFilePath)
    const baseNameLower = path.basename(audioFilePath, path.extname(audioFilePath)).toLowerCase()
    const entries = await fs.promises.readdir(dir, { withFileTypes: true })
    const fileNames = entries.filter((e) => e.isFile()).map((e) => e.name)

    const candidates: string[] = []

    // 1. Exact same-name image first
    for (const name of fileNames) {
      const ext = path.extname(name).toLowerCase()
      if (!LOCAL_SCAN_EXTS.includes(ext)) continue
      const stem = path.basename(name, ext).toLowerCase()
      if (stem === baseNameLower) {
        candidates.push(name)
      }
    }

    // 2. Generic album cover filenames (cover / folder / front / album)
    for (const genericBase of GENERIC_COVER_BASES) {
      for (const name of fileNames) {
        const ext = path.extname(name).toLowerCase()
        if (!LOCAL_SCAN_EXTS.includes(ext)) continue
        const stem = path.basename(name, ext).toLowerCase()
        if (stem === genericBase && !candidates.includes(name)) {
          candidates.push(name)
        }
      }
    }

    for (const name of candidates) {
      const fullPath = path.join(dir, name)
      const bytes = await fs.promises.readFile(fullPath)
      const info = detectImageMagicInfo(bytes)
      if (info) {
        return { bytes, info }
      }
    }
  } catch {
    // ignore inaccessible directory
  }
  return null
}

async function fetchWithTimeout(url: string, init?: RequestInit): Promise<Response | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), COVER_TIMEOUT_MS)
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        'User-Agent': USER_AGENT,
        ...(init?.headers ?? {})
      }
    })
    return res
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

async function downloadValidImage(
  imageUrl: string,
  extraHeaders?: Record<string, string>
): Promise<{ bytes: Buffer; info: ImageMagicInfo } | null> {
  const res = await fetchWithTimeout(imageUrl, {
    headers: extraHeaders
  })
  if (!res || !res.ok) return null
  try {
    const arr = await res.arrayBuffer()
    const bytes = Buffer.from(arr)
    const info = detectImageMagicInfo(bytes)
    if (!info) return null
    return { bytes, info }
  } catch {
    return null
  }
}

interface ItunesSearchResult {
  results?: Array<{
    trackName?: string
    artistName?: string
    artworkUrl100?: string
  }>
}

/**
 * Tier 4.1: iTunes Search API -> upgrade artworkUrl100 to 600x600bb HD cover.
 */
async function fetchItunesHdCover(
  title: string,
  artist: string
): Promise<{ bytes: Buffer; info: ImageMagicInfo } | null> {
  const term = [title, artist].filter(Boolean).join(' ').trim()
  if (!term) return null

  const queryAndPick = async (url: string): Promise<string | null> => {
    const res = await fetchWithTimeout(url)
    if (!res || !res.ok) return null
    try {
      const json = (await res.json()) as ItunesSearchResult
      const list = json?.results
      if (!Array.isArray(list) || list.length === 0) return null

      const titleLower = title.toLowerCase()
      const artistLower = artist.toLowerCase()
      const best =
        list.find(
          (r) =>
            r.artworkUrl100 &&
            (!titleLower || (r.trackName || '').toLowerCase().includes(titleLower)) &&
            (!artistLower || (r.artistName || '').toLowerCase().includes(artistLower))
        ) ?? list.find((r) => Boolean(r.artworkUrl100))

      if (!best?.artworkUrl100) return null
      return best.artworkUrl100
        .replace(/100x100bb/i, '600x600bb')
        .replace(/100x100/i, '600x600')
    } catch {
      return null
    }
  }

  const cnUrl = `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=song&limit=5&country=CN`
  let hdUrl = await queryAndPick(cnUrl)
  if (!hdUrl) {
    const globalUrl = `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=song&limit=5`
    hdUrl = await queryAndPick(globalUrl)
  }
  if (!hdUrl) return null
  return await downloadValidImage(hdUrl)
}

interface NeteaseCoverSearchResponse {
  result?: {
    songs?: Array<{
      id?: number
      name?: string
      al?: { picUrl?: string }
      album?: { picUrl?: string }
    }>
  }
}

interface NeteaseSongDetailResponse {
  songs?: Array<{
    album?: { picUrl?: string }
  }>
}

/**
 * Tier 4.2: NetEase Cloud Music public search -> album.picUrl?param=600y600 fallback.
 */
async function fetchNeteaseHdCover(
  title: string,
  artist: string
): Promise<{ bytes: Buffer; info: ImageMagicInfo } | null> {
  const keyword = [title, artist].filter(Boolean).join(' ').trim()
  if (!keyword) return null

  const body = new URLSearchParams({
    s: keyword,
    type: '1',
    offset: '0',
    limit: '5'
  })

  const res = await fetchWithTimeout('https://music.163.com/api/search/get/web', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Referer: 'https://music.163.com/'
    },
    body: body.toString()
  })
  if (!res || !res.ok) return null

  try {
    const json = (await res.json()) as NeteaseCoverSearchResponse
    const songs = json?.result?.songs
    if (!Array.isArray(songs) || songs.length === 0) return null

    for (const song of songs.slice(0, 3)) {
      let picUrl = song.al?.picUrl || song.album?.picUrl
      if (!picUrl && song.id) {
        const detailRes = await fetchWithTimeout(
          `https://music.163.com/api/song/detail/?id=${song.id}&ids=${encodeURIComponent(`[${song.id}]`)}`,
          { headers: { Referer: 'https://music.163.com/' } }
        )
        if (detailRes && detailRes.ok) {
          const detailJson = (await detailRes.json()) as NeteaseSongDetailResponse
          picUrl = detailJson?.songs?.[0]?.album?.picUrl
        }
      }
      if (!picUrl) continue
      const hdUrl = picUrl.includes('?') ? picUrl : `${picUrl}?param=600y600`
      const img = await downloadValidImage(hdUrl, { Referer: 'https://music.163.com/' })
      if (img) return img
    }
  } catch {
    return null
  }
  return null
}

/**
 * Fast local-only cover lookup (Tiers 1-3) used synchronously during metadata inspection.
 */
export async function resolveFastLocalCover(
  filePath: string,
  embeddedPicture?: { data?: Uint8Array | Buffer } | null
): Promise<string | null> {
  const key = getCoverCacheKey(filePath)
  const cached = await findExistingCachedCover(key)
  if (cached) {
    return buildLocalCoverUrl(cached.path, cached.mtimeMs)
  }

  if (embeddedPicture?.data && embeddedPicture.data.length > 0) {
    const bytes = Buffer.from(embeddedPicture.data)
    const info = detectImageMagicInfo(bytes)
    if (info) {
      const saved = await writeCoverBufferToCache(key, bytes, info.ext)
      return buildLocalCoverUrl(saved)
    }
  }

  const sibling = await findSiblingExternalCover(filePath)
  if (sibling) {
    const saved = await writeCoverBufferToCache(key, sibling.bytes, sibling.info.ext)
    return buildLocalCoverUrl(saved)
  }

  return null
}

/**
 * Full 4-Tier Waterfall Cover Resolution Engine:
 * 1. covers-cache / manual cover
 * 2. Hardened embedded cover (magic-byte MIME verified, ignores 0-byte)
 * 3. Same-directory external image (<audioName> / cover / folder / front / album)
 * 4. Online HD completion (iTunes 600x600bb -> NetEase 600y600)
 */
export async function resolveTrackCover4Tier(
  req: ResolveCoverRequest
): Promise<ResolvedCoverPayload> {
  const key = getCoverCacheKey(req.filePath)
  const logTag = `${req.title} - ${req.artist}`

  if (req.forceRefresh) {
    await clearTrackCoverCache(req.filePath)
  } else {
    const cached = await findExistingCachedCover(key)
    if (cached) {
      console.log(`[Cover] Hit: cache | ${logTag}`)
      return {
        coverUrl: buildLocalCoverUrl(cached.path, cached.mtimeMs),
        source: 'cache'
      }
    }
  }

  const commit = async (
    source: CoverHitSource,
    bytes: Buffer,
    ext: '.jpg' | '.png' | '.webp'
  ): Promise<ResolvedCoverPayload> => {
    const savedPath = await writeCoverBufferToCache(key, bytes, ext)
    console.log(`[Cover] Hit: ${source} | ${logTag}`)
    return {
      coverUrl: buildLocalCoverUrl(savedPath),
      source
    }
  }

  // Tier 2: Hardened embedded picture (when forceRefresh skipped Tier 1 or not yet cached)
  const embedded = await extractEmbeddedCoverBytes(req.filePath)
  if (embedded) {
    return commit('embedded', embedded.bytes, embedded.info.ext)
  }

  // Tier 3: Same-directory external cover scan
  const sibling = await findSiblingExternalCover(req.filePath)
  if (sibling) {
    return commit('local-file', sibling.bytes, sibling.info.ext)
  }

  // Tier 4: Online HD cover completion
  const cleaned = cleanSearchKeywords(req.title, req.artist, req.fileName)

  const itunes = await fetchItunesHdCover(cleaned.title, cleaned.artist)
  if (itunes) {
    return commit('itunes', itunes.bytes, itunes.info.ext)
  }

  const netease = await fetchNeteaseHdCover(cleaned.title, cleaned.artist)
  if (netease) {
    return commit('netease', netease.bytes, netease.info.ext)
  }

  console.log(`[Cover] Miss: none | ${logTag}`)
  return { coverUrl: null, source: 'none' }
}

/**
 * Saves a user-selected or drag-and-dropped local image into covers-cache for a track.
 */
export async function saveManualCoverBytes(
  filePath: string,
  rawBytes: Uint8Array | Buffer
): Promise<ResolvedCoverPayload | null> {
  const bytes = Buffer.isBuffer(rawBytes) ? rawBytes : Buffer.from(rawBytes)
  const info = detectImageMagicInfo(bytes)
  if (!info) return null
  const key = getCoverCacheKey(filePath)
  const savedPath = await writeCoverBufferToCache(key, bytes, info.ext)
  console.log(`[Cover] Hit: manual | ${path.basename(filePath)}`)
  return {
    coverUrl: buildLocalCoverUrl(savedPath),
    source: 'manual'
  }
}
