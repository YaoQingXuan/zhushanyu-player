import type { LyricLine } from '@shared/types'

// Matches [mm:ss.xx], [mm:ss.xxx], [mm:ss], [mm:ss:xx], [mm:ss:xxx]
const TIME_TAG_GLOBAL_RE = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g
const OFFSET_TAG_RE = /^\[offset:\s*([+-]?\d+)\s*\]$/i
const LRC_META_TAG_LINE_RE = /^\[[a-zA-Z]{2,8}\s*:[^\]]*\]$/
const WORD_ANGLE_TAG_RE = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?(?:,\d+)?>/g

const CJK_CHAR_RE = /[\u4e00-\u9fff]/

/**
 * Unconditional Ad, Copyright, Publishing & Platform Promotion Filters:
 * Catches TME, OP:, SP:, ISRC, 版权, 推广, 酷狗, 星曜计划, 网易云, 联合出品, 独家发行, etc.
 */
const AD_COPYRIGHT_UNCONDITIONAL_RE =
  /(?:\bTME\b|腾讯音乐(?:娱乐|人)?|网易云(?:音乐)?|QQ音乐|酷狗(?:音乐|文化|星曜)?|酷我(?:音乐)?|咪咕音乐|虾米音乐|星曜计划|银河方舟|青云\s*LAB|炙热星河|讯飞音乐|看见音乐|联合出品|独家(?:发行|冠名|版权)|未经(?:著作权人|版权方)?许可|不得(?:翻唱|使用|转载)|版权(?:所有|归属|提供|声明|合作)|保留一切权利|\b(?:OP|SP|ISRC)\s*[:：]|商务合作|(?:推广|营销|宣发|宣传|统筹|出品(?:人|方|公司)?|制作(?:人|方|团队|公司)|发行(?:人|方|公司)?)\s*[:：/／｜|]|(?:公众号|微博|小红书|抖音号?)\s*[:：]|https?:\/\/|www\.[a-z0-9-]+\.[a-z]{2,})/i

/**
 * Studio / Staff Credit Lines typically placed in intro (first ~16 lines) or outro (last ~8 lines),
 * e.g. "作词 : 方文山", "制作人：周杰伦", "出品：xxx", "发行：xxx", "编曲: ..."
 */
const STUDIO_CREDIT_LINE_RE =
  /^\s*(?:作词|作曲|编曲|词曲|词|曲|制作(?:人)?|总制作人|出品(?:人|方)?|发行(?:人|方|公司)?|推广(?:团队|方)?|版权(?:方)?|混音(?:师|室|工程(?:师)?)?|母带(?:师|处理|工程(?:师)?)?|录音(?:师|室|棚)?|和声(?:编写)?|弦乐(?:编写|监制)?|人声编辑|音频编辑|吉他|木吉他|电吉他|贝斯|鼓|键盘|钢琴|合成器|配唱制作人|制作统筹|统筹|监制|总监制|企划|宣传|文案|设计|封面(?:设计)?|视觉|OP|SP|Lyricist|Lyrics\s+by|Composer|Composed\s+by|Arranger|Arranged\s+by|Producer|Produced\s+by|Mixed\s+by|Mastered\s+by|Recorded\s+by|Published\s+by)\s*[:：/／｜|-]\s*.+$/i

export interface ParsedLyricsDocument {
  mode: 'synced' | 'plain' | 'empty'
  syncedLines: LyricLine[]
  plainLines: string[]
}

/**
 * Checks whether a single text line is promotional spam, copyright notice, or studio credit clutter.
 */
export function isAdOrCopyrightJunkText(
  rawText: string,
  options?: { isHeadOrTailZone?: boolean }
): boolean {
  const text = rawText.trim()
  if (!text) return true

  if (AD_COPYRIGHT_UNCONDITIONAL_RE.test(text)) {
    return true
  }

  if (STUDIO_CREDIT_LINE_RE.test(text)) {
    return true
  }

  // Catch looser intro/outro promo banners like "本歌曲由星曜计划推广发行" or "TME音乐学堂出品"
  if (options?.isHeadOrTailZone) {
    if (
      /(?:版权|推广|出品|制作人|发行公司|唱片公司|音乐人计划|未经许可|商业用途)/.test(text) &&
      text.length <= 48
    ) {
      return true
    }
  }

  return false
}

const HEADER_TITLE_BANNER_RE = /^[^-—–]{1,36}\s+[-—–]\s+[^-—–]{1,36}$/

function filterSyncedJunkLines(lines: LyricLine[]): LyricLine[] {
  if (lines.length === 0) return lines
  const total = lines.length
  const secondLineIsJunk =
    total > 1 && isAdOrCopyrightJunkText(lines[1].text, { isHeadOrTailZone: true })

  const cleaned = lines.filter((line, idx) => {
    const isHeadZone = idx < 16 || line.time < 32
    const isTailZone = idx >= total - 8
    const isHeadOrTailZone = isHeadZone || isTailZone

    if (isAdOrCopyrightJunkText(line.text, { isHeadOrTailZone })) {
      return false
    }

    // Strip opening "[00:00.00] 歌手 - 歌名" header banner preceding studio credits
    if (
      idx === 0 &&
      total > 2 &&
      line.time <= 2.0 &&
      HEADER_TITLE_BANNER_RE.test(line.text.trim()) &&
      (secondLineIsJunk || line.time <= 0.5)
    ) {
      return false
    }

    // If primary text is genuine but translation contains an injected ad watermark, strip translation only
    if (
      line.translation &&
      isAdOrCopyrightJunkText(line.translation, { isHeadOrTailZone: true })
    ) {
      delete line.translation
    }

    return true
  })

  return cleaned
}

function parseFractionToSeconds(fraction: string | undefined): number {
  if (!fraction) return 0
  if (fraction.length === 1) return Number.parseInt(fraction, 10) / 10
  if (fraction.length === 2) return Number.parseInt(fraction, 10) / 100
  return Number.parseInt(fraction.slice(0, 3), 10) / 1000
}

function splitInlineBilingual(rawText: string): { text: string; translation?: string } {
  const trimmed = rawText.trim()
  if (!trimmed) return { text: '' }

  if (STUDIO_CREDIT_LINE_RE.test(trimmed)) {
    return { text: trimmed }
  }

  const doubleSlashIdx = trimmed.indexOf(' // ')
  if (doubleSlashIdx > 0) {
    const primary = trimmed.slice(0, doubleSlashIdx).trim()
    const secondary = trimmed.slice(doubleSlashIdx + 4).trim()
    if (primary && secondary) {
      return { text: primary, translation: secondary }
    }
  }

  const singleSlashMatch = /^(.+?)\s+\/\s+(.+)$/.exec(trimmed)
  if (singleSlashMatch) {
    const left = singleSlashMatch[1].trim()
    const right = singleSlashMatch[2].trim()
    if (left && right && left !== right && CJK_CHAR_RE.test(right)) {
      return { text: left, translation: right }
    }
  }

  return { text: trimmed }
}

/**
 * Parses synchronized & bilingual .lrc text and automatically strips opening/closing
 * ads, copyright declarations, and studio promotional clutter.
 */
export function parseLrc(rawLrc: string): LyricLine[] {
  if (!rawLrc || !rawLrc.trim()) return []

  const normalizedLines = rawLrc.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')
  let offsetSeconds = 0

  interface RawEntry {
    time: number
    order: number
    text: string
    translation?: string
  }

  const rawEntries: RawEntry[] = []
  let orderCounter = 0

  for (const rawLine of normalizedLines) {
    const line = rawLine.trim()
    if (!line || line.startsWith('{')) continue

    const offsetMatch = OFFSET_TAG_RE.exec(line)
    if (offsetMatch) {
      const ms = Number.parseInt(offsetMatch[1], 10)
      if (!Number.isNaN(ms)) {
        offsetSeconds = ms / 1000
      }
      continue
    }

    TIME_TAG_GLOBAL_RE.lastIndex = 0
    const timestamps: number[] = []
    let match: RegExpExecArray | null = null

    while ((match = TIME_TAG_GLOBAL_RE.exec(line)) !== null) {
      const minutes = Number.parseInt(match[1], 10)
      const seconds = Number.parseInt(match[2], 10)
      const fractionSec = parseFractionToSeconds(match[3])
      const totalSec = minutes * 60 + seconds + fractionSec
      timestamps.push(totalSec)
    }

    if (timestamps.length === 0) continue

    const contentRaw = line
      .replace(TIME_TAG_GLOBAL_RE, '')
      .replace(WORD_ANGLE_TAG_RE, '')
      .trim()

    if (!contentRaw) continue

    const { text, translation } = splitInlineBilingual(contentRaw)
    if (!text) continue

    for (const ts of timestamps) {
      const adjusted = Math.max(0, Number((ts - offsetSeconds).toFixed(3)))
      rawEntries.push({
        time: adjusted,
        order: orderCounter++,
        text,
        translation
      })
    }
  }

  if (rawEntries.length === 0) return []

  rawEntries.sort((a, b) => (a.time !== b.time ? a.time - b.time : a.order - b.order))

  const merged: LyricLine[] = []
  for (const entry of rawEntries) {
    const prev = merged[merged.length - 1]
    if (prev && Math.abs(entry.time - prev.time) <= 0.03) {
      if (entry.text === prev.text) {
        if (entry.translation && !prev.translation) {
          prev.translation = entry.translation
        }
        continue
      }

      if (!prev.translation) {
        prev.translation = entry.text
      } else if (!prev.translation.includes(entry.text)) {
        prev.translation = `${prev.translation} / ${entry.text}`
      }
    } else {
      merged.push({
        time: entry.time,
        text: entry.text,
        ...(entry.translation ? { translation: entry.translation } : {})
      })
    }
  }

  return filterSyncedJunkLines(merged)
}

/**
 * Unified parser handling both synchronized LRC and plain-text lyrics (with ad/copyright cleaning).
 */
export function parseLyricsDocument(raw: string | null | undefined): ParsedLyricsDocument {
  if (!raw || !raw.trim()) {
    return { mode: 'empty', syncedLines: [], plainLines: [] }
  }

  const syncedLines = parseLrc(raw)
  if (syncedLines.length > 0) {
    return { mode: 'synced', syncedLines, plainLines: [] }
  }

  const rawPlain = raw
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => line.replace(WORD_ANGLE_TAG_RE, '').trim())
    .filter((line) => {
      if (!line) return false
      if (line.startsWith('{') && line.endsWith('}')) return false
      if (LRC_META_TAG_LINE_RE.test(line)) return false
      return true
    })

  const plainLines = rawPlain.filter((line, idx) => {
    const isHeadOrTailZone = idx < 14 || idx >= rawPlain.length - 8
    return !isAdOrCopyrightJunkText(line, { isHeadOrTailZone })
  })

  if (plainLines.length > 0) {
    return { mode: 'plain', syncedLines: [], plainLines }
  }

  return { mode: 'empty', syncedLines: [], plainLines: [] }
}

/**
 * Counts effective vocal units `N` (each CJK character = 1 unit, each Latin word = 1 unit)
 * and calculates feathered pseudo word-by-word wave sweep progress (0..1) using:
 *   T_eff = Math.min(T, Math.max(1.2, N * 0.35))
 */
export function computePseudoWordSweepProgress(
  lineText: string,
  lineStartSec: number,
  nextLineStartSec: number | null,
  currentTimeSec: number,
  totalDurationSec: number
): number {
  const cjkMatches = lineText.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g)
  const latinWordMatches = lineText
    .replace(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g, ' ')
    .match(/[a-zA-Z0-9']+/g)

  const N = Math.max(1, (cjkMatches?.length ?? 0) + (latinWordMatches?.length ?? 0))
  const fallbackEnd = Math.max(lineStartSec + 4, totalDurationSec)
  const T = Math.max(0.4, (nextLineStartSec !== null ? nextLineStartSec : fallbackEnd) - lineStartSec)
  const tEff = Math.min(T, Math.max(1.2, N * 0.35))

  const elapsed = currentTimeSec - lineStartSec
  return Math.min(1, Math.max(0, elapsed / tEff))
}

export function findActiveLyricIndex(
  lines: LyricLine[],
  currentTime: number,
  offsetSeconds = 0
): number {
  if (lines.length === 0) return -1
  const target = currentTime - offsetSeconds + 0.08
  if (target < lines[0].time) return -1

  let low = 0
  let high = lines.length - 1
  let result = 0

  while (low <= high) {
    const mid = (low + high) >>> 1
    if (lines[mid].time <= target) {
      result = mid
      low = mid + 1
    } else {
      high = mid - 1
    }
  }

  return result
}
