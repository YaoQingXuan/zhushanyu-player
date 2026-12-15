import { renderGate } from './RenderGate'

export interface AudioEngineSnapshot {
  isPlaying: boolean
  isBuffering: boolean
  currentTime: number
  duration: number
  volume: number
  muted: boolean
  error: string | null
}

/**
 * Decoupled 3-band normalized energies (strictly 0.0 - 1.0)
 * - bass:   20Hz - 150Hz   (kick & bassline)
 * - mid:    250Hz - 2000Hz (vocals & lead instruments)
 * - treble: 4000Hz+        (cymbals & crisp overtones)
 */
export interface AudioBandEnergies {
  bass: number
  mid: number
  treble: number
}

export interface AdaptiveBeatEvent {
  kind: 'kick' | 'mid' | 'ambient'
  side: 'left' | 'right' | 'both'
  intensity: number
}

export type AudioEngineEvents = {
  onStateChange?: (snapshot: AudioEngineSnapshot) => void
  onTimeUpdate?: (currentTime: number, duration: number) => void
  onEnded?: () => void
  onError?: (message: string) => void
}

// Asymmetric EMA physical damping constants (calibrated to 60Hz reference frame)
const BASS_ATTACK_RETENTION = 0.32   // Fast attack (~68% per frame) to catch kick drum transients
const MID_ATTACK_RETENTION = 0.46    // Smooth vocal/melody attack
const TREBLE_ATTACK_RETENTION = 0.44 // Crisp shimmer attack without single-frame spike twitch
const LIQUID_RELEASE_RETENTION = 0.82 // Slow ~0.82 damping release for liquid fallback feel

function clamp01(val: number): number {
  return val < 0 ? 0 : val > 1 ? 1 : val
}

/**
 * AudioEngine Singleton
 *
 * Encapsulates HTMLAudioElement, Web Audio API AudioContext, MediaElementAudioSourceNode,
 * GainNode, AnalyserNode (fftSize = 1024), and 3-band asymmetric EMA physical damping filter
 * outside React's component lifecycle.
 *
 * Respects RenderGate: cancels its rAF time ticker immediately when window is minimized/hidden
 * while native HTMLAudioElement playback & track progression continue uninterrupted.
 */
class AudioEngine {
  private readonly audio: HTMLAudioElement
  private audioContext: AudioContext | null = null
  private sourceNode: MediaElementAudioSourceNode | null = null
  private analyserNode: AnalyserNode | null = null
  private channelSplitter: ChannelSplitterNode | null = null
  private leftAnalyser: AnalyserNode | null = null
  private rightAnalyser: AnalyserNode | null = null
  private gainNode: GainNode | null = null
  private frequencyBuffer: Uint8Array<ArrayBuffer> | null = null
  private leftTimeBuffer: Uint8Array<ArrayBuffer> | null = null
  private rightTimeBuffer: Uint8Array<ArrayBuffer> | null = null

  private listeners = new Set<AudioEngineEvents>()
  private rafId: number | null = null
  private loadRequestId = 0
  private fadePauseTimer: number | null = null
  private fadeToken = 0
  private _isFadingOut = false
  private sleepFadeScale = 1
  private deviceChangeTimer: number | null = null
  private contextCallbacks = new Set<(ctx: AudioContext) => void>()

  private _volume = 0.8
  private _muted = false
  private _isBuffering = false
  private _error: string | null = null

  // Smoothed 3-band EMA state & reusable output object (zero per-frame GC)
  private smoothedBands: AudioBandEnergies = { bass: 0, mid: 0, treble: 0 }
  private lastBandSampleTime = 0

  // Adaptive ~0.75s (45-frame) rolling onset & stereo alternation state
  private avgLow = 0.06
  private avgMid = 0.05
  private lastBeatSampleTime = 0
  private lastBeatTriggerTime = 0
  private nextAltSide: 'left' | 'right' = 'left'

  constructor() {
    ;(window as unknown as { __AETHER_AUDIO_ENGINE_CREATED__?: boolean }).__AETHER_AUDIO_ENGINE_CREATED__ =
      true
    this.audio = new Audio()
    // Must be set BEFORE assigning src so Web Audio API AnalyserNode is never CORS-tainted
    this.audio.crossOrigin = 'anonymous'
    this.audio.preload = 'auto'
    this.audio.volume = this._volume

    this.bindAudioElementEvents()
    this.bindDeviceChangeRecovery()

    // Zero-GPU background gate: halt rAF ticker when hidden/minimized, resume when visible
    renderGate.subscribe((active) => {
      if (!active) {
        this.stopTicker()
      } else if (!this.audio.paused && !this.audio.ended) {
        this.emitTime()
        this.startTicker()
      }
    })
  }

  public static buildStreamUrl(filePath: string): string {
    return `local-audio://track/stream?path=${encodeURIComponent(filePath)}`
  }

  /**
   * Lazily initializes the Web Audio API graph ONCE on first playback gesture.
   * Uses fftSize = 1024 (512 frequency bins) for crisp 3-band decoupling.
   */
  private async ensureAudioGraph(): Promise<void> {
    if (!this.audioContext) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      const ctx = new AudioCtx()
      const source = ctx.createMediaElementSource(this.audio)
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 1024
      // Low internal FFT smoothing so kick transients remain intact for our asymmetric EMA filter
      analyser.smoothingTimeConstant = 0.25

      const gain = ctx.createGain()
      gain.gain.value = this._muted ? 0 : this._volume

      source.connect(analyser)
      analyser.connect(gain)
      gain.connect(ctx.destination)

      this.audio.volume = 1
      this.audio.muted = false

      this.audioContext = ctx
      this.sourceNode = source
      this.analyserNode = analyser
      this.gainNode = gain
      this.frequencyBuffer = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount))
      this.attachStereoSplitters()
      for (const cb of this.contextCallbacks) {
        cb(ctx)
      }
    }

    if (this.audioContext.state === 'suspended') {
      await this.audioContext.resume()
    }
  }

  private attachStereoSplitters(): void {
    if (!this.audioContext || !this.sourceNode || this.channelSplitter) return
    const splitter = this.audioContext.createChannelSplitter(2)
    const left = this.audioContext.createAnalyser()
    const right = this.audioContext.createAnalyser()
    left.fftSize = 256
    right.fftSize = 256
    left.smoothingTimeConstant = 0.3
    right.smoothingTimeConstant = 0.3

    this.sourceNode.connect(splitter)
    splitter.connect(left, 0)
    splitter.connect(right, 1)

    this.channelSplitter = splitter
    this.leftAnalyser = left
    this.rightAnalyser = right
    this.leftTimeBuffer = new Uint8Array(new ArrayBuffer(left.fftSize))
    this.rightTimeBuffer = new Uint8Array(new ArrayBuffer(right.fftSize))
  }

  public async ensureContext(): Promise<AudioContext> {
    await this.ensureAudioGraph()
    return this.audioContext!
  }

  public getAudioContext(): AudioContext | null {
    return this.audioContext
  }

  public onAudioContextReady(cb: (ctx: AudioContext) => void): () => void {
    this.contextCallbacks.add(cb)
    if (this.audioContext) cb(this.audioContext)
    return () => {
      this.contextCallbacks.delete(cb)
    }
  }

  private getTargetGain(): number {
    return this._muted ? 0 : this._volume * this.sleepFadeScale
  }

  private clearPauseFadeTimer(): void {
    if (this.fadePauseTimer !== null) {
      window.clearTimeout(this.fadePauseTimer)
      this.fadePauseTimer = null
    }
    this._isFadingOut = false
  }

  private bindDeviceChangeRecovery(): void {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.addEventListener !== 'function'
    ) {
      return
    }
    navigator.mediaDevices.addEventListener('devicechange', () => {
      if (this.deviceChangeTimer !== null) {
        window.clearTimeout(this.deviceChangeTimer)
      }
      this.deviceChangeTimer = window.setTimeout(() => {
        this.deviceChangeTimer = null
        void this.recoverAfterDeviceChange()
      }, 500)
    })
  }

  private async recoverAfterDeviceChange(): Promise<void> {
    if (this.audio.paused || this.audio.ended || this._isFadingOut) return
    try {
      if (this.audioContext && this.audioContext.state !== 'running') {
        await this.audioContext.resume()
      }
      const beforeTime = this.audio.currentTime
      window.setTimeout(() => {
        if (this.audio.paused || this.audio.ended || this._isFadingOut) return
        if (Math.abs(this.audio.currentTime - beforeTime) < 0.015) {
          this.audio.currentTime = beforeTime
          void this.audio.play().catch(() => {})
        }
      }, 180)
    } catch {
      // Ignore transient device enumeration errors
    }
  }

  /**
   * Ensures existing HMR-preserved AudioEngine upgrades to fftSize = 1024 + stereo splitters seamlessly.
   */
  public syncAnalyserConfiguration(): void {
    if (this.analyserNode && this.analyserNode.fftSize !== 1024) {
      this.analyserNode.fftSize = 1024
      this.analyserNode.smoothingTimeConstant = 0.25
      this.frequencyBuffer = new Uint8Array(new ArrayBuffer(this.analyserNode.frequencyBinCount))
    }
    this.attachStereoSplitters()
  }

  private bindAudioElementEvents(): void {
    this.audio.addEventListener('play', () => {
      this._error = null
      this.startTicker()
      this.emitState()
    })

    this.audio.addEventListener('pause', () => {
      this.stopTicker()
      this.emitState()
    })

    this.audio.addEventListener('loadedmetadata', () => {
      this.emitTime()
      this.emitState()
    })

    this.audio.addEventListener('durationchange', () => {
      this.emitTime()
      this.emitState()
    })

    this.audio.addEventListener('timeupdate', () => {
      // Keeps currentTime & lyric index accurate even while minimized with rAF stopped
      this.emitTime()
    })

    this.audio.addEventListener('waiting', () => {
      this._isBuffering = true
      this.emitState()
    })

    this.audio.addEventListener('canplay', () => {
      if (this._isBuffering) {
        this._isBuffering = false
        this.emitState()
      }
    })

    this.audio.addEventListener('playing', () => {
      this._isBuffering = false
      this.startTicker()
      this.emitState()
    })

    this.audio.addEventListener('ended', () => {
      this.stopTicker()
      this.emitState()
      for (const listener of this.listeners) {
        listener.onEnded?.()
      }
    })

    this.audio.addEventListener('error', () => {
      this.stopTicker()
      this._isBuffering = false
      const mediaErr = this.audio.error
      const message = mediaErr
        ? `音频解码或读取异常 (Code ${mediaErr.code})`
        : '未知音频播放错误'
      this._error = message
      this.emitState()
      for (const listener of this.listeners) {
        listener.onError?.(message)
      }
    })
  }

  private startTicker(): void {
    if (this.rafId !== null || !renderGate.isActive()) return
    const tick = (): void => {
      if (!renderGate.isActive() || this.audio.paused || this.audio.ended) {
        this.rafId = null
        return
      }
      this.emitTime()
      this.rafId = window.requestAnimationFrame(tick)
    }
    this.rafId = window.requestAnimationFrame(tick)
  }

  private stopTicker(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId)
      this.rafId = null
    }
  }

  private emitTime(): void {
    const currentTime = Number.isFinite(this.audio.currentTime) ? this.audio.currentTime : 0
    const duration = Number.isFinite(this.audio.duration) ? this.audio.duration : 0
    for (const listener of this.listeners) {
      listener.onTimeUpdate?.(currentTime, duration)
    }
  }

  private emitState(): void {
    const snap = this.getSnapshot()
    for (const listener of this.listeners) {
      listener.onStateChange?.(snap)
    }
  }

  public getSnapshot(): AudioEngineSnapshot {
    return {
      isPlaying: !this.audio.paused && !this.audio.ended,
      isBuffering: this._isBuffering,
      currentTime: Number.isFinite(this.audio.currentTime) ? this.audio.currentTime : 0,
      duration: Number.isFinite(this.audio.duration) ? this.audio.duration : 0,
      volume: this._volume,
      muted: this._muted,
      error: this._error
    }
  }

  public subscribe(events: AudioEngineEvents): () => void {
    this.listeners.add(events)
    return () => {
      this.listeners.delete(events)
    }
  }

  public async loadTrack(filePath: string, autoPlay = true): Promise<void> {
    const currentReqId = ++this.loadRequestId
    this.clearPauseFadeTimer()
    const token = ++this.fadeToken
    this._error = null
    this._isBuffering = true
    this.stopTicker()

    const nextUrl = AudioEngine.buildStreamUrl(filePath)
    this.audio.pause()
    this.audio.src = nextUrl
    this.audio.load()
    this.emitState()

    if (!autoPlay) {
      this._isBuffering = false
      this.emitState()
      return
    }

    try {
      await this.ensureAudioGraph()
      if (currentReqId !== this.loadRequestId || token !== this.fadeToken) return
      if (this.gainNode && this.audioContext) {
        const now = this.audioContext.currentTime
        const target = Math.max(0.0001, this.getTargetGain())
        this.gainNode.gain.cancelScheduledValues(now)
        this.gainNode.gain.setValueAtTime(0.0001, now)
        this.gainNode.gain.linearRampToValueAtTime(target, now + 0.12)
      }
      await this.audio.play()
    } catch (err) {
      if (currentReqId !== this.loadRequestId) return
      if (err instanceof DOMException && err.name === 'AbortError') {
        return
      }
      this._isBuffering = false
      this._error = err instanceof Error ? err.message : '播放启动失败'
      this.emitState()
    }
  }

  public async play(): Promise<void> {
    if (!this.audio.src) return
    this.clearPauseFadeTimer()
    const token = ++this.fadeToken
    try {
      await this.ensureAudioGraph()
      if (token !== this.fadeToken) return
      if (this.gainNode && this.audioContext) {
        const now = this.audioContext.currentTime
        const currentGain = Math.max(0.0001, this.gainNode.gain.value)
        const startGain = this.audio.paused ? 0.0001 : currentGain
        const target = Math.max(0.0001, this.getTargetGain())
        this.gainNode.gain.cancelScheduledValues(now)
        this.gainNode.gain.setValueAtTime(startGain, now)
        this.gainNode.gain.linearRampToValueAtTime(target, now + 0.12)
      }
      if (this.audio.paused || this.audio.ended) {
        await this.audio.play()
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      this._error = err instanceof Error ? err.message : '播放失败'
      this.emitState()
    }
  }

  public pause(): void {
    if (this.audio.paused) return
    if (!this.gainNode || !this.audioContext) {
      this.audio.pause()
      return
    }
    this.clearPauseFadeTimer()
    const token = ++this.fadeToken
    this._isFadingOut = true
    const now = this.audioContext.currentTime
    const startVal = Math.max(0.0001, this.gainNode.gain.value)
    this.gainNode.gain.cancelScheduledValues(now)
    this.gainNode.gain.setValueAtTime(startVal, now)
    this.gainNode.gain.linearRampToValueAtTime(0.0001, now + 0.12)

    this.fadePauseTimer = window.setTimeout(() => {
      if (token !== this.fadeToken) return
      this.fadePauseTimer = null
      this._isFadingOut = false
      this.audio.pause()
    }, 125)
  }

  public async togglePlay(): Promise<void> {
    if (this.audio.paused || this.audio.ended || this._isFadingOut) {
      await this.play()
    } else {
      this.pause()
    }
  }

  public seek(targetSeconds: number): void {
    if (!this.audio.src || !Number.isFinite(targetSeconds)) return
    const maxDuration = Number.isFinite(this.audio.duration) ? this.audio.duration : targetSeconds
    const clamped = Math.max(0, Math.min(targetSeconds, maxDuration || targetSeconds))
    this.audio.currentTime = clamped
    this.emitTime()
  }

  public setSleepFadeMultiplier(multiplier: number): void {
    this.sleepFadeScale = Math.max(0, Math.min(1, multiplier))
    if (this.gainNode && this.audioContext && !this._isFadingOut) {
      const target = this.getTargetGain()
      this.gainNode.gain.setTargetAtTime(target, this.audioContext.currentTime, 0.025)
    } else if (!this.gainNode) {
      this.audio.volume = this.getTargetGain()
    }
  }

  public setVolume(volume: number): void {
    const clamped = Math.max(0, Math.min(1, volume))
    this._volume = clamped
    if (clamped > 0 && this._muted) {
      this._muted = false
    }

    if (this.gainNode && this.audioContext && !this._isFadingOut) {
      const target = this.getTargetGain()
      this.gainNode.gain.setTargetAtTime(target, this.audioContext.currentTime, 0.012)
    } else if (!this.gainNode) {
      this.audio.volume = this.getTargetGain()
    }
    this.emitState()
  }

  public setMuted(muted: boolean): void {
    this._muted = muted
    if (this.gainNode && this.audioContext && !this._isFadingOut) {
      const target = this.getTargetGain()
      this.gainNode.gain.setTargetAtTime(target, this.audioContext.currentTime, 0.012)
    } else if (!this.gainNode) {
      this.audio.muted = this._muted
    }
    this.emitState()
  }

  public toggleMute(): void {
    this.setMuted(!this._muted)
  }

  public getFrequencyData(): Uint8Array | null {
    if (!this.analyserNode || !this.frequencyBuffer) return null
    this.analyserNode.getByteFrequencyData(this.frequencyBuffer)
    return this.frequencyBuffer
  }

  private computeBandRms(
    buf: Uint8Array,
    minHz: number,
    maxHz: number,
    binHz: number
  ): number {
    const maxBinIndex = buf.length - 1
    // Exclude bin 0 DC offset
    const startBin = Math.max(1, Math.min(maxBinIndex, Math.floor(minHz / binHz)))
    const endBin = Math.max(startBin, Math.min(maxBinIndex, Math.ceil(maxHz / binHz)))

    let sumSq = 0
    const count = endBin - startBin + 1
    for (let i = startBin; i <= endBin; i++) {
      const norm = buf[i] / 255
      sumSq += norm * norm
    }
    return Math.sqrt(sumSq / count)
  }

  private applyAsymmetricEma(
    current: number,
    target: number,
    attackRetention: number,
    releaseRetention: number,
    frameScale: number
  ): number {
    const retentionBase = target > current ? attackRetention : releaseRetention
    const retention = Math.pow(retentionBase, frameScale)
    const next = current * retention + target * (1 - retention)
    return next < 0.0005 ? 0 : clamp01(next)
  }

  /**
   * Samples real-time FFT spectrum (fftSize = 1024), decouples into 3 normalized bands (0.0 - 1.0),
   * and applies asymmetric exponential moving average (fast transient attack, ~0.82 liquid release).
   *
   * Deduplicates calls within the same animation frame (~4ms window) so multiple visual consumers
   * share one FFT read and never double-advance the EMA filter.
   */
  public sampleBandEnergies(now = performance.now()): AudioBandEnergies {
    if (now - this.lastBandSampleTime < 4 && this.lastBandSampleTime > 0) {
      return this.smoothedBands
    }

    const dtSec =
      this.lastBandSampleTime > 0
        ? Math.min(0.1, Math.max(0.004, (now - this.lastBandSampleTime) / 1000))
        : 1 / 60
    this.lastBandSampleTime = now
    const frameScale = dtSec * 60

    const isAudible =
      !this.audio.paused &&
      !this.audio.ended &&
      !this._muted &&
      this._volume > 0.001 &&
      Boolean(this.analyserNode && this.frequencyBuffer && this.audioContext)

    let rawBass = 0
    let rawMid = 0
    let rawTreble = 0

    if (isAudible && this.analyserNode && this.frequencyBuffer && this.audioContext) {
      this.analyserNode.getByteFrequencyData(this.frequencyBuffer)
      const sampleRate = this.audioContext.sampleRate || 48000
      const binHz = sampleRate / this.analyserNode.fftSize

      // 1. Bass: 20Hz - 150Hz (kick & bass)
      const bassRms = this.computeBandRms(this.frequencyBuffer, 20, 150, binHz)
      rawBass = Math.pow(clamp01((bassRms - 0.035) / 0.76), 1.12)

      // 2. Mid: 250Hz - 2000Hz (vocals & lead melody)
      const midRms = this.computeBandRms(this.frequencyBuffer, 250, 2000, binHz)
      rawMid = clamp01((midRms - 0.025) / 0.66)

      // 3. Treble: 4000Hz+ up to audible ceiling (cymbals & crisp overtones)
      const trebleCeiling = Math.max(8000, Math.min(18000, sampleRate * 0.45))
      const trebleRms = this.computeBandRms(this.frequencyBuffer, 4000, trebleCeiling, binHz)
      rawTreble = clamp01((trebleRms - 0.015) / 0.46)
    }

    this.smoothedBands.bass = this.applyAsymmetricEma(
      this.smoothedBands.bass,
      rawBass,
      BASS_ATTACK_RETENTION,
      LIQUID_RELEASE_RETENTION,
      frameScale
    )
    this.smoothedBands.mid = this.applyAsymmetricEma(
      this.smoothedBands.mid,
      rawMid,
      MID_ATTACK_RETENTION,
      LIQUID_RELEASE_RETENTION,
      frameScale
    )
    this.smoothedBands.treble = this.applyAsymmetricEma(
      this.smoothedBands.treble,
      rawTreble,
      TREBLE_ATTACK_RETENTION,
      LIQUID_RELEASE_RETENTION,
      frameScale
    )

    return this.smoothedBands
  }

  public resetBandEnergies(): void {
    this.smoothedBands.bass = 0
    this.smoothedBands.mid = 0
    this.smoothedBands.treble = 0
    this.lastBandSampleTime = 0
    this.avgLow = 0.06
    this.avgMid = 0.05
    this.lastBeatSampleTime = 0
    this.lastBeatTriggerTime = 0
  }

  private computeTimeDomainRms(buf: Uint8Array<ArrayBuffer>): number {
    let sumSq = 0
    for (let i = 0; i < buf.length; i++) {
      const centered = (buf[i] - 128) / 128
      sumSq += centered * centered
    }
    return Math.sqrt(sumSq / buf.length)
  }

  /**
   * Adaptive Energy Onset + Stereo Channel Sensing for Dual-Side Morandi Wave Triggers:
   * - Maintains a ~0.75s rolling average of low (20-160Hz) and low-mid (160-600Hz) energies.
   * - Emits 'kick' (both sides), 'mid' (left/right/alternating stereo), or 2.6s 'ambient' fallback.
   */
  public sampleAdaptiveBeat(
    now = performance.now(),
    cooldownMs = 480
  ): AdaptiveBeatEvent | null {
    const isAudible =
      !this.audio.paused &&
      !this.audio.ended &&
      !this._muted &&
      this._volume > 0.001 &&
      Boolean(this.analyserNode && this.frequencyBuffer && this.audioContext)

    if (!isAudible || !this.analyserNode || !this.frequencyBuffer || !this.audioContext) {
      this.lastBeatSampleTime = now
      return null
    }

    if (this.lastBeatTriggerTime === 0) {
      this.lastBeatTriggerTime = now - Math.round(cooldownMs * 0.5)
    }

    const dtSec =
      this.lastBeatSampleTime > 0
        ? Math.min(0.1, Math.max(0.004, (now - this.lastBeatSampleTime) / 1000))
        : 1 / 60
    this.lastBeatSampleTime = now

    this.analyserNode.getByteFrequencyData(this.frequencyBuffer)
    const sampleRate = this.audioContext.sampleRate || 48000
    const binHz = sampleRate / this.analyserNode.fftSize

    const instantLow = this.computeBandRms(this.frequencyBuffer, 20, 160, binHz)
    const instantMid = this.computeBandRms(this.frequencyBuffer, 160, 600, binHz)

    // ~0.75s rolling average window (tau = 0.38s -> 86% adaptation in 0.75s)
    const rollingAlpha = 1 - Math.exp(-dtSec / 0.38)
    const prevAvgLow = this.avgLow
    const prevAvgMid = this.avgMid
    this.avgLow = Math.max(0.02, this.avgLow + (instantLow - this.avgLow) * rollingAlpha)
    this.avgMid = Math.max(0.02, this.avgMid + (instantMid - this.avgMid) * rollingAlpha)

    const sinceLastTrigger = now - this.lastBeatTriggerTime

    // 1. Strong Low-Frequency Kick / Downbeat -> both left & right symmetric wave bands
    if (
      sinceLastTrigger >= cooldownMs &&
      instantLow > prevAvgLow * 1.32 &&
      instantLow > 0.085
    ) {
      this.lastBeatTriggerTime = now
      const excess = instantLow / Math.max(0.04, prevAvgLow) - 1.0
      const intensity = Math.min(1.0, Math.max(0.45, 0.45 + excess * 0.72))
      return { kind: 'kick', side: 'both', intensity }
    }

    // 2. Mid-Frequency Snare / Phrase / Syncopation -> stereo-biased or alternating single side
    if (
      sinceLastTrigger >= cooldownMs &&
      instantMid > prevAvgMid * 1.3 &&
      instantMid > 0.075
    ) {
      this.lastBeatTriggerTime = now
      let side: 'left' | 'right' = this.nextAltSide
      if (this.leftAnalyser && this.rightAnalyser && this.leftTimeBuffer && this.rightTimeBuffer) {
        this.leftAnalyser.getByteTimeDomainData(this.leftTimeBuffer)
        this.rightAnalyser.getByteTimeDomainData(this.rightTimeBuffer)
        const leftRms = this.computeTimeDomainRms(this.leftTimeBuffer)
        const rightRms = this.computeTimeDomainRms(this.rightTimeBuffer)
        const isMono = rightRms < 0.002 && leftRms > 0.015
        if (!isMono) {
          const bias = (leftRms - rightRms) / (leftRms + rightRms + 1e-4)
          if (bias > 0.065) side = 'left'
          else if (bias < -0.065) side = 'right'
          else this.nextAltSide = this.nextAltSide === 'left' ? 'right' : 'left'
        } else {
          this.nextAltSide = this.nextAltSide === 'left' ? 'right' : 'left'
        }
      } else {
        this.nextAltSide = this.nextAltSide === 'left' ? 'right' : 'left'
      }

      const excess = instantMid / Math.max(0.04, prevAvgMid) - 1.0
      const intensity = Math.min(0.95, Math.max(0.45, 0.45 + excess * 0.64))
      return { kind: 'mid', side, intensity }
    }

    // 3. Lyrical Slow Song / Drumless Instrumental Fallback (2.6s breathing wave)
    if (sinceLastTrigger >= 2600) {
      this.lastBeatTriggerTime = now
      const side = this.nextAltSide
      this.nextAltSide = side === 'left' ? 'right' : 'left'
      return { kind: 'ambient', side, intensity: 0.35 }
    }

    return null
  }

  public getAnalyserFftSize(): number | null {
    return this.analyserNode?.fftSize ?? null
  }

  public hasActiveAudioGraph(): boolean {
    return Boolean(this.audioContext && this.sourceNode && this.analyserNode)
  }

  public hasActiveRafTicker(): boolean {
    return this.rafId !== null
  }
}

// Preserve singleton instance across Vite HMR updates in dev mode
const globalStore = globalThis as unknown as {
  __AETHER_AUDIO_ENGINE_V3__?: AudioEngine
  __AETHER_AUDIO_ENGINE__?: AudioEngine
}

export const audioEngine: AudioEngine =
  globalStore.__AETHER_AUDIO_ENGINE_V3__ ??
  (globalStore.__AETHER_AUDIO_ENGINE_V3__ = new AudioEngine())

audioEngine.syncAnalyserConfiguration()
globalStore.__AETHER_AUDIO_ENGINE__ = audioEngine
