import type { WaveLyricStyle } from '@shared/types'

export interface MoodRouteResult {
  style: WaveLyricStyle
  bpm: number | null
  source: 'metadata' | 'audio-transient' | 'rms-fallback'
  label: string
}

export interface MoodRouteContext {
  trackSeed?: string
  hasCjk?: boolean
}

const STYLE_NAMES: Record<WaveLyricStyle, string> = {
  'kinetic-ripple': '涟漪逐字',
  'editorial-cinema': '电影诗行',
  'depth-horizon': '时空纵深',
  'vertical-poetic': '东方竖排',
  'swiss-editorial': '瑞士海报',
  'phantom-echo': '巨字水印',
  'canvas-drift': '留白漫游',
  'kinetic-focal': '焦点重音'
}

const SLOW_GENRE_RE =
  /\b(?:ballad|acoustic|classical|folk|ambient|ost|soundtrack|lofi|lo-fi|piano|jazz|chill)\b|(?:抒情|民谣|古典|原声|轻音乐|纯音乐|爵士)/i
const FAST_GENRE_RE =
  /\b(?:rock|electronic|dance|edm|hip-hop|hiphop|rap|metal|house|techno|synthwave|trance|punk|disco)\b|(?:摇滚|电音|电子|舞曲|说唱|金属)/i

function stableHash(seed: string): number {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/**
 * Smart multi-style auto router:
 * - CJK slow / folk / ballad -> alternates deterministically between Vertical Poetic & Editorial Cinema
 * - English/Latin slow / jazz / ambient -> prefers Canvas Drift or Editorial Cinema
 * - Mid-tempo Pop / R&B / Indie -> prefers Phantom Echo or Swiss Editorial (with Depth Horizon)
 * - Fast / Electronic / Rock / Rap -> prefers Kinetic Focal or Kinetic Ripple
 */
export function routeStyleByBpmAndContext(
  _bpm: number | null,
  energyTier: 'slow' | 'mid' | 'fast',
  ctx?: MoodRouteContext
): WaveLyricStyle {
  const hash = stableHash(ctx?.trackSeed || 'aether')
  const isCjk = Boolean(ctx?.hasCjk)

  if (energyTier === 'slow') {
    if (isCjk) {
      return hash % 2 === 0 ? 'vertical-poetic' : 'editorial-cinema'
    }
    return hash % 2 === 0 ? 'canvas-drift' : 'editorial-cinema'
  }

  if (energyTier === 'mid') {
    const mod = hash % 5
    if (mod <= 1) return 'phantom-echo'
    if (mod <= 3) return 'swiss-editorial'
    return 'depth-horizon'
  }

  return hash % 2 === 0 ? 'kinetic-focal' : 'kinetic-ripple'
}

export function routeStyleByBpm(bpm: number, ctx?: MoodRouteContext): WaveLyricStyle {
  const tier = bpm < 92 ? 'slow' : bpm < 122 ? 'mid' : 'fast'
  return routeStyleByBpmAndContext(bpm, tier, ctx)
}

export function formatAutoRoutingNotice(res: MoodRouteResult): string {
  const styleName = STYLE_NAMES[res.style]
  if (res.bpm !== null && res.bpm > 0) {
    return `自动 · ${styleName} · ${Math.round(res.bpm)} BPM`
  }
  return res.style === 'editorial-cinema' ||
    res.style === 'vertical-poetic' ||
    res.style === 'canvas-drift'
    ? `自动 · ${styleName} · 抒情`
    : res.style === 'phantom-echo' ||
        res.style === 'swiss-editorial' ||
        res.style === 'depth-horizon'
      ? `自动 · ${styleName} · 中速`
      : `自动 · ${styleName} · 律动`
}

/**
 * Priority 1: Direct metadata classification from common.bpm and common.genre.
 */
export function resolveMoodFromMetadata(
  bpm: number | null | undefined,
  genres: string[] | undefined,
  ctx?: MoodRouteContext
): MoodRouteResult | null {
  const hasBpm = typeof bpm === 'number' && Number.isFinite(bpm) && bpm > 0
  const genreJoined = (genres ?? []).join(' ')

  if (hasBpm) {
    if (SLOW_GENRE_RE.test(genreJoined) && bpm! < 116) {
      const style = routeStyleByBpmAndContext(Math.round(bpm!), 'slow', ctx)
      const res: MoodRouteResult = {
        style,
        bpm: Math.round(bpm!),
        source: 'metadata',
        label: ''
      }
      res.label = formatAutoRoutingNotice(res)
      return res
    }
    const style = routeStyleByBpm(bpm!, ctx)
    const res: MoodRouteResult = { style, bpm: Math.round(bpm!), source: 'metadata', label: '' }
    res.label = formatAutoRoutingNotice(res)
    return res
  }

  if (genreJoined) {
    if (SLOW_GENRE_RE.test(genreJoined)) {
      const style = routeStyleByBpmAndContext(null, 'slow', ctx)
      const res: MoodRouteResult = { style, bpm: null, source: 'metadata', label: '' }
      res.label = formatAutoRoutingNotice(res)
      return res
    }
    if (FAST_GENRE_RE.test(genreJoined)) {
      const style = routeStyleByBpmAndContext(null, 'fast', ctx)
      const res: MoodRouteResult = { style, bpm: null, source: 'metadata', label: '' }
      res.label = formatAutoRoutingNotice(res)
      return res
    }
  }

  return null
}

/**
 * Priority 2: Lightweight 4-second low-frequency (20-150Hz) transient & RMS estimator.
 */
export class TransientBpmEstimator {
  private elapsedMs = 0
  private lastSampleMs = 0
  private movingAvgBass = 0
  private prevBass = 0
  private lastPeakMs = -999
  private peakTimestampsMs: number[] = []
  private rmsAccum = 0
  private sampleCount = 0
  private finished = false

  public reset(): void {
    this.elapsedMs = 0
    this.lastSampleMs = 0
    this.movingAvgBass = 0
    this.prevBass = 0
    this.lastPeakMs = -999
    this.peakTimestampsMs = []
    this.rmsAccum = 0
    this.sampleCount = 0
    this.finished = false
  }

  public isFinished(): boolean {
    return this.finished
  }

  public pushSample(
    nowMs: number,
    bass: number,
    mid: number,
    treble: number,
    ctx?: MoodRouteContext
  ): MoodRouteResult | null {
    if (this.finished) return null

    if (this.lastSampleMs === 0) {
      this.lastSampleMs = nowMs
      this.movingAvgBass = bass
      this.prevBass = bass
      return null
    }

    const dtMs = Math.min(120, Math.max(8, nowMs - this.lastSampleMs))
    this.lastSampleMs = nowMs
    this.elapsedMs += dtMs

    const frameRms = Math.sqrt(bass * bass * 0.5 + mid * mid * 0.35 + treble * treble * 0.15)
    this.rmsAccum += frameRms
    this.sampleCount++

    this.movingAvgBass = this.movingAvgBass * 0.86 + bass * 0.14

    const isPeak =
      bass > this.movingAvgBass + 0.065 &&
      bass > 0.16 &&
      bass >= this.prevBass &&
      this.elapsedMs - this.lastPeakMs >= 250

    if (isPeak) {
      this.lastPeakMs = this.elapsedMs
      this.peakTimestampsMs.push(this.elapsedMs)
    }

    this.prevBass = bass

    if (this.elapsedMs < 4000) {
      return null
    }

    this.finished = true
    return this.finalizeEstimate(ctx)
  }

  private finalizeEstimate(ctx?: MoodRouteContext): MoodRouteResult {
    const avgRms = this.sampleCount > 0 ? this.rmsAccum / this.sampleCount : 0
    const candidates: number[] = []

    for (let i = 1; i < this.peakTimestampsMs.length; i++) {
      const intervalSec = (this.peakTimestampsMs[i] - this.peakTimestampsMs[i - 1]) / 1000
      if (intervalSec <= 0.15 || intervalSec > 2.2) continue
      let bpm = 60 / intervalSec
      while (bpm < 60) bpm *= 2
      while (bpm > 180) bpm /= 2
      candidates.push(bpm)
    }

    if (candidates.length >= 3) {
      candidates.sort((a, b) => a - b)
      const midIdx = Math.floor(candidates.length / 2)
      const medianBpm = Math.round(
        candidates.length % 2 === 1
          ? candidates[midIdx]
          : (candidates[midIdx - 1] + candidates[midIdx]) * 0.5
      )
      const style = routeStyleByBpm(medianBpm, ctx)
      const res: MoodRouteResult = {
        style,
        bpm: medianBpm,
        source: 'audio-transient',
        label: ''
      }
      res.label = formatAutoRoutingNotice(res)
      return res
    }

    const tier = avgRms < 0.18 ? 'slow' : avgRms < 0.34 ? 'mid' : 'fast'
    const fallbackStyle = routeStyleByBpmAndContext(null, tier, ctx)
    const res: MoodRouteResult = {
      style: fallbackStyle,
      bpm: null,
      source: 'rms-fallback',
      label: ''
    }
    res.label = formatAutoRoutingNotice(res)
    return res
  }
}
