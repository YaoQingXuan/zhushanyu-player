import type { AmbientSoundConfig } from '@shared/types'
import { audioEngine } from './AudioEngine'

const RAIN_BUFFER_SECONDS = 5
const VINYL_BUFFER_SECONDS = 4

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

/**
 * Generates a 5-second seamless-loop stereo Pink Noise AudioBuffer using Paul Kellet's
 * 7-pole pink noise filter, with equal-power tail-to-head crossfade to eliminate loop clicks.
 */
function createSeamlessPinkNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
  const sampleRate = ctx.sampleRate
  const length = Math.floor(sampleRate * durationSec)
  const fadeSamples = Math.floor(sampleRate * 0.14)
  const buffer = ctx.createBuffer(2, length, sampleRate)

  for (let ch = 0; ch < 2; ch++) {
    const raw = new Float32Array(length + fadeSamples)
    let b0 = 0
    let b1 = 0
    let b2 = 0
    let b3 = 0
    let b4 = 0
    let b5 = 0
    let b6 = 0

    for (let i = 0; i < raw.length; i++) {
      const white = Math.random() * 2 - 1
      b0 = 0.99886 * b0 + white * 0.0555179
      b1 = 0.99332 * b1 + white * 0.0750759
      b2 = 0.96900 * b2 + white * 0.1538520
      b3 = 0.86650 * b3 + white * 0.3104856
      b4 = 0.55000 * b4 + white * 0.5329522
      b5 = -0.7616 * b5 - white * 0.0168980
      const pink = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362
      b6 = white * 0.115926
      raw[i] = pink * 0.085
    }

    const out = buffer.getChannelData(ch)
    for (let i = 0; i < length; i++) {
      if (i < fadeSamples) {
        const t = i / fadeSamples
        const fadeIn = Math.sin(t * Math.PI * 0.5)
        const fadeOut = Math.cos(t * Math.PI * 0.5)
        out[i] = raw[i] * fadeIn + raw[length + i] * fadeOut
      } else {
        out[i] = raw[i]
      }
    }
  }

  return buffer
}

/**
 * Generates a 4-second seamless-loop warm low-level vinyl surface noise + subtle sparse crackle buffer.
 */
function createSeamlessVinylBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
  const sampleRate = ctx.sampleRate
  const length = Math.floor(sampleRate * durationSec)
  const fadeSamples = Math.floor(sampleRate * 0.1)
  const buffer = ctx.createBuffer(2, length, sampleRate)

  for (let ch = 0; ch < 2; ch++) {
    const raw = new Float32Array(length + fadeSamples)
    let brown = 0
    for (let i = 0; i < raw.length; i++) {
      const white = Math.random() * 2 - 1
      brown = (brown + 0.025 * white) / 1.025
      let sample = brown * 0.55
      // Ultra-sparse delicate vinyl dust crackle (~2-3 impulses/sec)
      if (Math.random() < 0.000075) {
        sample += (Math.random() * 2 - 1) * (0.14 + Math.random() * 0.14)
      }
      raw[i] = sample
    }

    const out = buffer.getChannelData(ch)
    for (let i = 0; i < length; i++) {
      if (i < fadeSamples) {
        const t = i / fadeSamples
        out[i] = raw[i] * Math.sin(t * Math.PI * 0.5) + raw[length + i] * Math.cos(t * Math.PI * 0.5)
      } else {
        out[i] = raw[i]
      }
    }
  }

  return buffer
}

/**
 * 0 KB Procedural Ambient Soundscape Engine ("细雨打竹" & "黑胶底噪").
 *
 * Strictly shares AudioEngine's AudioContext and connects DIRECTLY to `ctx.destination`,
 * completely bypassing the music AnalyserNode so ambient rain/vinyl NEVER triggers
 * background WebGL rhythm ripples.
 */
class AmbientSoundEngine {
  private ctx: AudioContext | null = null
  private masterGain: GainNode | null = null

  private rainGain: GainNode | null = null
  private rainSource: AudioBufferSourceNode | null = null
  private rainBuffer: AudioBuffer | null = null
  private dropletTimer: number | null = null

  private vinylGain: GainNode | null = null
  private vinylSource: AudioBufferSourceNode | null = null
  private vinylBuffer: AudioBuffer | null = null

  private config: AmbientSoundConfig = {
    rainEnabled: false,
    rainVolume: 0.38,
    vinylEnabled: false,
    vinylVolume: 0.24,
    syncWithMusic: true
  }

  private musicPlaying = false
  private sleepFadeScale = 1

  private ensureGraph(ctx: AudioContext): void {
    if (this.ctx === ctx && this.masterGain) return
    this.ctx = ctx

    const master = ctx.createGain()
    master.gain.value = this.computeMasterTarget()
    // Direct connection to destination — bypasses music AnalyserNode completely!
    master.connect(ctx.destination)
    this.masterGain = master
  }

  private computeMasterTarget(): number {
    const syncAllowed = !this.config.syncWithMusic || this.musicPlaying
    return syncAllowed ? this.sleepFadeScale : 0
  }

  private isAudible(): boolean {
    return (
      (this.config.rainEnabled || this.config.vinylEnabled) &&
      (!this.config.syncWithMusic || this.musicPlaying) &&
      this.sleepFadeScale > 0.001
    )
  }

  private syncMasterGain(): void {
    if (!this.ctx || !this.masterGain) return
    const target = this.computeMasterTarget()
    this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.06)
  }

  private startRainLoop(): void {
    if (!this.ctx || !this.masterGain) return
    if (!this.rainGain) {
      const gain = this.ctx.createGain()
      gain.gain.value = 0
      gain.connect(this.masterGain)
      this.rainGain = gain
    }
    if (!this.rainSource) {
      if (!this.rainBuffer) {
        this.rainBuffer = createSeamlessPinkNoiseBuffer(this.ctx, RAIN_BUFFER_SECONDS)
      }
      const src = this.ctx.createBufferSource()
      src.buffer = this.rainBuffer
      src.loop = true

      // Warm lowpass (960Hz) + gentle bandpass (620Hz) removes harsh white-noise hiss
      const lp = this.ctx.createBiquadFilter()
      lp.type = 'lowpass'
      lp.frequency.value = 960
      lp.Q.value = 0.65

      const bp = this.ctx.createBiquadFilter()
      bp.type = 'bandpass'
      bp.frequency.value = 620
      bp.Q.value = 0.5

      const bpMix = this.ctx.createGain()
      bpMix.gain.value = 0.35

      src.connect(lp)
      lp.connect(this.rainGain)
      lp.connect(bp)
      bp.connect(bpMix)
      bpMix.connect(this.rainGain)
      src.start()
      this.rainSource = src
    }

    const targetGain = this.config.rainVolume * 0.42
    this.rainGain.gain.setTargetAtTime(targetGain, this.ctx.currentTime, 0.08)
    this.startDropletTimer()
  }

  private stopRainLoop(): void {
    this.stopDropletTimer()
    if (this.ctx && this.rainGain) {
      this.rainGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.06)
    }
  }

  private startDropletTimer(): void {
    if (this.dropletTimer !== null) return
    this.dropletTimer = window.setInterval(() => {
      if (!this.config.rainEnabled || !this.isAudible() || !this.ctx || !this.rainGain) return
      // Sparse organic bamboo-leaf water droplet micro-pulse (~38% chance per 360ms tick)
      if (Math.random() > 0.38) return
      this.triggerBambooDroplet()
    }, 360)
  }

  private stopDropletTimer(): void {
    if (this.dropletTimer !== null) {
      window.clearInterval(this.dropletTimer)
      this.dropletTimer = null
    }
  }

  private triggerBambooDroplet(): void {
    if (!this.ctx || !this.rainGain) return
    const now = this.ctx.currentTime
    const osc = this.ctx.createOscillator()
    const env = this.ctx.createGain()

    const startFreq = 780 + Math.random() * 520
    osc.type = 'sine'
    osc.frequency.setValueAtTime(startFreq, now)
    osc.frequency.exponentialRampToValueAtTime(startFreq * 0.58, now + 0.045)

    const peak = 0.022 + Math.random() * 0.026
    env.gain.setValueAtTime(0.0001, now)
    env.gain.linearRampToValueAtTime(peak, now + 0.004)
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.055)

    osc.connect(env)
    env.connect(this.rainGain)
    osc.start(now)
    osc.stop(now + 0.06)
  }

  private startVinylLoop(): void {
    if (!this.ctx || !this.masterGain) return
    if (!this.vinylGain) {
      const gain = this.ctx.createGain()
      gain.gain.value = 0
      gain.connect(this.masterGain)
      this.vinylGain = gain
    }
    if (!this.vinylSource) {
      if (!this.vinylBuffer) {
        this.vinylBuffer = createSeamlessVinylBuffer(this.ctx, VINYL_BUFFER_SECONDS)
      }
      const src = this.ctx.createBufferSource()
      src.buffer = this.vinylBuffer
      src.loop = true

      const lp = this.ctx.createBiquadFilter()
      lp.type = 'lowpass'
      lp.frequency.value = 1750
      lp.Q.value = 0.5

      src.connect(lp)
      lp.connect(this.vinylGain)
      src.start()
      this.vinylSource = src
    }

    const targetGain = this.config.vinylVolume * 0.28
    this.vinylGain.gain.setTargetAtTime(targetGain, this.ctx.currentTime, 0.08)
  }

  private stopVinylLoop(): void {
    if (this.ctx && this.vinylGain) {
      this.vinylGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.06)
    }
  }

  public async applyConfig(next: AmbientSoundConfig): Promise<void> {
    this.config = {
      rainEnabled: Boolean(next.rainEnabled),
      rainVolume: clamp01(next.rainVolume),
      vinylEnabled: Boolean(next.vinylEnabled),
      vinylVolume: clamp01(next.vinylVolume),
      syncWithMusic: Boolean(next.syncWithMusic)
    }

    const anyEnabled = this.config.rainEnabled || this.config.vinylEnabled
    if (!anyEnabled && !this.ctx) return

    const ctx = await audioEngine.ensureContext()
    if (ctx.state === 'suspended') {
      await ctx.resume()
    }
    this.ensureGraph(ctx)
    this.syncMasterGain()

    if (this.config.rainEnabled) {
      this.startRainLoop()
    } else {
      this.stopRainLoop()
    }

    if (this.config.vinylEnabled) {
      this.startVinylLoop()
    } else {
      this.stopVinylLoop()
    }
  }

  public setMusicPlaying(playing: boolean): void {
    this.musicPlaying = playing
    this.syncMasterGain()
  }

  public setSleepFadeMultiplier(multiplier: number): void {
    this.sleepFadeScale = clamp01(multiplier)
    this.syncMasterGain()
  }
}

export const ambientSoundEngine = new AmbientSoundEngine()
