export interface SplitDisplayLines {
  line1: string
  line2: string | null
  isTranslation: boolean
}

export interface KineticToken {
  text: string
  trailingSpace: boolean
}

const CJK_KANA_HANGUL_RE = /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g
const KANA_RE = /[\u3040-\u30ff]/
const LATIN_LETTER_RE = /[a-zA-Z]/g

const PUNCT_BREAK_CHARS = new Set([
  '，',
  '。',
  '、',
  '；',
  '：',
  '？',
  '！',
  ',',
  ';',
  '?',
  '!',
  '—',
  '·'
])

const JP_PARTICLES = new Set([
  'は',
  'が',
  'を',
  'に',
  'で',
  'と',
  'も',
  'の',
  'へ',
  'て',
  'だ'
])

const EN_CONJUNCTIONS_PREPS = new Set([
  'and',
  'but',
  'or',
  'so',
  'yet',
  'when',
  'where',
  'while',
  'if',
  'in',
  'on',
  'at',
  'with',
  'that',
  'for',
  'from',
  'to',
  'of',
  'as',
  'by',
  'into',
  'through',
  'until'
])

export function isPredominantlyLatin(text: string): boolean {
  const latinCount = (text.match(LATIN_LETTER_RE) ?? []).length
  const cjkCount = (text.match(CJK_KANA_HANGUL_RE) ?? []).length
  return latinCount >= 4 && latinCount > cjkCount * 1.5
}

export function hasJapaneseKana(text: string): boolean {
  return KANA_RE.test(text)
}

export function hasAnyCjk(text: string): boolean {
  return /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(text)
}

export interface FocalChunk {
  text: string
  isAccent: boolean
  weight: number
}

/**
 * Splits a primary lyric into 2-3 natural phrase chunks for Style 8 (Kinetic Focal),
 * alternating between bold accent chunks and light wide-spaced chunks.
 */
export function splitFocalChunks(text: string): FocalChunk[] {
  const clean = text.trim()
  if (!clean) return []

  // 1. Try splitting by natural commas / pauses / slashes first
  const rawParts = clean
    .split(/[，,、；;—]+/)
    .map((p) => p.trim())
    .filter(Boolean)

  let chunks: string[] = []
  if (rawParts.length >= 2 && rawParts.length <= 4) {
    chunks = rawParts.slice(0, 3)
    if (rawParts.length > 3) {
      chunks[2] = rawParts.slice(2).join(' ')
    }
  } else {
    // 2. If English/Latin multi-word, split into 2-3 balanced word groups
    const words = clean.split(/\s+/).filter(Boolean)
    if (words.length >= 4 && isPredominantlyLatin(clean)) {
      const targetGroups = words.length >= 7 ? 3 : 2
      const per = Math.ceil(words.length / targetGroups)
      for (let i = 0; i < words.length; i += per) {
        chunks.push(words.slice(i, i + per).join(' '))
      }
    } else if (clean.length >= 6) {
      // 3. CJK phrase without punctuation -> split cleanly into 2 or 3 halves
      const parts = clean.length >= 12 ? 3 : 2
      const step = Math.ceil(clean.length / parts)
      for (let i = 0; i < clean.length; i += step) {
        chunks.push(clean.slice(i, i + step))
      }
    } else {
      chunks = [clean]
    }
  }

  return chunks.map((chunkText, idx) => ({
    text: chunkText,
    // Alternate accent/light; if 3 chunks, make middle or outer focal accent
    isAccent: chunks.length === 3 ? idx === 1 || idx === 0 : idx === 0,
    weight: Math.max(1, chunkText.length)
  }))
}

export interface DriftAnchor {
  id: number
  leftPct: number
  topPct: number
  side: 'left' | 'right' | 'center'
  align: 'left' | 'right' | 'center'
}

export const CANVAS_DRIFT_ANCHORS: DriftAnchor[] = [
  { id: 0, leftPct: 16, topPct: 28, side: 'left', align: 'left' },    // ① Top-left quadrant
  { id: 1, leftPct: 56, topPct: 34, side: 'right', align: 'right' },  // ② Right-mid upper
  { id: 2, leftPct: 34, topPct: 48, side: 'center', align: 'center' },// ③ Golden center
  { id: 3, leftPct: 18, topPct: 62, side: 'left', align: 'left' },    // ④ Bottom-left quadrant
  { id: 4, leftPct: 52, topPct: 60, side: 'right', align: 'right' }   // ⑤ Bottom-right quadrant
]

/**
 * Deterministic pseudo-random anchor picker for Style 7 (Canvas Drift):
 * Guarantees two adjacent lines never land in the same zone and alternates left/right stereo feel.
 */
export function pickCanvasDriftAnchor(lyricIndex: number, prevAnchorId: number | null): DriftAnchor {
  const safeIdx = Math.max(0, lyricIndex)
  const preferLeft = safeIdx % 2 === 0
  const pool = CANVAS_DRIFT_ANCHORS.filter((a) => a.id !== prevAnchorId)
  const sideMatched = pool.filter((a) => (preferLeft ? a.side !== 'right' : a.side !== 'left'))
  const candidates = sideMatched.length > 0 ? sideMatched : pool
  const hash = ((safeIdx * 2654435761) >>> 0) % candidates.length
  return candidates[hash]
}

function isOrphanFragment(fragment: string): boolean {
  const trimmed = fragment.trim()
  if (!trimmed) return true
  if (isPredominantlyLatin(trimmed)) {
    const words = trimmed.split(/\s+/).filter(Boolean)
    return words.length < 2 && trimmed.length < 8
  }
  const cjkChars = (trimmed.match(CJK_KANA_HANGUL_RE) ?? []).length
  return cjkChars <= 2 && trimmed.length <= 3
}

/**
 * Splits a lyric line into 1 or 2 balanced semantic lines:
 * - Bilingual ("原词 + 翻译"): NEVER splits either line; returns line1 = original, line2 = translation.
 * - Monolingual long line (> 14 CJK chars OR > 7 English words):
 *   breaks at punctuation, Japanese particles, English conjunctions/prepositions, or center space,
 *   strictly preventing 1-2 character orphan lines.
 */
export function splitWaveDisplayLines(text: string, translation?: string): SplitDisplayLines {
  const cleanText = text.trim()
  const cleanTrans = translation?.trim()
  if (cleanTrans) {
    return { line1: cleanText, line2: cleanTrans, isTranslation: true }
  }

  const cjkCount = (cleanText.match(CJK_KANA_HANGUL_RE) ?? []).length
  const enWords = cleanText.split(/\s+/).filter((w) => /[a-zA-Z0-9]/.test(w))
  const isLongCjk = cjkCount > 14
  const isLongEn = enWords.length > 7

  if (!isLongCjk && !isLongEn && cleanText.length <= 42) {
    return { line1: cleanText, line2: null, isTranslation: false }
  }

  const len = cleanText.length
  const mid = len * 0.5
  const minIdx = Math.max(3, Math.floor(len * 0.28))
  const maxIdx = Math.min(len - 3, Math.ceil(len * 0.72))

  interface CandidateBreak {
    splitAt: number
    cost: number
  }
  const candidates: CandidateBreak[] = []

  // 1. Punctuation & spaces
  for (let i = minIdx; i <= maxIdx; i++) {
    const ch = cleanText[i]
    const distNorm = Math.abs(i - mid) / len
    if (PUNCT_BREAK_CHARS.has(ch)) {
      candidates.push({ splitAt: i + 1, cost: distNorm })
    } else if (ch === ' ') {
      // Check if the word right after space is an English conjunction/preposition
      const rest = cleanText.slice(i + 1)
      const nextWordMatch = /^([a-zA-Z']+)/.exec(rest)
      const isEnBreak = nextWordMatch && EN_CONJUNCTIONS_PREPS.has(nextWordMatch[1].toLowerCase())
      candidates.push({ splitAt: i, cost: distNorm + (isEnBreak ? 0.04 : 0.16) })
    }
  }

  // 2. Japanese particle break points (break AFTER particle when followed by non-kana/space/hiragana)
  if (hasJapaneseKana(cleanText)) {
    for (let i = minIdx; i <= maxIdx; i++) {
      const ch = cleanText[i]
      if (JP_PARTICLES.has(ch)) {
        const nextCh = cleanText[i + 1] ?? ''
        // Avoid breaking inside two-char particles like から/まで or before small kana/punctuation
        if (nextCh && !'っゃゅょー、。？！'.includes(nextCh)) {
          const distNorm = Math.abs(i + 1 - mid) / len
          candidates.push({ splitAt: i + 1, cost: distNorm + 0.08 })
        }
      }
    }
  }

  candidates.sort((a, b) => a.cost - b.cost)

  for (const cand of candidates) {
    const part1 = cleanText.slice(0, cand.splitAt).trim()
    const part2 = cleanText.slice(cand.splitAt).trim()
    if (!isOrphanFragment(part1) && !isOrphanFragment(part2)) {
      return { line1: part1, line2: part2, isTranslation: false }
    }
  }

  // Balanced fallback avoiding orphan tail
  let fallbackIdx = Math.ceil(len / 2)
  if (isPredominantlyLatin(cleanText) || enWords.length >= 4) {
    const spaceBefore = cleanText.lastIndexOf(' ', fallbackIdx)
    const spaceAfter = cleanText.indexOf(' ', fallbackIdx)
    if (spaceBefore > minIdx) fallbackIdx = spaceBefore
    else if (spaceAfter > 0 && spaceAfter < maxIdx) fallbackIdx = spaceAfter
  }

  const p1 = cleanText.slice(0, fallbackIdx).trim()
  const p2 = cleanText.slice(fallbackIdx).trim()
  if (isOrphanFragment(p1) || isOrphanFragment(p2)) {
    return { line1: cleanText, line2: null, isTranslation: false }
  }

  return { line1: p1, line2: p2, isTranslation: false }
}

const TOKEN_SCAN_RE =
  /([\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af][，。、；：？！,.!?;:…」』）】]*)|([a-zA-Z0-9]+(?:['’-][a-zA-Z0-9]+)*[,.!?;:'"’”)]*)|(\S+)/g

/**
 * Smart Kinetic Tokenizer:
 * - CJK characters are split per-character.
 * - English / Latin words are kept intact as whole words (never broken mid-word).
 * - Preserves `trailingSpace` cleanly for controlled `marginRight: 0.28em` (zero leading/trailing artifact).
 * - Respects `maxTokens` so total active + exiting spans stay strictly <= 80.
 */
export function tokenizeKineticUnits(text: string, maxTokens = 38): KineticToken[] {
  const clean = text.trim()
  if (!clean) return []

  const tokens: KineticToken[] = []
  TOKEN_SCAN_RE.lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = TOKEN_SCAN_RE.exec(clean)) !== null) {
    const tokenText = match[0]
    const endIdx = match.index + tokenText.length
    const hasSpaceAfter = endIdx < clean.length && /\s/.test(clean[endIdx])
    tokens.push({
      text: tokenText,
      trailingSpace: hasSpaceAfter
    })
  }

  if (tokens.length <= maxTokens) {
    return tokens
  }

  const groupSize = Math.ceil(tokens.length / maxTokens)
  const compacted: KineticToken[] = []
  for (let i = 0; i < tokens.length; i += groupSize) {
    const slice = tokens.slice(i, i + groupSize)
    const mergedText = slice
      .map((t, idx) => (t.trailingSpace && idx < slice.length - 1 ? `${t.text} ` : t.text))
      .join('')
    compacted.push({
      text: mergedText,
      trailingSpace: slice[slice.length - 1].trailingSpace
    })
  }
  return compacted
}
