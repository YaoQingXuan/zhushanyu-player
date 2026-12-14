import type { LyricLine } from '@shared/types'

// Matches [mm:ss.xx], [mm:ss.xxx], [mm:ss], [mm:ss:xx], [mm:ss:xxx]
const TIME_TAG_GLOBAL_RE = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g
const OFFSET_TAG_RE = /^\[offset:\s*([+-]?\d+)\s*\]$/i
const LRC_META_TAG_LINE_RE = /^\[[a-zA-Z]{2,8}\s*:[^\]]*\]$/
const WORD_ANGLE_TAG_RE = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?(?:,\d+)?>/g

const CJK_CHAR_RE = /[\u4e00-\u9fff]/
const KANA_OR_HANGUL_RE = /[\u3040-\u309f\u30a0-\u30ff\uac00-\ud7af]/
const LATIN_CHAR_RE = /[a-zA-Z\u00c0-\u024f]/g
const HANZI_CHAR_RE = /[\u4e00-\u9fff]/g

export type LyricScriptClass = 'CJK_FOREIGN' | 'LATIN' | 'ZH_ONLY' | 'NEUTRAL'

/**
 * Classifies a lyric line's script fingerprint:
 * - CJK_FOREIGN: contains Japanese Kana or Korean Hangul
 * - LATIN: >= 45% Latin letters and 0 Chinese Hanzi
 * - ZH_ONLY: contains Chinese Hanzi (no Kana/Hangul, minimal Latin)
 * - NEUTRAL: digits/punctuation/empty
 */
export function classifyLyricScript(rawText: string): LyricScriptClass {
  const text = rawText.trim()
  if (!text) return 'NEUTRAL'

  if (KANA_OR_HANGUL_RE.test(text)) {
    return 'CJK_FOREIGN'
  }

  const meaningful = text.replace(/[\s\d\p{P}\p{S}]/gu, '')
  if (!meaningful) return 'NEUTRAL'

  const hanziCount = meaningful.match(HANZI_CHAR_RE)?.length ?? 0
  const latinCount = meaningful.match(LATIN_CHAR_RE)?.length ?? 0

  if (hanziCount === 0 && latinCount / meaningful.length >= 0.45) {
    return 'LATIN'
  }

  if (hanziCount > 0 && latinCount / meaningful.length < 0.45) {
    return 'ZH_ONLY'
  }

  if (latinCount > 0 && hanziCount === 0) {
    return 'LATIN'
  }

  return 'NEUTRAL'
}

function isForeignScript(cls: LyricScriptClass): boolean {
  return cls === 'CJK_FOREIGN' || cls === 'LATIN'
}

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
    if (left && right && left !== right && (CJK_CHAR_RE.test(right) || CJK_CHAR_RE.test(left))) {
      return { text: left, translation: right }
    }
  }

  return { text: trimmed }
}

interface RawLrcEntry {
  time: number
  order: number
  text: string
  isEmptyMarker?: boolean
  inlinePair?: [string, string]
}

function parseRawLrcEntries(rawLrc: string): RawLrcEntry[] {
  if (!rawLrc || !rawLrc.trim()) return []

  const normalizedLines = rawLrc.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')
  let offsetSeconds = 0
  const rawEntries: RawLrcEntry[] = []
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

    if (!contentRaw) {
      for (const ts of timestamps) {
        const adjusted = Math.max(0, Number((ts - offsetSeconds).toFixed(3)))
        rawEntries.push({
          time: adjusted,
          order: orderCounter++,
          text: '',
          isEmptyMarker: true
        })
      }
      continue
    }

    const { text, translation } = splitInlineBilingual(contentRaw)
    if (!text) continue

    for (const ts of timestamps) {
      const adjusted = Math.max(0, Number((ts - offsetSeconds).toFixed(3)))
      rawEntries.push({
        time: adjusted,
        order: orderCounter++,
        text,
        ...(translation ? { inlinePair: [text, translation] } : {})
      })
    }
  }

  rawEntries.sort((a, b) => (a.time !== b.time ? a.time - b.time : a.order - b.order))
  return rawEntries
}

/**
 * Merges isolated primary (lrc) and translation (tlyric) tracks from online sources
 * without ever concatenating their raw strings or letting orphan translations overwrite primary lines.
 */
export function mergeSeparateLrcTracks(primaryLrc: string, transLrc: string): LyricLine[] {
  const primaryEntries = parseRawLrcEntries(primaryLrc)
  if (primaryEntries.length === 0) return []

  // Collapse duplicate timestamps inside the primary track itself
  const primaryLines: LyricLine[] = []
  for (const entry of primaryEntries) {
    const prev = primaryLines[primaryLines.length - 1]
    if (prev && Math.abs(entry.time - prev.time) <= 0.02 && entry.text === prev.text) {
      continue
    }
    primaryLines.push({
      time: entry.time,
      text: entry.text
    })
  }

  const cleanedPrimary = filterSyncedJunkLines(primaryLines)
  const transEntries = parseRawLrcEntries(transLrc).filter(
    (entry) => !isAdOrCopyrightJunkText(entry.text, { isHeadOrTailZone: true })
  )

  // Match each translation line to the closest unmatched primary line within <= 180ms
  for (const trans of transEntries) {
    let bestIdx = -1
    let bestDiff = 0.181 // strict <= 180ms tolerance

    for (let i = 0; i < cleanedPrimary.length; i++) {
      const p = cleanedPrimary[i]
      if (p.translation) continue
      const diff = Math.abs(p.time - trans.time)
      if (diff <= 0.18 && diff < bestDiff) {
        bestDiff = diff
        bestIdx = i
      }
    }

    if (bestIdx >= 0 && trans.text !== cleanedPrimary[bestIdx].text) {
      cleanedPrimary[bestIdx].translation = trans.text
    }
    // Unmatched orphan translations are intentionally discarded
  }

  return cleanedPrimary
}

/**
 * Parses synchronized & bilingual .lrc text with whole-song script fingerprinting,
 * inverted-slot correction, 3-line (original + romaji + zh) resolution, and anti-misalignment guards.
 */
export function parseLrc(rawLrc: string): LyricLine[] {
  if (!rawLrc || !rawLrc.trim()) return []

  // Check for isolated dual-track envelope (e.g. NetEase lrc + tlyric)
  const trimmedRaw = rawLrc.trim()
  if (trimmedRaw.startsWith('{"__aetherDual":true')) {
    try {
      const envelope = JSON.parse(trimmedRaw) as {
        __aetherDual?: boolean
        lrc?: string
        tlyric?: string
      }
      if (envelope.__aetherDual && typeof envelope.lrc === 'string') {
        if (typeof envelope.tlyric === 'string' && envelope.tlyric.trim().length > 0) {
          return mergeSeparateLrcTracks(envelope.lrc, envelope.tlyric)
        }
        return parseLrc(envelope.lrc)
      }
    } catch {
      // fall through to standard parser
    }
  }

  const rawEntries = parseRawLrcEntries(rawLrc)
  if (rawEntries.length === 0) return []

  // Group entries sharing the same timestamp (<= 20ms) into buckets
  interface TimestampBucket {
    time: number
    slots: string[]
    hadEmptyPrefix: boolean
  }

  const buckets: TimestampBucket[] = []
  for (const entry of rawEntries) {
    const prev = buckets[buckets.length - 1]
    if (entry.isEmptyMarker) {
      if (!prev || Math.abs(entry.time - prev.time) > 0.02) {
        buckets.push({
          time: entry.time,
          slots: [],
          hadEmptyPrefix: true
        })
      } else {
        prev.hadEmptyPrefix = true
      }
      continue
    }

    const bucketSlots = entry.inlinePair ? [entry.inlinePair[0], entry.inlinePair[1]] : [entry.text]
    if (prev && Math.abs(entry.time - prev.time) <= 0.02) {
      for (const s of bucketSlots) {
        if (!prev.slots.includes(s)) {
          prev.slots.push(s)
        }
      }
    } else {
      buckets.push({
        time: entry.time,
        slots: [...bucketSlots],
        hadEmptyPrefix: false
      })
    }
  }

  // Drop buckets with no actual text and strip opening/closing ad-credit-only buckets before voting
  const nonEmptyBuckets = buckets.filter((b) => b.slots.length > 0)
  const cleanBuckets = nonEmptyBuckets.filter((b, idx) => {
    const isHeadOrTailZone = idx < 16 || b.time < 32 || idx >= nonEmptyBuckets.length - 8
    if (b.slots.length === 1 && isAdOrCopyrightJunkText(b.slots[0], { isHeadOrTailZone })) {
      return false
    }
    return true
  })

  // Whole-song slot voting across 2-slot buckets to detect inverted / shifted bilingual files
  let validForeignZhPairs = 0
  let invertedPairs = 0

  for (const bucket of cleanBuckets) {
    if (bucket.slots.length === 2) {
      const c0 = classifyLyricScript(bucket.slots[0])
      const c1 = classifyLyricScript(bucket.slots[1])
      if ((isForeignScript(c0) && c1 === 'ZH_ONLY') || (c0 === 'ZH_ONLY' && isForeignScript(c1))) {
        validForeignZhPairs++
        if (c0 === 'ZH_ONLY' && isForeignScript(c1)) {
          invertedPairs++
        }
      }
    }
  }

  const isInvertedSong = validForeignZhPairs >= 3 && invertedPairs / validForeignZhPairs > 0.55

  // Detect Kugou/SYLT "previous-line-end-translation" (shifted-by-one) format:
  // e.g. [43.39]"" + [43.39]Foreign_0 -> [48.63]ZH_0 + [48.63]Foreign_1
  let startBreaks = 0
  let endBreaks = 0
  let emptyPrefixBreaks = 0
  if (isInvertedSong) {
    for (let i = 0; i < cleanBuckets.length; i++) {
      const curr = cleanBuckets[i]
      const next = cleanBuckets[i + 1]
      if (curr.hadEmptyPrefix && curr.slots.length === 1 && isForeignScript(classifyLyricScript(curr.slots[0]))) {
        emptyPrefixBreaks++
      }
      if (
        next &&
        curr.slots.length === 1 &&
        isForeignScript(classifyLyricScript(curr.slots[0])) &&
        next.slots.length === 2 &&
        classifyLyricScript(next.slots[0]) === 'ZH_ONLY' &&
        isForeignScript(classifyLyricScript(next.slots[1]))
      ) {
        startBreaks++
      }
      if (
        next &&
        curr.slots.length === 2 &&
        classifyLyricScript(curr.slots[0]) === 'ZH_ONLY' &&
        isForeignScript(classifyLyricScript(curr.slots[1])) &&
        next.slots.length === 1 &&
        classifyLyricScript(next.slots[0]) === 'ZH_ONLY'
      ) {
        endBreaks++
      }
    }
  }

  const isShiftedByOne =
    isInvertedSong && (startBreaks >= 1 || endBreaks >= 1 || emptyPrefixBreaks >= 2)

  const resolved: LyricLine[] = []
  if (isShiftedByOne) {
    for (let i = 0; i < cleanBuckets.length; i++) {
      const bucket = cleanBuckets[i]
      if (bucket.slots.length === 1) {
        const s0 = bucket.slots[0]
        const cls0 = classifyLyricScript(s0)
        // Trailing 1-slot ZH translation belongs to the previous foreign line
        if (
          cls0 === 'ZH_ONLY' &&
          resolved.length > 0 &&
          !resolved[resolved.length - 1].translation &&
          isForeignScript(classifyLyricScript(resolved[resolved.length - 1].text))
        ) {
          resolved[resolved.length - 1].translation = s0
        } else {
          resolved.push({ time: bucket.time, text: s0 })
        }
      } else if (bucket.slots.length === 2) {
        const [s0, s1] = bucket.slots
        const c0 = classifyLyricScript(s0)
        const c1 = classifyLyricScript(s1)
        if (c0 === 'ZH_ONLY' && isForeignScript(c1)) {
          // s0 is the previous line's translation placed at the start of this timestamp
          if (resolved.length > 0 && !resolved[resolved.length - 1].translation) {
            resolved[resolved.length - 1].translation = s0
          }
          resolved.push({ time: bucket.time, text: s1 })
        } else {
          resolved.push({ time: bucket.time, text: s0, translation: s1 })
        }
      } else {
        resolved.push({ time: bucket.time, text: bucket.slots[0], translation: bucket.slots[1] })
      }
    }
  } else {
    for (const bucket of cleanBuckets) {
      if (bucket.slots.length === 1) {
        resolved.push({
          time: bucket.time,
          text: bucket.slots[0]
        })
      } else if (bucket.slots.length === 2) {
        const [s0, s1] = bucket.slots
        if (isInvertedSong) {
          resolved.push({
            time: bucket.time,
            text: s1,
            translation: s0
          })
        } else {
          resolved.push({
            time: bucket.time,
            text: s0,
            translation: s1
          })
        }
      } else {
        // 3+ lines at same timestamp (e.g. Japanese original + Romaji + Chinese translation)
        const classified = bucket.slots.map((s) => ({ text: s, cls: classifyLyricScript(s) }))
        const primaryItem =
          classified.find((c) => c.cls === 'CJK_FOREIGN') ??
          classified.find((c) => c.cls === 'LATIN') ??
          classified[0]

        const zhItem = classified.find((c) => c !== primaryItem && c.cls === 'ZH_ONLY')
        const romajiItem =
          primaryItem.cls === 'CJK_FOREIGN'
            ? classified.find((c) => c !== primaryItem && c !== zhItem && c.cls === 'LATIN')
            : undefined

        const fallbackTrans =
          zhItem ?? classified.find((c) => c !== primaryItem && c !== romajiItem)

        resolved.push({
          time: bucket.time,
          text: primaryItem.text,
          ...(fallbackTrans ? { translation: fallbackTrans.text } : {}),
          ...(romajiItem ? { romaji: romajiItem.text } : {})
        })
      }
    }
  }

  // Strict 10ms-120ms adjacent backward-snap guard (only if the file systematically puts ZH 10-120ms AFTER foreign line)
  let patternSnapCount = 0
  for (let i = 0; i < resolved.length - 1; i++) {
    const curr = resolved[i]
    const next = resolved[i + 1]
    const dt = next.time - curr.time
    if (
      dt >= 0.01 &&
      dt <= 0.12 &&
      !curr.translation &&
      !next.translation &&
      isForeignScript(classifyLyricScript(curr.text)) &&
      classifyLyricScript(next.text) === 'ZH_ONLY'
    ) {
      patternSnapCount++
    }
  }

  let finalLines = resolved
  if (patternSnapCount >= 2) {
    const snapped: LyricLine[] = []
    for (let i = 0; i < resolved.length; i++) {
      const curr = resolved[i]
      const next = resolved[i + 1]
      const dt = next ? next.time - curr.time : 999
      if (
        next &&
        dt >= 0.01 &&
        dt <= 0.12 &&
        !curr.translation &&
        !next.translation &&
        isForeignScript(classifyLyricScript(curr.text)) &&
        classifyLyricScript(next.text) === 'ZH_ONLY'
      ) {
        snapped.push({
          ...curr,
          translation: next.text
        })
        i++ // consume next as translation of curr; never snap ZH forward to next foreign line
      } else {
        snapped.push(curr)
      }
    }
    finalLines = snapped
  }

  return filterSyncedJunkLines(finalLines)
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
