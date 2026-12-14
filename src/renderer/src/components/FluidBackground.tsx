import React, { useEffect, useRef } from 'react'
import type { AmbianceMode, StageMode, WaveColorPreset } from '@shared/types'
import { audioEngine } from '../core/AudioEngine'
import { renderGate } from '../core/RenderGate'
import {
  DEFAULT_FLUID_PALETTE,
  resolveWaveRippleColor,
  type FluidPalette,
  type RgbTuple
} from '../utils/paletteExtractor'

interface FluidBackgroundProps {
  palette: FluidPalette
  isPlaying: boolean
  quietMode: boolean
  ambianceMode: AmbianceMode
  stageMode: StageMode
  waveColorPreset: WaveColorPreset
  activeLyricIndex: number
}

/** Analytic shading is ultra-light; 0.85x keeps rings silky smooth and anti-aliased */
const RESOLUTION_SCALE = 0.85
const COLOR_TRANSITION_MS = 1200
const MAX_RIPPLES = 8
const RIPPLE_LIFETIME_SEC = 6.5
const RIPPLE_TIME_DECAY = 0.45

const BEAT_COOLDOWN_MS = 750
const IDLE_BREATH_INTERVAL_MS = 3500
const POINTER_TRAIL_THROTTLE_MS = 180
const POINTER_TRAIL_MIN_PX = 22

const CLICK_AMPLITUDE = 1.0
const TRAIL_AMPLITUDE = 0.3
const IDLE_AMPLITUDE = 0.3

const VERTEX_SHADER_SRC = `
attribute vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`

/**
 * Mode B Fragment Shader:
 * Minimalist Morandi Monochrome Concentric Wide Wave Bands
 * - Dead-center (0.5, 0.5) with aspect correction -> 100% true circles
 * - 4-5 wide asymmetric soft gradient bands (+8%~12% outer crest, -6%~10% inner trough)
 * - Soft radial center glow so lyrics sit on a serene, luminous cushion
 * - ZERO oily specular highlights, ZERO noise textures
 * - Extra soft "line-change expansion ring" on lyric transition
 * - Pixel-level triangular dithering (±1.2/255) to eliminate color banding completely
 */
const MORANDI_WAVE_FRAGMENT_SRC = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform vec2 u_resolution;
uniform vec3 u_baseColor;
uniform float u_phase;
uniform float u_contrastGain;
uniform float u_pulseAge;

const float BAND_WIDTH = 0.215; // ~4.5 wide bands from center (0.5, 0.5) to corner
const float PI = 3.14159265;

// C1-continuous asymmetric soft wave: slow gentle trough->crest rise (0..0.68), smooth crest->trough fall (0.68..1.0)
float asymWave(float p) {
  if (p < 0.68) {
    return -cos((p / 0.68) * PI);
  }
  return cos(((p - 0.68) / 0.32) * PI);
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution;
  float aspect = u_resolution.x / max(u_resolution.y, 1.0);
  vec2 delta = vec2((uv.x - 0.5) * aspect, uv.y - 0.5);
  float d = length(delta);

  // Outward-expanding phase
  float p = fract((d - u_phase) / BAND_WIDTH);
  float w = asymWave(p);

  // Soften wave right around the exact center origin so there is no pinch
  float centerMask = smoothstep(0.0, 0.14, d);
  // Gently taper outer corner contrast for a calm vignette frame
  float edgeMask = 1.0 - smoothstep(0.65, 1.18, d) * 0.38;
  float bandAmp = centerMask * edgeMask * u_contrastGain;

  // Asymmetric paper-cut / water-front shading: crest +10% brighter, trough -8% darker
  float lumaShift = w >= 0.0 ? (w * 0.105 * bandAmp) : (w * 0.082 * bandAmp);

  vec3 color = u_baseColor * (1.0 + lumaShift);
  // Subtle airy lift on crests so Morandi tones stay luminous without turning muddy
  if (w > 0.0) {
    color = mix(color, vec3(1.0), w * 0.032 * bandAmp);
  }

  // Soft radial center glow making the middle cleanest & brightest behind centered lyrics
  float centerGlow = exp(-d * d * 4.8);
  color = mix(color, mix(u_baseColor, vec3(1.0), 0.22), centerGlow * 0.24);

  // Subtle outer corner breath darkening
  float outerVig = smoothstep(0.42, 1.15, d);
  color *= 1.0 - outerVig * 0.075;

  // Extra soft "line-change expansion ring" from center
  if (u_pulseAge >= 0.0 && u_pulseAge < 3.2) {
    float pr = u_pulseAge * 0.36;
    float pd = d - pr;
    float ring = exp(-(pd * pd) / (0.058 * 0.058));
    float fade = exp(-u_pulseAge * 1.25) * smoothstep(0.0, 0.14, u_pulseAge);
    color = mix(color, mix(u_baseColor, vec3(1.0), 0.42), ring * fade * 0.22);
  }

  // Mandatory pixel-level triangular dithering (±1.2 / 255) to eliminate light-color banding
  float n1 = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  float n2 = fract(sin(dot(gl_FragCoord.xy + vec2(1.0, 1.0), vec2(12.9898, 78.233))) * 43758.5453);
  float dither = ((n1 + n2) - 1.0) * (1.2 / 255.0);
  color += dither;

  gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}
`

/**
 * Mode A Fragment Shader:
 * Single-pass analytic concentric water ripples on a pure monochrome deep lake.
 */
const LAKE_FRAGMENT_SHADER_SRC = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform vec2 u_resolution;
uniform vec3 u_deep;
uniform vec3 u_surface;
uniform vec3 u_highlight;
uniform vec4 u_ripples[${MAX_RIPPLES}];
uniform float u_brightness;
uniform float u_specGain;
uniform float u_glow;

const float SPEED = 0.15;
const float FREQ = 44.0;
const float PACKET_WIDTH = 0.062;
const float TIME_DECAY = ${RIPPLE_TIME_DECAY.toFixed(2)};
const float NORMAL_STRENGTH = 0.021;

void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution;
  float aspect = u_resolution.x / max(u_resolution.y, 1.0);
  vec2 p = vec2(uv.x * aspect, uv.y);

  float height = 0.0;
  vec2 grad = vec2(0.0);

  for (int i = 0; i < ${MAX_RIPPLES}; i++) {
    vec4 r = u_ripples[i];
    if (r.w > 0.0) {
      vec2 c = vec2(r.x * aspect, r.y);
      vec2 delta = p - c;
      float d = max(length(delta), 1e-4);
      float t = r.z;
      float x = d - t * SPEED;

      float env = exp(-(x * x) / (PACKET_WIDTH * PACKET_WIDTH));
      float distAtt = 1.0 / (1.0 + d * 2.2);
      float timeAtt = exp(-t * TIME_DECAY) * smoothstep(0.0, 0.12, t);
      float amp = r.w * distAtt * timeAtt;

      float s = sin(x * FREQ);
      float co = cos(x * FREQ);

      height += amp * env * s;
      float dHdd = amp * env * (FREQ * co - (2.0 * x / (PACKET_WIDTH * PACKET_WIDTH)) * s);
      grad += dHdd * (delta / d);
    }
  }

  vec3 N = normalize(vec3(-grad.x * NORMAL_STRENGTH, -grad.y * NORMAL_STRENGTH, 1.0));
  vec3 L = normalize(vec3(-0.38, 0.58, 0.72));
  vec3 V = vec3(0.0, 0.0, 1.0);
  vec3 H = normalize(L + V);

  vec2 vc = (uv - vec2(0.56, 0.52)) * vec2(aspect * 0.78, 1.0);
  float vig = smoothstep(0.08, 1.05, length(vc));
  vec3 base = mix(u_surface, u_deep, vig);
  base = mix(base, u_surface * 1.12, uv.y * 0.10 * (1.0 - vig));
  base *= u_brightness * (1.0 + u_glow * 0.05);

  float flatDiffuse = L.z;
  float diffuse = dot(N, L) - flatDiffuse;
  float shade = diffuse > 0.0 ? diffuse * 0.85 : diffuse * 1.25;
  vec3 color = base * (1.0 + shade);

  float flatSpec = pow(max(H.z, 0.0), 96.0);
  float spec = max(pow(max(dot(N, H), 0.0), 96.0) - flatSpec, 0.0);
  float sheen = max(pow(max(dot(N, H), 0.0), 18.0) - pow(max(H.z, 0.0), 18.0), 0.0);
  color += u_highlight * (spec * 0.62 + sheen * 0.07) * u_specGain;

  float dither = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  color += dither / 255.0;

  gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}
`

interface WaterRipple {
  x: number
  y: number
  startMs: number
  amp: number
}

interface LakeColorSet {
  deep: RgbTuple
  surface: RgbTuple
  highlight: RgbTuple
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
}

function lerpRgb(a: RgbTuple, b: RgbTuple, t: number): RgbTuple {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
}

function cloneLake(p: FluidPalette): LakeColorSet {
  return {
    deep: [...p.lake.deep],
    surface: [...p.lake.surface],
    highlight: [...p.lake.highlight]
  }
}

function copyLakeSet(src: LakeColorSet): LakeColorSet {
  return {
    deep: [...src.deep],
    surface: [...src.surface],
    highlight: [...src.highlight]
  }
}

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string
): WebGLShader | null {
  const shader = gl.createShader(type)
  if (!shader) return null
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.warn('[FluidBackground] Shader compile failed:', gl.getShaderInfoLog(shader))
    gl.deleteShader(shader)
    return null
  }
  return shader
}

function linkProgram(
  gl: WebGLRenderingContext,
  vsSource: string,
  fsSource: string
): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource)
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource)
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs)
    if (fs) gl.deleteShader(fs)
    return null
  }
  const prog = gl.createProgram()
  if (!prog) {
    gl.deleteShader(vs)
    gl.deleteShader(fs)
    return null
  }
  gl.attachShader(prog, vs)
  gl.attachShader(prog, fs)
  gl.linkProgram(prog)
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    console.warn('[FluidBackground] Program link failed:', gl.getProgramInfoLog(prog))
    gl.deleteProgram(prog)
    return null
  }
  return prog
}

export function isBlankStageTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return true
  return !target.closest(
    'button, input, textarea, select, a, aside, [role="menu"], [data-interactive-zone="true"]'
  )
}

export const FluidBackground: React.FC<FluidBackgroundProps> = ({
  palette,
  isPlaying,
  quietMode,
  ambianceMode,
  stageMode,
  waveColorPreset,
  activeLyricIndex
}) => {
  const glCanvasRef = useRef<HTMLCanvasElement | null>(null)

  const isPlayingRef = useRef(isPlaying)
  const quietModeRef = useRef(quietMode)
  const ambianceModeRef = useRef<AmbianceMode>(ambianceMode)
  const stageModeRef = useRef<StageMode>(stageMode)
  isPlayingRef.current = isPlaying
  quietModeRef.current = quietMode
  ambianceModeRef.current = ambianceMode
  stageModeRef.current = stageMode

  const ripplesRef = useRef<WaterRipple[]>([])
  const lyricPulseStartMsRef = useRef<number>(-1)
  const prevLyricIndexRef = useRef<number>(activeLyricIndex)
  const renderStaticFrameRef = useRef<(() => void) | null>(null)
  const syncLoopStateRef = useRef<(() => void) | null>(null)

  const lakeColorStateRef = useRef<{
    from: LakeColorSet
    current: LakeColorSet
    to: LakeColorSet
    startTime: number
  }>({
    from: cloneLake(DEFAULT_FLUID_PALETTE),
    current: cloneLake(DEFAULT_FLUID_PALETTE),
    to: cloneLake(palette),
    startTime: performance.now()
  })

  const resolvedMorandi = resolveWaveRippleColor(waveColorPreset, palette)
  const morandiColorStateRef = useRef<{
    from: RgbTuple
    current: RgbTuple
    to: RgbTuple
    startTime: number
  }>({
    from: [...resolvedMorandi.rgb],
    current: [...resolvedMorandi.rgb],
    to: [...resolvedMorandi.rgb],
    startTime: performance.now()
  })

  // Trigger extra soft center expansion ring whenever lyric line advances in Mode B
  useEffect(() => {
    if (activeLyricIndex !== prevLyricIndexRef.current) {
      prevLyricIndexRef.current = activeLyricIndex
      if (stageModeRef.current === 'wave' && activeLyricIndex >= 0 && !quietModeRef.current) {
        lyricPulseStartMsRef.current = performance.now()
      }
    }
  }, [activeLyricIndex])

  // Smooth 1.2s color transitions for both Mode A Lake & Mode B Morandi Ripples
  useEffect(() => {
    const now = performance.now()
    const lakeState = lakeColorStateRef.current
    lakeState.from = copyLakeSet(lakeState.current)
    lakeState.to = cloneLake(palette)
    lakeState.startTime = now

    const targetMorandi = resolveWaveRippleColor(waveColorPreset, palette).rgb
    const morandiState = morandiColorStateRef.current
    morandiState.from = [...morandiState.current]
    morandiState.to = [...targetMorandi]
    morandiState.startTime = now

    if (quietModeRef.current && renderGate.isActive()) {
      lakeState.current = cloneLake(palette)
      lakeState.from = cloneLake(palette)
      lakeState.startTime = now - COLOR_TRANSITION_MS

      morandiState.current = [...targetMorandi]
      morandiState.from = [...targetMorandi]
      morandiState.startTime = now - COLOR_TRANSITION_MS
      renderStaticFrameRef.current?.()
    }
  }, [palette, waveColorPreset])

  useEffect(() => {
    renderStaticFrameRef.current?.()
  }, [stageMode])

  useEffect(() => {
    const canvas = glCanvasRef.current
    if (!canvas) return

    const gl = (canvas.getContext('webgl', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      powerPreference: 'low-power'
    }) || canvas.getContext('experimental-webgl')) as WebGLRenderingContext | null

    let quadBuffer: WebGLBuffer | null = null

    // Program 1: Mode A Lake Ripples
    let lakeProgram: WebGLProgram | null = null
    let uLakeRes: WebGLUniformLocation | null = null
    let uLakeDeep: WebGLUniformLocation | null = null
    let uLakeSurface: WebGLUniformLocation | null = null
    let uLakeHighlight: WebGLUniformLocation | null = null
    let uLakeRipples: WebGLUniformLocation | null = null
    let uLakeBrightness: WebGLUniformLocation | null = null
    let uLakeSpecGain: WebGLUniformLocation | null = null
    let uLakeGlow: WebGLUniformLocation | null = null

    // Program 2: Mode B Morandi Concentric Wide Wave Bands
    let morandiProgram: WebGLProgram | null = null
    let uMorandiRes: WebGLUniformLocation | null = null
    let uMorandiBase: WebGLUniformLocation | null = null
    let uMorandiPhase: WebGLUniformLocation | null = null
    let uMorandiContrast: WebGLUniformLocation | null = null
    let uMorandiPulseAge: WebGLUniformLocation | null = null

    if (gl) {
      quadBuffer = gl.createBuffer()
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer)
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
        gl.STATIC_DRAW
      )

      lakeProgram = linkProgram(gl, VERTEX_SHADER_SRC, LAKE_FRAGMENT_SHADER_SRC)
      if (lakeProgram) {
        const posLoc = gl.getAttribLocation(lakeProgram, 'a_position')
        gl.enableVertexAttribArray(posLoc)
        gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0)
        uLakeRes = gl.getUniformLocation(lakeProgram, 'u_resolution')
        uLakeDeep = gl.getUniformLocation(lakeProgram, 'u_deep')
        uLakeSurface = gl.getUniformLocation(lakeProgram, 'u_surface')
        uLakeHighlight = gl.getUniformLocation(lakeProgram, 'u_highlight')
        uLakeRipples = gl.getUniformLocation(lakeProgram, 'u_ripples')
        uLakeBrightness = gl.getUniformLocation(lakeProgram, 'u_brightness')
        uLakeSpecGain = gl.getUniformLocation(lakeProgram, 'u_specGain')
        uLakeGlow = gl.getUniformLocation(lakeProgram, 'u_glow')
      }

      morandiProgram = linkProgram(gl, VERTEX_SHADER_SRC, MORANDI_WAVE_FRAGMENT_SRC)
      if (morandiProgram) {
        const posLoc = gl.getAttribLocation(morandiProgram, 'a_position')
        gl.enableVertexAttribArray(posLoc)
        gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0)
        uMorandiRes = gl.getUniformLocation(morandiProgram, 'u_resolution')
        uMorandiBase = gl.getUniformLocation(morandiProgram, 'u_baseColor')
        uMorandiPhase = gl.getUniformLocation(morandiProgram, 'u_phase')
        uMorandiContrast = gl.getUniformLocation(morandiProgram, 'u_contrastGain')
        uMorandiPulseAge = gl.getUniformLocation(morandiProgram, 'u_pulseAge')
      }
    }

    const rippleUniformBuffer = new Float32Array(MAX_RIPPLES * 4)

    let rafId: number | null = null
    let lastTimestamp = performance.now()
    let smoothedGlow = 0
    let smoothedBrightness = 1
    let smoothedSpecGain = 1

    // Mode B Morandi continuous phase & restrained contrast
    let morandiPhase = 0
    let smoothedMorandiContrast = 1.0
    let smoothedMorandiSpeed = 0.042

    // Mode A beat detection & pointer trail state
    let bassBaseline = 0
    let lastAutoDropAt = 0
    let lastAnyDropAt = performance.now()
    let lastTrailAt = 0
    let lastTrailX = -9999
    let lastTrailY = -9999

    const syncCanvasResolution = (): void => {
      const w = Math.max(160, Math.round(window.innerWidth * RESOLUTION_SCALE))
      const h = Math.max(100, Math.round(window.innerHeight * RESOLUTION_SCALE))
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
        gl?.viewport(0, 0, w, h)
      }
    }

    const rippleEnergy = (rp: WaterRipple, now: number): number => {
      const t = (now - rp.startMs) / 1000
      return rp.amp * Math.exp(-t * RIPPLE_TIME_DECAY)
    }

    const spawnRipple = (x: number, y: number, amp: number): void => {
      if (quietModeRef.current || !renderGate.isActive() || stageModeRef.current !== 'split') return
      const now = performance.now()
      const pool = ripplesRef.current
      const ripple: WaterRipple = { x, y, startMs: now, amp }

      if (pool.length >= MAX_RIPPLES) {
        let weakestIdx = 0
        let weakestEnergy = Infinity
        for (let i = 0; i < pool.length; i++) {
          const e = rippleEnergy(pool[i], now)
          if (e < weakestEnergy) {
            weakestEnergy = e
            weakestIdx = i
          }
        }
        if (weakestEnergy > amp) return
        pool[weakestIdx] = ripple
      } else {
        pool.push(ripple)
      }
      lastAnyDropAt = now
    }

    const drawFrame = (now: number, dt: number, bass: number, mid: number): void => {
      // Interpolate both color states smoothly
      const lakeState = lakeColorStateRef.current
      const rawLakeT = Math.min(1, Math.max(0, (now - lakeState.startTime) / COLOR_TRANSITION_MS))
      const easedLakeT = easeInOutCubic(rawLakeT)
      lakeState.current = {
        deep: lerpRgb(lakeState.from.deep, lakeState.to.deep, easedLakeT),
        surface: lerpRgb(lakeState.from.surface, lakeState.to.surface, easedLakeT),
        highlight: lerpRgb(lakeState.from.highlight, lakeState.to.highlight, easedLakeT)
      }

      const morandiState = morandiColorStateRef.current
      const rawMorandiT = Math.min(
        1,
        Math.max(0, (now - morandiState.startTime) / COLOR_TRANSITION_MS)
      )
      morandiState.current = lerpRgb(
        morandiState.from,
        morandiState.to,
        easeInOutCubic(rawMorandiT)
      )

      const lerpFactor = dt > 0 ? 1 - Math.pow(0.04, dt) : 1

      if (stageModeRef.current === 'wave') {
        // Restrained breathing pace + <= 15% contrast boost from mid/bass
        const combinedEnergy = isPlayingRef.current ? Math.min(1, bass * 0.6 + mid * 0.4) : 0
        const targetContrast = 1.0 + combinedEnergy * 0.14
        const targetSpeed = (isPlayingRef.current ? 0.044 : 0.022) * (1.0 + combinedEnergy * 0.34)
        smoothedMorandiContrast += (targetContrast - smoothedMorandiContrast) * lerpFactor
        smoothedMorandiSpeed += (targetSpeed - smoothedMorandiSpeed) * lerpFactor
        morandiPhase = (morandiPhase + dt * smoothedMorandiSpeed) % 100.0

        const pulseAge =
          lyricPulseStartMsRef.current > 0 ? (now - lyricPulseStartMsRef.current) / 1000 : -1

        if (gl && morandiProgram) {
          gl.useProgram(morandiProgram)
          gl.uniform2f(uMorandiRes, canvas.width, canvas.height)
          const [r, g, b] = morandiState.current
          gl.uniform3f(uMorandiBase, r / 255, g / 255, b / 255)
          gl.uniform1f(uMorandiPhase, morandiPhase)
          gl.uniform1f(uMorandiContrast, smoothedMorandiContrast)
          gl.uniform1f(uMorandiPulseAge, pulseAge)
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
        } else {
          const ctx2d = canvas.getContext('2d')
          if (ctx2d) {
            const [r, g, b] = morandiState.current
            ctx2d.fillStyle = `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`
            ctx2d.fillRect(0, 0, canvas.width, canvas.height)
          }
        }
        return
      }

      // Mode A: Deep Lake Analytic Ripples
      smoothedGlow += (bass - smoothedGlow) * lerpFactor
      const mode = ambianceModeRef.current
      const targetBrightness = mode === 'midnight' ? 0.62 : 1.0
      const targetSpec = mode === 'stardust' ? 1.4 : mode === 'midnight' ? 0.7 : 1.0
      smoothedBrightness += (targetBrightness - smoothedBrightness) * lerpFactor
      smoothedSpecGain += (targetSpec - smoothedSpecGain) * lerpFactor

      const pool = ripplesRef.current
      for (let i = pool.length - 1; i >= 0; i--) {
        if ((now - pool[i].startMs) / 1000 > RIPPLE_LIFETIME_SEC) {
          pool.splice(i, 1)
        }
      }
      rippleUniformBuffer.fill(0)
      for (let i = 0; i < pool.length && i < MAX_RIPPLES; i++) {
        const rp = pool[i]
        rippleUniformBuffer[i * 4] = rp.x
        rippleUniformBuffer[i * 4 + 1] = rp.y
        rippleUniformBuffer[i * 4 + 2] = (now - rp.startMs) / 1000
        rippleUniformBuffer[i * 4 + 3] = rp.amp
      }

      if (gl && lakeProgram) {
        gl.useProgram(lakeProgram)
        gl.uniform2f(uLakeRes, canvas.width, canvas.height)
        const { deep, surface, highlight } = lakeState.current
        gl.uniform3f(uLakeDeep, deep[0] / 255, deep[1] / 255, deep[2] / 255)
        gl.uniform3f(uLakeSurface, surface[0] / 255, surface[1] / 255, surface[2] / 255)
        gl.uniform3f(uLakeHighlight, highlight[0] / 255, highlight[1] / 255, highlight[2] / 255)
        gl.uniform4fv(uLakeRipples, rippleUniformBuffer)
        gl.uniform1f(uLakeBrightness, smoothedBrightness)
        gl.uniform1f(uLakeSpecGain, smoothedSpecGain)
        gl.uniform1f(uLakeGlow, smoothedGlow)
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      }
    }

    renderStaticFrameRef.current = () => {
      drawFrame(performance.now(), 0, 0, 0)
    }

    const renderFrame = (now: number): void => {
      if (!renderGate.isActive() || quietModeRef.current) {
        rafId = null
        return
      }
      rafId = window.requestAnimationFrame(renderFrame)

      const dt = Math.min(0.064, Math.max(0.001, (now - lastTimestamp) / 1000))
      lastTimestamp = now

      const playing = isPlayingRef.current
      const bands = audioEngine.sampleBandEnergies(now)
      const bass = playing ? bands.bass : 0
      const mid = playing ? bands.mid : 0

      if (stageModeRef.current === 'split') {
        const baselineLerp = 1 - Math.pow(0.18, dt)
        const leap = bass - bassBaseline
        if (
          playing &&
          bass > 0.42 &&
          leap > 0.16 &&
          now - lastAutoDropAt >= BEAT_COOLDOWN_MS
        ) {
          lastAutoDropAt = now
          spawnRipple(
            0.56 + Math.random() * 0.34,
            0.22 + Math.random() * 0.58,
            Math.min(1, 0.55 + bass * 0.4)
          )
        }
        bassBaseline += (bass - bassBaseline) * baselineLerp

        if (playing && now - lastAnyDropAt >= IDLE_BREATH_INTERVAL_MS) {
          spawnRipple(0.3 + Math.random() * 0.55, 0.25 + Math.random() * 0.55, IDLE_AMPLITUDE)
        }
      }

      drawFrame(now, dt, bass, mid)
    }

    const startLoop = (): void => {
      if (rafId !== null || !renderGate.isActive() || quietModeRef.current) return
      lastTimestamp = performance.now()
      rafId = window.requestAnimationFrame(renderFrame)
    }

    const stopLoop = (): void => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId)
        rafId = null
      }
    }

    syncLoopStateRef.current = () => {
      if (renderGate.isActive() && !quietModeRef.current) {
        startLoop()
      } else {
        stopLoop()
        if (renderGate.isActive() && quietModeRef.current) {
          drawFrame(performance.now(), 0, 0, 0)
        }
      }
    }

    const onPointerDown = (e: PointerEvent): void => {
      if (stageModeRef.current !== 'split') return
      if (e.button !== 0 || !isBlankStageTarget(e.target)) return
      const w = Math.max(1, window.innerWidth)
      const h = Math.max(1, window.innerHeight)
      spawnRipple(e.clientX / w, 1 - e.clientY / h, CLICK_AMPLITUDE)
      lastTrailX = e.clientX
      lastTrailY = e.clientY
      lastTrailAt = performance.now()
    }

    const onPointerMove = (e: PointerEvent): void => {
      if (stageModeRef.current !== 'split') return
      if (quietModeRef.current || !renderGate.isActive()) return
      if (!isBlankStageTarget(e.target)) return
      const now = performance.now()
      if (now - lastTrailAt < POINTER_TRAIL_THROTTLE_MS) return
      if (Math.hypot(e.clientX - lastTrailX, e.clientY - lastTrailY) < POINTER_TRAIL_MIN_PX) return
      lastTrailAt = now
      lastTrailX = e.clientX
      lastTrailY = e.clientY
      const w = Math.max(1, window.innerWidth)
      const h = Math.max(1, window.innerHeight)
      spawnRipple(e.clientX / w, 1 - e.clientY / h, TRAIL_AMPLITUDE)
    }

    const onResize = (): void => {
      syncCanvasResolution()
      if (quietModeRef.current && renderGate.isActive()) {
        drawFrame(performance.now(), 0, 0, 0)
      }
    }

    syncCanvasResolution()
    window.addEventListener('resize', onResize)
    window.addEventListener('pointerdown', onPointerDown, { passive: true })
    window.addEventListener('pointermove', onPointerMove, { passive: true })

    drawFrame(performance.now(), 0, 0, 0)
    syncLoopStateRef.current()

    const unsubscribeGate = renderGate.subscribe(() => {
      syncLoopStateRef.current?.()
    })

    const debugWin = window as unknown as {
      __AETHER_BG_HAS_RAF__?: () => boolean
      __AETHER_RIPPLE_COUNT__?: () => number
      __AETHER_WEBGL_ACTIVE__?: () => boolean
      __AETHER_LAKE_COLORS__?: () => LakeColorSet
      __AETHER_MORANDI_COLOR__?: () => RgbTuple
    }
    debugWin.__AETHER_BG_HAS_RAF__ = () => rafId !== null
    debugWin.__AETHER_RIPPLE_COUNT__ = () => ripplesRef.current.length
    debugWin.__AETHER_WEBGL_ACTIVE__ = () => Boolean(gl && lakeProgram && morandiProgram)
    debugWin.__AETHER_LAKE_COLORS__ = () => copyLakeSet(lakeColorStateRef.current.current)
    debugWin.__AETHER_MORANDI_COLOR__ = () => [...morandiColorStateRef.current.current]

    return () => {
      stopLoop()
      unsubscribeGate()
      window.removeEventListener('resize', onResize)
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointermove', onPointerMove)
      if (gl) {
        if (quadBuffer) gl.deleteBuffer(quadBuffer)
        if (lakeProgram) gl.deleteProgram(lakeProgram)
        if (morandiProgram) gl.deleteProgram(morandiProgram)
      }
    }
  }, [])

  useEffect(() => {
    if (quietMode) {
      ripplesRef.current.length = 0
    }
    syncLoopStateRef.current?.()
  }, [quietMode, ambianceMode])

  return (
    <div
      data-ambiance-mode={ambianceMode}
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#8FB0C9]"
    >
      <canvas
        ref={glCanvasRef}
        data-testid="webgl-aurora-canvas"
        data-lake-shader={stageMode === 'wave' ? 'morandi-concentric' : 'analytic-ripples'}
        className="h-full w-full transform-gpu"
      />
    </div>
  )
}
