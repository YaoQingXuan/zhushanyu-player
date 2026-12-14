import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import type {
  ApplyManualLyricsPayload,
  LyricsHitSource,
  LyricsSearchCandidate,
  ManualLyricsSearchQuery,
  ResolvedLyricsPayload,
  ResolveLyricsRequest,
  UpdateLyricsOffsetPayload,
  UpdateLyricsSwapPayload
} from '../shared/types'

const USER_AGENT = 'AetherPlayer/1.0'
const REQUEST_TIMEOUT_MS = 6000
const LYRICS_CACHE_VERSION = 2

interface LyricsCacheFile {
  version: 2
  trackId: string
  filePath: string
  title: string
  artist: string
  rawLyrics: string | null
  offsetSeconds: number
  manualInstrumental: boolean
  swapBilingual: boolean
  originSource: LyricsHitSource
  updatedAt: number
}

function getLyricsCacheDir(): string {
  return path.join(app.getPath('userData'), 'lyrics-cache')
}

function getCacheFilePath(trackId: string): string {
  const safeKey = trackId.replace(/[^a-zA-Z0-9_-]/g, '') || 'default'
  return path.join(getLyricsCacheDir(), `${safeKey}.json`)
}

/**
 * Decodes local .lrc Buffer strictly trying UTF-8 (fatal: true) first,
 * falling back to GB18030 (covering GBK/GB2312 Chinese encodings) and UTF-16 BOMs.
 */
export function decodeLrcBufferWithFallback(buf: Buffer | Uint8Array): string {
  const bytes = Buffer.isBuffer(buf) ? buf : Buffer.from(buf)
  if (bytes.length === 0) return ''

  // Handle UTF-16 BOMs if exported from Windows Notepad
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2))
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2))
  }

  // Strip UTF-8 BOM if present
  const slice =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
      ? bytes.subarray(3)
      : bytes

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(slice)
  } catch {
    try {
      return new TextDecoder('gb18030').decode(slice)
    } catch {
      return slice.toString('utf-8')
    }
  }
}

export async function readSiblingLrcFile(audioFilePath: string): Promise<string | null> {
  const dir = path.dirname(audioFilePath)
  const ext = path.extname(audioFilePath)
  const baseName = path.basename(audioFilePath, ext)
  const directCandidate = path.join(dir, `${baseName}.lrc`)

  try {
    const buf = await fs.promises.readFile(directCandidate)
    const content = decodeLrcBufferWithFallback(buf).trim()
    return content.length > 0 ? content : null
  } catch {
    try {
      const entries = await fs.promises.readdir(dir)
      const targetLower = `${baseName.toLowerCase()}.lrc`
      const matched = entries.find((entry) => entry.toLowerCase() === targetLower)
      if (!matched) return null
      const buf = await fs.promises.readFile(path.join(dir, matched))
      const content = decodeLrcBufferWithFallback(buf).trim()
      return content.length > 0 ? content : null
    } catch {
      return null
    }
  }
}

// Noise cleaning regex patterns for smart online search
const PLATFORM_SUFFIX_RE =
  /\s*[-_–—]\s*(?:网易云(?:音乐)?|QQ音乐|酷狗(?:音乐)?|酷我(?:音乐)?|咪咕(?:音乐)?|虾米(?:音乐)?|千千静听|Apple\s*Music|Spotify|YouTube|Official(?:\s*(?:Audio|Video|MV|Lyric\s*Video))?)\s*$/gi

const BRACKET_QUALITY_NOISE_RE =
  /\s*[\[(（【「]\s*(?:FLAC|WAV|MP3|M4A|OGG|AAC|APE|ALAC|DSD|Hi-?Res|24\s*bit|16\s*bit|\d{2,3}(?:\.\d)?\s*kHz|320\s*k(?:bps)?|无损|高品质|超品|母带|SQ|HQ|HR|Remaster(?:ed)?(?:\s*\d{4})?|Master(?:ed)?)\s*[\])）】」]/gi

const BRACKET_VERSION_NOISE_RE =
  /\s*[\[(（【「]\s*(?:Live(?:\s+[^)\]）】」]*)?|现场(?:版)?|演唱会(?:版)?|伴奏(?:版)?|纯音乐|Instrumental|Off\s*Vocal|Karaoke|Backing\s*Track|Acoustic(?:\s*Version)?|Demo|Radio\s*Edit|Explicit|Clean|Deluxe(?:\s*Edition)?|Bonus\s*Track|OST|电影[^)\]）】」]*|电视剧[^)\]）】」]*|网剧[^)\]）】」]*|动画[^)\]）】」]*|游戏[^)\]）】」]*|(?:feat|ft|featuring)\.?\s+[^)\]）】」]+)\s*[\])）】」]/gi

const INLINE_FEAT_RE = /\s+(?:feat|ft|featuring)\.?\s+.+$/i
const LEADING_TRACK_NUM_RE = /^\s*\d{1,3}\s*(?:[._\-–—]|\s+)\s*(?=\S)/

function stripTrackNoise(raw: string): string {
  return raw
    .replace(PLATFORM_SUFFIX_RE, '')
    .replace(BRACKET_QUALITY_NOISE_RE, '')
    .replace(BRACKET_VERSION_NOISE_RE, '')
    .replace(INLINE_FEAT_RE, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

/**
 * Cleans title & artist keywords before online lyrics lookup, automatically splitting
 * "Artist - Title" from filename/title when artist tag is missing.
 */
export function cleanSearchKeywords(
  rawTitle: string,
  rawArtist: string,
  fileName?: string
): { title: string; artist: string } {
  const baseFromFile = fileName
    ? path.basename(fileName, path.extname(fileName))
    : rawTitle

  let workingTitle = stripTrackNoise(rawTitle || baseFromFile)
  let workingArtist =
    rawArtist && rawArtist.trim() !== '未知歌手' && rawArtist.trim().toLowerCase() !== 'unknown artist'
      ? rawArtist.trim()
      : ''

  // Strip leading track numbers like "01. 晴天" or "02 - 夜曲"
  workingTitle = workingTitle.replace(LEADING_TRACK_NUM_RE, '').trim()

  // If artist is missing, attempt "Artist - Title" extraction from cleaned filename or title
  if (!workingArtist) {
    const cleanedFileBase = stripTrackNoise(baseFromFile).replace(LEADING_TRACK_NUM_RE, '').trim()
    const hyphenSource = cleanedFileBase.includes(' - ') ? cleanedFileBase : workingTitle
    const match = /^(.+?)\s+-\s+(.+)$/.exec(hyphenSource)
    if (match) {
      workingArtist = match[1].trim()
      workingTitle = match[2].trim()
    }
  } else if (workingTitle.toLowerCase().startsWith(`${workingArtist.toLowerCase()} - `)) {
    workingTitle = workingTitle.slice(workingArtist.length + 3).trim()
  }

  workingTitle = stripTrackNoise(workingTitle)
  workingArtist = workingArtist
    .replace(BRACKET_QUALITY_NOISE_RE, '')
    .replace(/\s*(?:\/|、|&|,|feat\.?|ft\.?)\s*/gi, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()

  return {
    title: workingTitle || rawTitle.trim() || '未知曲目',
    artist: workingArtist
  }
}

async function readLyricsCache(trackId: string): Promise<LyricsCacheFile | null> {
  try {
    const raw = await fs.promises.readFile(getCacheFilePath(trackId), 'utf-8')
    const parsed = JSON.parse(raw) as Partial<LyricsCacheFile>
    if (!parsed || typeof parsed !== 'object') return null
    // Upgrade cache to v2: automatically ignore legacy v1 caches that may have inverted/misaligned lyrics
    if (parsed.version !== LYRICS_CACHE_VERSION) return null
    return {
      version: LYRICS_CACHE_VERSION,
      trackId,
      filePath: typeof parsed.filePath === 'string' ? parsed.filePath : '',
      title: typeof parsed.title === 'string' ? parsed.title : '',
      artist: typeof parsed.artist === 'string' ? parsed.artist : '',
      rawLyrics: typeof parsed.rawLyrics === 'string' ? parsed.rawLyrics : null,
      offsetSeconds:
        typeof parsed.offsetSeconds === 'number' && Number.isFinite(parsed.offsetSeconds)
          ? Number(parsed.offsetSeconds.toFixed(2))
          : 0,
      manualInstrumental: Boolean(parsed.manualInstrumental),
      swapBilingual: Boolean(parsed.swapBilingual),
      originSource: (parsed.originSource as LyricsHitSource) || 'cache',
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now()
    }
  } catch {
    return null
  }
}

async function writeLyricsCache(record: LyricsCacheFile): Promise<void> {
  try {
    const dir = getLyricsCacheDir()
    await fs.promises.mkdir(dir, { recursive: true })
    const targetPath = getCacheFilePath(record.trackId)
    const tmpPath = `${targetPath}.tmp`
    await fs.promises.writeFile(tmpPath, JSON.stringify(record, null, 2), 'utf-8')
    await fs.promises.rename(tmpPath, targetPath)
  } catch (err) {
    console.warn('[Lyrics] Failed to write lyrics cache:', err)
  }
}

function hasLrcTimestamps(text: string): boolean {
  return /\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/.test(text)
}

function extractPreviewSnippet(raw: string): string {
  let sourceText = raw
  if (raw.trim().startsWith('{"__aetherDual":true')) {
    try {
      const parsed = JSON.parse(raw) as { __aetherDual?: boolean; lrc?: string }
      if (parsed.__aetherDual && typeof parsed.lrc === 'string') {
        sourceText = parsed.lrc
      }
    } catch {
      // fall through
    }
  }
  const lines = sourceText
    .replace(/\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/g, '')
    .replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^\[[a-z]+:/i.test(l) && !l.startsWith('{'))
  return lines.slice(0, 2).join(' / ').slice(0, 80)
}

interface LrclibRecord {
  id?: number
  name?: string
  trackName?: string
  artistName?: string
  albumName?: string
  duration?: number
  instrumental?: boolean
  plainLyrics?: string | null
  syncedLyrics?: string | null
}

async function fetchJsonWithTimeout<T>(
  url: string,
  init?: RequestInit
): Promise<T | null> {
  try {
    const response = await fetch(url, {
      ...init,
      headers: {
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
        ...(init?.headers ?? {})
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    })
    if (!response.ok) return null
    return (await response.json()) as T
  } catch {
    return null
  }
}

/**
 * Step 4.1: Exact match via https://lrclib.net/api/get
 */
async function queryLrclibExact(
  title: string,
  artist: string,
  album: string,
  duration: number
): Promise<{ synced: string | null; plain: string | null }> {
  if (!title || !artist) return { synced: null, plain: null }

  const baseParams = new URLSearchParams({
    track_name: title,
    artist_name: artist
  })
  if (duration > 0 && Number.isFinite(duration)) {
    baseParams.set('duration', String(Math.round(duration)))
  }

  let data: LrclibRecord | null = null
  if (album && album !== '未知专辑') {
    const withAlbum = new URLSearchParams(baseParams)
    withAlbum.set('album_name', album)
    data = await fetchJsonWithTimeout<LrclibRecord>(
      `https://lrclib.net/api/get?${withAlbum.toString()}`
    )
  }

  if (!data) {
    data = await fetchJsonWithTimeout<LrclibRecord>(
      `https://lrclib.net/api/get?${baseParams.toString()}`
    )
  }

  if (!data || data.instrumental) {
    return { synced: null, plain: null }
  }

  return {
    synced: data.syncedLyrics?.trim() || null,
    plain: data.plainLyrics?.trim() || null
  }
}

/**
 * Step 4.2: Fuzzy search via https://lrclib.net/api/search?q=<title artist>
 * Prioritizes candidates with syncedLyrics and duration within ±5s; falls back to plainLyrics.
 */
async function searchLrclibCandidates(
  title: string,
  artist: string,
  targetDuration: number
): Promise<LyricsSearchCandidate[]> {
  const q = `${title} ${artist}`.trim()
  if (!q) return []

  const list = await fetchJsonWithTimeout<LrclibRecord[]>(
    `https://lrclib.net/api/search?q=${encodeURIComponent(q)}`
  )

  if (!Array.isArray(list) || list.length === 0) return []

  const candidates: LyricsSearchCandidate[] = []
  for (const item of list) {
    if (item.instrumental) continue
    const synced = item.syncedLyrics?.trim() || ''
    const plain = item.plainLyrics?.trim() || ''
    const chosen = synced || plain
    if (!chosen) continue

    candidates.push({
      id: `lrclib-${item.id ?? Math.random().toString(36).slice(2, 8)}`,
      provider: 'lrclib',
      title: item.trackName || item.name || title,
      artist: item.artistName || artist,
      album: item.albumName || '',
      duration: typeof item.duration === 'number' ? item.duration : 0,
      hasSyncedLyrics: Boolean(synced),
      hasTranslation: false,
      rawLyrics: chosen,
      previewSnippet: extractPreviewSnippet(chosen)
    })
  }

  // Sort: synced within ±5s first, then synced with closest duration, then plain within ±5s
  candidates.sort((a, b) => {
    const aDiff = targetDuration > 0 && a.duration > 0 ? Math.abs(a.duration - targetDuration) : 999
    const bDiff = targetDuration > 0 && b.duration > 0 ? Math.abs(b.duration - targetDuration) : 999
    const aIn5 = aDiff <= 5 ? 1 : 0
    const bIn5 = bDiff <= 5 ? 1 : 0

    if (a.hasSyncedLyrics !== b.hasSyncedLyrics) {
      return a.hasSyncedLyrics ? -1 : 1
    }
    if (aIn5 !== bIn5) {
      return bIn5 - aIn5
    }
    return aDiff - bDiff
  })

  return candidates.slice(0, 12)
}

interface NeteaseSearchResponse {
  result?: {
    songs?: Array<{
      id: number
      name: string
      duration?: number
      dt?: number
      artists?: Array<{ name: string }>
      ar?: Array<{ name: string }>
      album?: { name?: string }
      al?: { name?: string }
    }>
  }
}

interface NeteaseLyricResponse {
  nolyric?: boolean
  uncollected?: boolean
  lrc?: { lyric?: string }
  tlyric?: { lyric?: string }
}

async function fetchNeteaseLyricById(
  songId: number
): Promise<{ raw: string; synced: boolean; hasTranslation: boolean } | null> {
  const data = await fetchJsonWithTimeout<NeteaseLyricResponse>(
    `https://music.163.com/api/song/lyric?id=${songId}&lv=1&kv=1&tv=-1`,
    {
      headers: {
        Referer: 'https://music.163.com/'
      }
    }
  )

  if (!data || data.nolyric || data.uncollected) return null
  const primary = data.lrc?.lyric?.trim() || ''
  if (!primary) return null

  // Strip JSON header lines (e.g. {"t":0,"c":[...]}) sometimes prepended in NetEase lyrics
  const cleanedPrimary = primary
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('{'))
    .join('\n')
    .trim()

  if (!cleanedPrimary) return null

  const trans = data.tlyric?.lyric?.trim() || ''
  const cleanedTrans = trans
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('{'))
    .join('\n')
    .trim()

  const hasSyncedPrimary = hasLrcTimestamps(cleanedPrimary)
  const hasSyncedTrans = Boolean(cleanedTrans && hasLrcTimestamps(cleanedTrans))

  // Strictly isolate primary (lrc) and translation (tlyric) tracks instead of concatenating raw strings
  const rawPayload =
    hasSyncedPrimary && hasSyncedTrans
      ? JSON.stringify({ __aetherDual: true, lrc: cleanedPrimary, tlyric: cleanedTrans })
      : cleanedPrimary

  return {
    raw: rawPayload,
    synced: hasSyncedPrimary,
    hasTranslation: hasSyncedTrans
  }
}

/**
 * Step 4.3: NetEase Cloud Music public search & lyric fallback (silently catches rate-limits/timeouts)
 */
async function searchNeteaseCandidates(
  title: string,
  artist: string,
  targetDuration: number,
  maxFetch = 3
): Promise<LyricsSearchCandidate[]> {
  try {
    const keyword = `${title} ${artist}`.trim()
    if (!keyword) return []

    const body = new URLSearchParams({
      s: keyword,
      type: '1',
      offset: '0',
      limit: '8'
    })

    const searchData = await fetchJsonWithTimeout<NeteaseSearchResponse>(
      'https://music.163.com/api/search/get/web',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Referer: 'https://music.163.com/'
        },
        body: body.toString()
      }
    )

    const songs = searchData?.result?.songs
    if (!Array.isArray(songs) || songs.length === 0) return []

    // Rank songs by duration proximity (±5s preferred) before fetching lyrics
    const normalizedSongs = songs
      .map((s) => {
        const durSec = Math.round(((s.dt ?? s.duration ?? 0) as number) / 1000)
        const artistStr = (s.ar ?? s.artists ?? []).map((a) => a.name).join(' / ')
        const albumStr = s.al?.name ?? s.album?.name ?? ''
        const diff = targetDuration > 0 && durSec > 0 ? Math.abs(durSec - targetDuration) : 999
        return { id: s.id, title: s.name, artist: artistStr, album: albumStr, duration: durSec, diff }
      })
      .sort((a, b) => {
        const aIn5 = a.diff <= 5 ? 1 : 0
        const bIn5 = b.diff <= 5 ? 1 : 0
        if (aIn5 !== bIn5) return bIn5 - aIn5
        return a.diff - b.diff
      })
      .slice(0, maxFetch)

    const fetched = await Promise.all(
      normalizedSongs.map(async (song): Promise<LyricsSearchCandidate | null> => {
        const lrc = await fetchNeteaseLyricById(song.id)
        if (!lrc) return null
        return {
          id: `netease-${song.id}`,
          provider: 'netease',
          title: song.title,
          artist: song.artist,
          album: song.album,
          duration: song.duration,
          hasSyncedLyrics: lrc.synced,
          hasTranslation: lrc.hasTranslation,
          rawLyrics: lrc.raw,
          previewSnippet: extractPreviewSnippet(lrc.raw)
        }
      })
    )

    return fetched.filter((c): c is LyricsSearchCandidate => c !== null)
  } catch {
    return []
  }
}

/**
 * Main 4-Tier Lyrics Resolution Pipeline:
 * 1. Local Cache / Manual Bind / Manual Instrumental Override (`userData/lyrics-cache`)
 * 2. Sibling `.lrc` file (UTF-8 fatal -> GB18030 auto-fallback)
 * 3. Embedded audio tag lyrics (`common.lyrics` string[] & ILyricsTag text/syncText)
 * 4. Smart online cascade: Keyword cleaning -> LRCLIB exact -> LRCLIB fuzzy (±5s) -> NetEase fallback
 */
export async function resolveTrackLyrics4Tier(
  req: ResolveLyricsRequest
): Promise<ResolvedLyricsPayload> {
  const { cleanedTitle, cleanedArtist } = (() => {
    const c = cleanSearchKeywords(req.title, req.artist, req.fileName)
    return { cleanedTitle: c.title, cleanedArtist: c.artist }
  })()
  const logTag = `${req.title} - ${req.artist}`

  // Tier 1: Check persistent local cache / manual binding / manual instrumental flag
  const existingCache = await readLyricsCache(req.trackId)
  const savedOffset = existingCache?.offsetSeconds ?? 0
  const savedSwap = existingCache?.swapBilingual ?? false

  if (existingCache?.manualInstrumental) {
    console.log(`[Lyrics] Hit: manual-instrumental | ${logTag}`)
    return {
      source: 'manual-instrumental',
      originSource: 'manual-instrumental',
      rawLyrics: null,
      offsetSeconds: savedOffset,
      manualInstrumental: true,
      swapBilingual: savedSwap,
      cleanedTitle,
      cleanedArtist
    }
  }

  if (existingCache?.rawLyrics && existingCache.rawLyrics.trim().length > 0) {
    console.log(`[Lyrics] Hit: cache (origin=${existingCache.originSource}) | ${logTag}`)
    return {
      source: 'cache',
      originSource: existingCache.originSource,
      rawLyrics: existingCache.rawLyrics,
      offsetSeconds: savedOffset,
      manualInstrumental: false,
      swapBilingual: savedSwap,
      cleanedTitle,
      cleanedArtist
    }
  }

  const commitHit = async (
    hitSource: LyricsHitSource,
    rawLyrics: string
  ): Promise<ResolvedLyricsPayload> => {
    console.log(`[Lyrics] Hit: ${hitSource} | ${logTag}`)
    await writeLyricsCache({
      version: LYRICS_CACHE_VERSION,
      trackId: req.trackId,
      filePath: req.filePath,
      title: req.title,
      artist: req.artist,
      rawLyrics,
      offsetSeconds: savedOffset,
      manualInstrumental: false,
      swapBilingual: savedSwap,
      originSource: hitSource,
      updatedAt: Date.now()
    })
    return {
      source: hitSource,
      originSource: hitSource,
      rawLyrics,
      offsetSeconds: savedOffset,
      manualInstrumental: false,
      swapBilingual: savedSwap,
      cleanedTitle,
      cleanedArtist
    }
  }

  // Tier 2: Same-directory same-name .lrc file (UTF-8 fatal -> GB18030 fallback)
  const localLrc =
    req.localLrc !== undefined ? req.localLrc : await readSiblingLrcFile(req.filePath)
  if (localLrc && localLrc.trim().length > 0) {
    return commitHit('local-lrc', localLrc.trim())
  }

  // Tier 3: Embedded audio lyrics (ID3v2 USLT/SYLT, FLAC Vorbis LYRICS, M4A ©lyr)
  if (req.embeddedLyrics && req.embeddedLyrics.trim().length > 0) {
    return commitHit('embedded', req.embeddedLyrics.trim())
  }

  // Tier 4: Smart Online Match (Cleaned Keywords -> LRCLIB /get -> LRCLIB /search -> NetEase)
  let plainFallbackCandidate: { source: LyricsHitSource; raw: string } | null = null

  // Step 4.1: LRCLIB Exact Match
  if (cleanedTitle && cleanedArtist) {
    const exact = await queryLrclibExact(cleanedTitle, cleanedArtist, req.album, req.duration)
    if (exact.synced) {
      return commitHit('lrclib-get', exact.synced)
    }
    if (exact.plain) {
      plainFallbackCandidate = { source: 'lrclib-get', raw: exact.plain }
    }
  }

  // Step 4.2: LRCLIB Fuzzy Search (prefer syncedLyrics within ±5s duration tolerance)
  const lrclibCandidates = await searchLrclibCandidates(cleanedTitle, cleanedArtist, req.duration)
  if (lrclibCandidates.length > 0) {
    const syncedWithin5s = lrclibCandidates.find(
      (c) =>
        c.hasSyncedLyrics &&
        (req.duration <= 0 || c.duration <= 0 || Math.abs(c.duration - req.duration) <= 5)
    )
    if (syncedWithin5s) {
      return commitHit('lrclib-search', syncedWithin5s.rawLyrics)
    }

    // Accept slightly looser synced match (±12s) if title matches closely
    const syncedClose = lrclibCandidates.find(
      (c) =>
        c.hasSyncedLyrics &&
        c.title.toLowerCase().includes(cleanedTitle.toLowerCase()) &&
        (req.duration <= 0 || c.duration <= 0 || Math.abs(c.duration - req.duration) <= 12)
    )
    if (syncedClose) {
      return commitHit('lrclib-search', syncedClose.rawLyrics)
    }

    if (!plainFallbackCandidate) {
      const bestPlain = lrclibCandidates.find(
        (c) =>
          !c.hasSyncedLyrics &&
          (req.duration <= 0 || c.duration <= 0 || Math.abs(c.duration - req.duration) <= 8)
      )
      if (bestPlain) {
        plainFallbackCandidate = { source: 'lrclib-search', raw: bestPlain.rawLyrics }
      }
    }
  }

  // Step 4.3: NetEase Cloud Music Supplementary Fallback (Chinese catalog + bilingual tlyric)
  const neteaseCandidates = await searchNeteaseCandidates(
    cleanedTitle,
    cleanedArtist,
    req.duration,
    2
  )
  const neteaseSynced = neteaseCandidates.find((c) => c.hasSyncedLyrics)
  if (neteaseSynced) {
    return commitHit('netease', neteaseSynced.rawLyrics)
  }

  if (!plainFallbackCandidate && neteaseCandidates[0]) {
    plainFallbackCandidate = {
      source: 'netease',
      raw: neteaseCandidates[0].rawLyrics
    }
  }

  // Commit plain-text lyric if found when no synced lyrics exist anywhere
  if (plainFallbackCandidate) {
    return commitHit(plainFallbackCandidate.source, plainFallbackCandidate.raw)
  }

  console.log(`[Lyrics] Miss: none | ${logTag} (cleaned="${cleanedTitle}" / "${cleanedArtist}")`)
  return {
    source: 'none',
    originSource: 'none',
    rawLyrics: null,
    offsetSeconds: savedOffset,
    manualInstrumental: false,
    swapBilingual: savedSwap,
    cleanedTitle,
    cleanedArtist
  }
}

/**
 * Interactive manual search combining LRCLIB + NetEase candidates for user selection.
 */
export async function searchManualLyricsCandidates(
  query: ManualLyricsSearchQuery
): Promise<LyricsSearchCandidate[]> {
  const title = query.title.trim()
  const artist = query.artist.trim()
  if (!title && !artist) return []

  const [lrclibList, neteaseList] = await Promise.all([
    searchLrclibCandidates(title, artist, query.duration),
    searchNeteaseCandidates(title, artist, query.duration, 5)
  ])

  const combined = [...lrclibList, ...neteaseList]
  combined.sort((a, b) => {
    if (a.hasSyncedLyrics !== b.hasSyncedLyrics) {
      return a.hasSyncedLyrics ? -1 : 1
    }
    const aDiff =
      query.duration > 0 && a.duration > 0 ? Math.abs(a.duration - query.duration) : 999
    const bDiff =
      query.duration > 0 && b.duration > 0 ? Math.abs(b.duration - query.duration) : 999
    return aDiff - bDiff
  })

  return combined
}

/**
 * Applies a user's manual selection, imported .lrc, or manual instrumental override
 * and persists it into `userData/lyrics-cache`.
 */
export async function saveManualLyricsOverride(
  payload: ApplyManualLyricsPayload
): Promise<ResolvedLyricsPayload> {
  const existing = await readLyricsCache(payload.trackId)
  const offsetSeconds =
    typeof payload.offsetSeconds === 'number'
      ? Number(payload.offsetSeconds.toFixed(2))
      : existing?.offsetSeconds ?? 0

  const record: LyricsCacheFile = {
    version: LYRICS_CACHE_VERSION,
    trackId: payload.trackId,
    filePath: payload.filePath,
    title: payload.title,
    artist: payload.artist,
    rawLyrics: payload.manualInstrumental ? null : payload.rawLyrics?.trim() || null,
    offsetSeconds,
    manualInstrumental: payload.manualInstrumental,
    swapBilingual: false,
    originSource: payload.source,
    updatedAt: Date.now()
  }

  await writeLyricsCache(record)
  console.log(`[Lyrics] Hit: ${payload.source} (saved to cache) | ${payload.title} - ${payload.artist}`)

  const cleaned = cleanSearchKeywords(payload.title, payload.artist)
  return {
    source: payload.source,
    originSource: payload.source,
    rawLyrics: record.rawLyrics,
    offsetSeconds,
    manualInstrumental: record.manualInstrumental,
    swapBilingual: record.swapBilingual,
    cleanedTitle: cleaned.title,
    cleanedArtist: cleaned.artist
  }
}

/**
 * Updates & persists per-track timeline offset (`[` / `]` ±0.5s fine-tuning).
 */
export async function saveTrackLyricsOffset(
  payload: UpdateLyricsOffsetPayload
): Promise<number> {
  const existing = await readLyricsCache(payload.trackId)
  const clampedOffset = Math.max(-60, Math.min(60, Number(payload.offsetSeconds.toFixed(2))))

  const record: LyricsCacheFile = {
    version: LYRICS_CACHE_VERSION,
    trackId: payload.trackId,
    filePath: payload.filePath,
    title: existing?.title || payload.title,
    artist: existing?.artist || payload.artist,
    rawLyrics: existing?.rawLyrics ?? null,
    offsetSeconds: clampedOffset,
    manualInstrumental: existing?.manualInstrumental ?? false,
    swapBilingual: existing?.swapBilingual ?? false,
    originSource: existing?.originSource ?? 'none',
    updatedAt: Date.now()
  }

  await writeLyricsCache(record)
  return clampedOffset
}

/**
 * Persists per-track manual primary/translation swap preference into v2 cache.
 */
export async function saveTrackLyricsSwapBilingual(
  payload: UpdateLyricsSwapPayload
): Promise<boolean> {
  const existing = await readLyricsCache(payload.trackId)

  const record: LyricsCacheFile = {
    version: LYRICS_CACHE_VERSION,
    trackId: payload.trackId,
    filePath: payload.filePath,
    title: existing?.title || payload.title,
    artist: existing?.artist || payload.artist,
    rawLyrics: existing?.rawLyrics ?? null,
    offsetSeconds: existing?.offsetSeconds ?? 0,
    manualInstrumental: existing?.manualInstrumental ?? false,
    swapBilingual: Boolean(payload.swapBilingual),
    originSource: existing?.originSource ?? 'none',
    updatedAt: Date.now()
  }

  await writeLyricsCache(record)
  return record.swapBilingual
}
