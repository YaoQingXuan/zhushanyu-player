import type { WaveLyricStyle } from '@shared/types'

export interface MoodRouteResult {
  style: WaveLyricStyle
  bpm: number | null
  source: 'metadata' | 'audio-transient' | 'rms-fallback'
  label: string
}

const STYLE_NAMES: Record<WaveLyricStyle, string> = {
  'kinetic-ripple': '涟漪逐字',
  'editorial-cinema': '电影诗行',
  'depth-horizon': '时空纵深'
}

const SLOW_GENRE_RE =
  /\b(?:ballad|acoustic|classical|folk|ambient|ost|soundtrack|lofi|lo-fi|piano|jazz|chill)\b|(?:抒情|民谣|古典|原声|轻音乐|纯音乐|爵士)/i
const FAST_GENRE_RE =
  /\b(?:rock|electronic|dance|edm|hip-hop|hiphop|rap|metal|house|techno|synthwave|trance|punk|disco)\b|(?:摇滚|电音|电子|舞曲|说唱|金属)/i

export function routeStyleByBpm(bpm: number): WaveLyricStyle {
  if (bpm < 92) return 'editorial-cinema'
  if (bpm < 122) return 'depth-horizon'
  return 'kinetic-ripple'
}

export function formatAutoRoutingNotice(res: MoodRouteResult): string {
  const styleName = STYLE_NAMES[res.style]
  if (res.bpm !== null && res.bpm > 0) {
    return `自动 · ${styleName} · ${Math.round(res.bpm)} BPM`
  }
  return res.style === 'editorial-cinema'
    ? `自动 · ${styleName} · 抒情`
    : res.style === 'depth-horizon'
      ? `自动 · ${styleName} · 中速`
      : `自动 · ${styleName} · 律动`
}

/**
 * Priority 1: Direct metadata classification from common.bpm and common.genre.
 * Returns null when BPM is absent and genre is ambiguous/missing, triggering Priority 2 audio estimation.
 */
export function resolveMoodFromMetadata(
  bpm: number | null | undefined,
  genres: string[] | undefined
): MoodRouteResult | null {
  const hasBpm = typeof bpm === 'number' && Number.isFinite(bpm) && bpm > 0
  const genreJoined = (genres ?? []).join(' ')

  if (hasBpm) {
    // If genre explicitly marks a lyrical ballad/OST and BPM isn't clearly fast dance, honor editorial cinema
    if (SLOW_GENRE_RE.test(genreJoined) && bpm! < 116) {
      return {
        style: 'editorial-cinema',
        bpm: Math.round(bpm!),
        source: 'metadata',
        label: formatAutoRoutingNotice({
          style: 'editorial-cinema',
          bpm: Math.round(bpm!),
          source: 'metadata',
          label: ''
        })
      }
    }
    const style = routeStyleByBpm(bpm!)
    const res: MoodRouteResult = { style, bpm: Math.round(bpm!), source: 'metadata', label: '' }
    res.label = formatAutoRoutingNotice(res)
    return res
  }

  if (genreJoined) {
    if (SLOW_GENRE_RE.test(genreJoined)) {
      const res: MoodRouteResult = {
        style: 'editorial-cinema',
        bpm: null,
        source: 'metadata',
        label: ''
      }
      res.label = formatAutoRoutingNotice(res)
      return res
    }
    if (FAST_GENRE_RE.test(genreJoined)) {
      const res: MoodRouteResult = {
        style: 'kinetic-ripple',
        bpm: null,
        source: 'metadata',
        label: ''
      }
      res.label = formatAutoRoutingNotice(res)
      return res
    }
  }

  return null
}

/**
 * Priority 2: Lightweight 4-second low-frequency (20-150Hz) transient & RMS estimator.
 * Folds peak intervals into [60, 180] BPM and takes the median; zero heavy DSP dependencies.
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

  /**
   * Feeds one frame of 3-band energies while audio is actively playing.
   * Returns a MoodRouteResult once 4.0 seconds of samples have been collected.
   */
  public pushSample(nowMs: number, bass: number, mid: number, treble: number): MoodRouteResult | null {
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

    const frameRms = Math.sqrt((bass * bass * 0.5 + mid * mid * 0.35 + treble * treble * 0.15))
    this.rmsAccum += frameRms
    this.sampleCount++

    // Adaptive moving average for low-frequency envelope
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
    return this.finalizeEstimate()
  }

  private finalizeEstimate(): MoodRouteResult {
    const avgRms = this.sampleCount > 0 ? this.rmsAccum / this.sampleCount : 0
    const candidates: number[] = []

    for (let i = 1; i < this.peakTimestampsMs.length; i++) {
      const intervalSec = (this.peakTimestampsMs[i] - this.peakTimestampsMs[i - 1]) / 1000
      if (intervalSec <= 0.15 || intervalSec > 2.2) continue
      let bpm = 60 / intervalSec
      // Octave folding strictly into [60, 180]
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
      const style = routeStyleByBpm(medianBpm)
      const res: MoodRouteResult = {
        style,
        bpm: medianBpm,
        source: 'audio-transient',
        label: ''
      }
      res.label = formatAutoRoutingNotice(res)
      return res
    }

    // Sparse beats / calm ambient or ballad fallback via average RMS loudness
    const fallbackStyle: WaveLyricStyle =
      avgRms < 0.18 ? 'editorial-cinema' : avgRms < 0.34 ? 'depth-horizon' : 'kinetic-ripple'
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
