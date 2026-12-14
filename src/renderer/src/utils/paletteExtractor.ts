import type { WaveColorPreset } from '@shared/types'

export type RgbTuple = [number, number, number]

/**
 * Monochrome Deep-Lake Palette (single hue only — no multi-color mixing).
 */
export interface LakeTones {
  /** Deep water vignette corners: S 28%–45%, L 6%–10% */
  deep: RgbTuple
  /** Lake body pure tone: S 30%–48%, L 13%–18% */
  surface: RgbTuple
  /** Same-hue low-saturation bright ripple highlight: S 15%–25%, L 75%–88% */
  highlight: RgbTuple
}

export interface FluidPalette {
  /** The single dominant hue (degrees) of the current track */
  hue: number
  /** 3-step monochrome lake tones driving the WebGL water surface (Mode A) */
  lake: LakeTones
  /** Clean low-saturation Morandi base tone (S 22%-42%, L 45%-72%) for Mode B cover-follow */
  morandiCoverBase: RgbTuple
  /**
   * Back-compat same-hue tonal ramp (consumed by lyric card generator).
   * All 4 entries share the SAME hue — strictly no multi-hue blending.
   */
  blobs: [RgbTuple, RgbTuple, RgbTuple, RgbTuple]
  /** Soft same-hue ambient tint for the album cover's environmental shadow & companion accent */
  ambientGlow: RgbTuple
}

export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2

  if (max === min) {
    return [0, 0, l]
  }

  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h = 0

  if (max === rn) {
    h = (gn - bn) / d + (gn < bn ? 6 : 0)
  } else if (max === gn) {
    h = (bn - rn) / d + 2
  } else {
    h = (rn - gn) / d + 4
  }

  return [(h / 6) * 360, s, l]
}

export function hslToRgb(h: number, s: number, l: number): RgbTuple {
  const hn = (((h % 360) + 360) % 360) / 360

  if (s === 0) {
    const v = Math.round(l * 255)
    return [v, v, v]
  }

  const hue2rgb = (p: number, q: number, t: number): number => {
    let tn = t
    if (tn < 0) tn += 1
    if (tn > 1) tn -= 1
    if (tn < 1 / 6) return p + (q - p) * 6 * tn
    if (tn < 1 / 2) return q
    if (tn < 2 / 3) return p + (q - p) * (2 / 3 - tn) * 6
    return p
  }

  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q

  return [
    Math.round(hue2rgb(p, q, hn + 1 / 3) * 255),
    Math.round(hue2rgb(p, q, hn) * 255),
    Math.round(hue2rgb(p, q, hn - 1 / 3) * 255)
  ]
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val))
}

/**
 * Curated Morandi / Deep-Sea monochrome presets for Mode B ('wave') concentric ripples.
 */
export interface WavePresetMeta {
  id: WaveColorPreset
  label: string
  hex: string
  rgb: RgbTuple
  isDark: boolean
}

export const WAVE_COLOR_PRESETS: WavePresetMeta[] = [
  { id: 'mist-blue', label: '雾霾浅蓝', hex: '#8FB0C9', rgb: [143, 176, 201], isDark: false },
  { id: 'quiet-teal', label: '静谧青灰', hex: '#7D999E', rgb: [125, 153, 158], isDark: false },
  { id: 'twilight-rose', label: '暮光藕粉', hex: '#B89CA3', rgb: [184, 156, 163], isDark: false },
  { id: 'deep-ocean', label: '深海墨蓝', hex: '#1E3246', rgb: [30, 50, 70], isDark: true },
  { id: 'cover-morandi', label: '跟随封面', hex: '#8FB0C9', rgb: [143, 176, 201], isDark: false }
]

export function resolveWaveRippleColor(
  preset: WaveColorPreset,
  palette: FluidPalette
): { rgb: RgbTuple; isDark: boolean } {
  if (preset === 'cover-morandi') {
    const [, , l] = rgbToHsl(
      palette.morandiCoverBase[0],
      palette.morandiCoverBase[1],
      palette.morandiCoverBase[2]
    )
    return { rgb: palette.morandiCoverBase, isDark: l < 0.35 }
  }
  const found = WAVE_COLOR_PRESETS.find((p) => p.id === preset) ?? WAVE_COLOR_PRESETS[0]
  return { rgb: found.rgb, isDark: found.isDark }
}

/**
 * Builds the complete single-hue palette from one hue + calibrated saturation/lightness.
 */
function buildMonochromeLakePalette(
  hue: number,
  surfaceS: number,
  surfaceL: number,
  deepS: number,
  deepL: number,
  highlightS: number,
  highlightL: number,
  morandiCoverBase?: RgbTuple
): FluidPalette {
  const sS = clamp(surfaceS, 0.3, 0.48)
  const sL = clamp(surfaceL, 0.13, 0.18)
  const dS = clamp(deepS, 0.28, 0.45)
  const dL = clamp(deepL, 0.06, 0.1)
  const hS = clamp(highlightS, 0.15, 0.25)
  const hL = clamp(highlightL, 0.75, 0.88)

  const deep = hslToRgb(hue, dS, dL)
  const surface = hslToRgb(hue, sS, sL)
  const highlight = hslToRgb(hue, hS, hL)

  // Clean low-saturation Morandi tone for Mode B cover-follow: S 22%–42%, L 45%–72%
  const morandiS = clamp(0.22 + (sS - 0.3) * 1.0, 0.22, 0.42)
  const morandiL = clamp(0.45 + ((sL - 0.13) / 0.05) * 0.22, 0.45, 0.72)

  return {
    hue,
    lake: { deep, surface, highlight },
    morandiCoverBase: morandiCoverBase ?? hslToRgb(hue, morandiS, morandiL),
    blobs: [
      surface,
      deep,
      hslToRgb(hue, sS, clamp(sL + 0.07, 0.13, 0.26)),
      hslToRgb(hue, hS, 0.5)
    ],
    ambientGlow: hslToRgb(hue, clamp(sS + 0.08, 0.36, 0.55), 0.34)
  }
}

/** Fallback A — Premium deep-sea blue, surface hsl(208, 42%, 14%), Morandi fallback #8FB0C9 */
export const DEEP_SEA_BLUE_PALETTE: FluidPalette = buildMonochromeLakePalette(
  208,
  0.42,
  0.14,
  0.4,
  0.075,
  0.2,
  0.84,
  [143, 176, 201]
)

/** Fallback B — Tranquil blue-grey for grayscale / near-monochrome covers */
export const TRANQUIL_BLUE_GREY_PALETTE: FluidPalette = buildMonochromeLakePalette(
  214,
  0.3,
  0.15,
  0.28,
  0.07,
  0.15,
  0.82,
  [143, 176, 201]
)

export const DEFAULT_FLUID_PALETTE: FluidPalette = DEEP_SEA_BLUE_PALETTE

/**
 * Muddy pixel detector: murky yellow / olive / swamp-green / earthy brown.
 */
function isMuddyPixel(h: number, s: number, l: number): boolean {
  // Murky yellow → olive → swamp green
  if (h >= 40 && h <= 105 && s < 0.6) return true
  // Earthy brown / tan / khaki
  if (h >= 14 && h < 40 && (l < 0.42 || s < 0.5)) return true
  return false
}

/** Dominant hue landing in yellow / mud-green territory is always remapped to deep-sea blue */
function isDirtyDominantHue(h: number): boolean {
  return h >= 42 && h <= 100
}

interface HueBucket {
  weight: number
  sinSum: number
  cosSum: number
  sSum: number
  lSum: number
  count: number
}

const paletteCache = new Map<string, FluidPalette>()

/**
 * Extracts exactly ONE dominant hue from the album cover and generates a pure
 * monochrome 3-tier lake palette (deep / surface / highlight) in that hue.
 * - Rejects grey / white / black pixels and muddy yellow-green / brown pixels
 * - Dirty or near-grayscale dominant hue → premium deep-sea blue / tranquil blue-grey
 */
export async function extractPaletteFromCover(
  coverUrl: string | null | undefined
): Promise<FluidPalette> {
  if (!coverUrl) {
    return DEFAULT_FLUID_PALETTE
  }

  const cacheKey =
    coverUrl.length > 256
      ? `${coverUrl.slice(0, 128)}_${coverUrl.slice(-96)}_${coverUrl.length}`
      : coverUrl
  const cached = paletteCache.get(cacheKey)
  if (cached) return cached

  const remember = (result: FluidPalette): FluidPalette => {
    if (paletteCache.size > 60) {
      const oldestKey = paletteCache.keys().next().value
      if (oldestKey) paletteCache.delete(oldestKey)
    }
    paletteCache.set(cacheKey, result)
    return result
  }

  const sampleCanvas = document.createElement('canvas')
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image()
      image.crossOrigin = 'anonymous'
      image.onload = () => resolve(image)
      image.onerror = (err) => reject(err)
      image.src = coverUrl
    })

    const sampleSize = 56
    sampleCanvas.width = sampleSize
    sampleCanvas.height = sampleSize
    const ctx = sampleCanvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return DEFAULT_FLUID_PALETTE

    ctx.drawImage(img, 0, 0, sampleSize, sampleSize)
    const { data } = ctx.getImageData(0, 0, sampleSize, sampleSize)

    const BUCKET_COUNT = 24 // 15° per bucket
    const buckets: HueBucket[] = Array.from({ length: BUCKET_COUNT }, () => ({
      weight: 0,
      sinSum: 0,
      cosSum: 0,
      sSum: 0,
      lSum: 0,
      count: 0
    }))

    let totalPixels = 0
    let cleanChromaticCount = 0
    let muddyCount = 0

    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 180) continue
      totalPixels++

      const [h, s, l] = rgbToHsl(data[i], data[i + 1], data[i + 2])

      // Discard grey / white / black
      if (s < 0.16 || l < 0.08 || l > 0.9) continue

      // Discard murky yellow-green / earthy brown
      if (isMuddyPixel(h, s, l)) {
        muddyCount++
        continue
      }

      cleanChromaticCount++
      const idx = Math.min(BUCKET_COUNT - 1, Math.floor(h / (360 / BUCKET_COUNT)))
      const rad = (h * Math.PI) / 180
      const weight = Math.max(0.08, Math.pow(s, 1.3) * Math.max(0.3, 1 - Math.abs(l - 0.48) * 1.2))

      const b = buckets[idx]
      b.weight += weight
      b.sinSum += Math.sin(rad) * weight
      b.cosSum += Math.cos(rad) * weight
      b.sSum += s * weight
      b.lSum += l * weight
      b.count++
    }

    const minChromatic = Math.max(14, Math.round(totalPixels * 0.03))
    if (cleanChromaticCount < minChromatic) {
      // Predominantly muddy cover → deep-sea blue; predominantly grayscale → tranquil blue-grey
      return remember(muddyCount >= minChromatic ? DEEP_SEA_BLUE_PALETTE : TRANQUIL_BLUE_GREY_PALETTE)
    }

    // Merge each bucket with its two neighbours so the winning hue is a stable regional peak
    let bestIdx = -1
    let bestScore = 0
    for (let i = 0; i < BUCKET_COUNT; i++) {
      const score =
        buckets[i].weight +
        0.5 * buckets[(i + 1) % BUCKET_COUNT].weight +
        0.5 * buckets[(i - 1 + BUCKET_COUNT) % BUCKET_COUNT].weight
      if (score > bestScore) {
        bestScore = score
        bestIdx = i
      }
    }

    if (bestIdx < 0) {
      return remember(TRANQUIL_BLUE_GREY_PALETTE)
    }

    let sinSum = 0
    let cosSum = 0
    let sSum = 0
    let lSum = 0
    let wSum = 0
    for (const offset of [-1, 0, 1]) {
      const b = buckets[(bestIdx + offset + BUCKET_COUNT) % BUCKET_COUNT]
      sinSum += b.sinSum
      cosSum += b.cosSum
      sSum += b.sSum
      lSum += b.lSum
      wSum += b.weight
    }

    let hue = (Math.atan2(sinSum, cosSum) * 180) / Math.PI
    if (hue < 0) hue += 360
    const meanS = wSum > 0 ? sSum / wSum : 0.3
    const meanL = wSum > 0 ? lSum / wSum : 0.4

    if (isDirtyDominantHue(hue) || meanS < 0.2) {
      return remember(meanS < 0.2 ? TRANQUIL_BLUE_GREY_PALETTE : DEEP_SEA_BLUE_PALETTE)
    }

    // Calibrate into strict premium bands (same hue, 3 lightness steps)
    const surfaceS = 0.3 + clamp((meanS - 0.2) / 0.8, 0, 1) * 0.18
    const surfaceL = 0.13 + clamp(meanL, 0, 1) * 0.08
    const deepS = clamp(surfaceS * 0.94, 0.28, 0.45)
    const deepL = 0.06 + clamp(meanL, 0, 1) * 0.06
    const highlightS = 0.15 + ((surfaceS - 0.3) / 0.18) * 0.1
    const highlightL = 0.82

    // Strict Morandi cover-follow mapping: Saturation 22%–42%, Lightness 45%–72%
    const morandiS = clamp(0.22 + ((meanS - 0.2) / 0.8) * 0.2, 0.22, 0.42)
    const morandiL = clamp(0.45 + clamp(meanL, 0, 1) * 0.27, 0.45, 0.72)
    const morandiCoverBase = hslToRgb(hue, morandiS, morandiL)

    return remember(
      buildMonochromeLakePalette(
        hue,
        surfaceS,
        surfaceL,
        deepS,
        deepL,
        highlightS,
        highlightL,
        morandiCoverBase
      )
    )
  } catch {
    return DEFAULT_FLUID_PALETTE
  } finally {
    sampleCanvas.width = 0
    sampleCanvas.height = 0
  }
}
