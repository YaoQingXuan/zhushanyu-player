import React, { useEffect, useRef, useState } from 'react'
import defaultAppIcon from '../assets/app-icon.png'
import { AmbientTriggerButton } from './AmbientPopover'
import {
  Captions,
  ImagePlus,
  Loader2,
  LockOpen,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Sparkles,
  Volume1,
  Volume2,
  VolumeX
} from 'lucide-react'
import type { AmbianceMode, CompanionWindowsState, PlayMode } from '@shared/types'
import { audioEngine } from '../core/AudioEngine'
import { renderGate } from '../core/RenderGate'
import { usePlayerStore } from '../store/usePlayerStore'
import { formatTime } from '../utils/format'
import type { RgbTuple } from '../utils/paletteExtractor'
import { SpectrumMiniMeter } from './SpectrumMiniMeter'

const PLAY_MODE_META: Record<
  PlayMode,
  { label: string; Icon: React.FC<{ className?: string }> }
> = {
  sequence: { label: '顺序播放', Icon: Repeat },
  loop: { label: '单曲循环', Icon: Repeat1 },
  shuffle: { label: '随机播放', Icon: Shuffle }
}

const AMBIANCE_LABELS: Record<AmbianceMode, string> = {
  fluid: '流光流体',
  midnight: '极简暗夜',
  stardust: '星屑律动'
}

// Strict 8-degree ceiling for subtle physical parallax tilt
const MAX_TILT_DEG = 7.6
const TILT_SPRING_STIFFNESS = 190
const TILT_SPRING_DAMPING = 21

interface PlayerDeckProps {
  isImmersive: boolean
  isCenteredMode: boolean
  ambientGlow: RgbTuple
  companionWindows: CompanionWindowsState
}

export const PlayerDeck: React.FC<PlayerDeckProps> = ({
  isImmersive,
  isCenteredMode,
  ambientGlow,
  companionWindows
}) => {
  const currentTrack = usePlayerStore((s) => s.currentTrack)
  const coverDataUrl = usePlayerStore((s) => s.coverDataUrl)
  const isPlaying = usePlayerStore((s) => s.isPlaying)
  const isBuffering = usePlayerStore((s) => s.isBuffering)
  const currentTime = usePlayerStore((s) => s.currentTime)
  const duration = usePlayerStore((s) => s.duration)
  const playMode = usePlayerStore((s) => s.playMode)
  const volume = usePlayerStore((s) => s.volume)
  const muted = usePlayerStore((s) => s.muted)
  const quietMode = usePlayerStore((s) => s.quietMode)
  const ambianceMode = usePlayerStore((s) => s.ambianceMode)
  const stageMode = usePlayerStore((s) => s.stageMode)
  const lyricsStatus = usePlayerStore((s) => s.lyricsStatus)
  const manualInstrumental = usePlayerStore((s) => s.manualInstrumental)
  const audioError = usePlayerStore((s) => s.audioError)
  const bookmarksByTrack = usePlayerStore((s) => s.bookmarksByTrack)

  const togglePlay = usePlayerStore((s) => s.togglePlay)
  const playPrev = usePlayerStore((s) => s.playPrev)
  const playNext = usePlayerStore((s) => s.playNext)
  const cyclePlayMode = usePlayerStore((s) => s.cyclePlayMode)
  const seekTo = usePlayerStore((s) => s.seekTo)
  const setVolume = usePlayerStore((s) => s.setVolume)
  const toggleMute = usePlayerStore((s) => s.toggleMute)
  const toggleQuietMode = usePlayerStore((s) => s.toggleQuietMode)
  const cycleAmbianceMode = usePlayerStore((s) => s.cycleAmbianceMode)
  const importFolder = usePlayerStore((s) => s.importFolder)
  const setManualSearchOpen = usePlayerStore((s) => s.setManualSearchOpen)
  const importLocalLrcForCurrentTrack = usePlayerStore((s) => s.importLocalLrcForCurrentTrack)
  const setTrackManualInstrumental = usePlayerStore((s) => s.setTrackManualInstrumental)
  const replaceLocalCoverFromDialog = usePlayerStore((s) => s.replaceLocalCoverFromDialog)
  const bindDroppedCoverImage = usePlayerStore((s) => s.bindDroppedCoverImage)
  const refetchCoverOnline = usePlayerStore((s) => s.refetchCoverOnline)

  const [coverContextMenu, setCoverContextMenu] = useState<{ x: number; y: number } | null>(null)
  const coverMenuRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!coverContextMenu) return
    const handleOutside = (e: MouseEvent): void => {
      if (coverMenuRef.current && !coverMenuRef.current.contains(e.target as Node)) {
        setCoverContextMenu(null)
      }
    }
    const handleEsc = (e: KeyboardEvent): void => {
      if (e.code === 'Escape') setCoverContextMenu(null)
    }
    window.addEventListener('mousedown', handleOutside)
    window.addEventListener('keydown', handleEsc)
    return () => {
      window.removeEventListener('mousedown', handleOutside)
      window.removeEventListener('keydown', handleEsc)
    }
  }, [coverContextMenu])

  const [isScrubbing, setIsScrubbing] = useState(false)
  const [scrubValue, setScrubValue] = useState(0)
  const [showCoverVolumeHud, setShowCoverVolumeHud] = useState(false)
  const [ambianceBadgeText, setAmbianceBadgeText] = useState<string | null>(null)

  const coverStageRef = useRef<HTMLDivElement | null>(null)
  const coverTiltRef = useRef<HTMLDivElement | null>(null)
  const coverCardRef = useRef<HTMLDivElement | null>(null)
  const coverGlareRef = useRef<HTMLDivElement | null>(null)
  const haloRingRef = useRef<HTMLDivElement | null>(null)

  const volumeHudTimerRef = useRef<number | null>(null)
  const ambianceTimerRef = useRef<number | null>(null)

  const ambientGlowRef = useRef<RgbTuple>(ambientGlow)
  const isCenteredRef = useRef(isCenteredMode)
  const ambianceModeRef = useRef<AmbianceMode>(ambianceMode)
  ambientGlowRef.current = ambientGlow
  isCenteredRef.current = isCenteredMode
  ambianceModeRef.current = ambianceMode

  // 3D Parallax Spring State (runs rAF ONLY while hovered or springing back to 0deg)
  const tiltSpringRef = useRef<{
    rx: number
    ry: number
    vx: number
    vy: number
    targetRx: number
    targetRy: number
    glareOpacity: number
    targetGlare: number
    gx: number
    gy: number
    rafId: number | null
    lastTime: number
  }>({
    rx: 0,
    ry: 0,
    vx: 0,
    vy: 0,
    targetRx: 0,
    targetRy: 0,
    glareOpacity: 0,
    targetGlare: 0,
    gx: 50,
    gy: 50,
    rafId: null,
    lastTime: 0
  })

  const startTiltSpring = (): void => {
    const sp = tiltSpringRef.current
    if (sp.rafId !== null || !renderGate.isActive()) return
    sp.lastTime = performance.now()

    const step = (now: number): void => {
      if (!renderGate.isActive()) {
        sp.rafId = null
        return
      }

      const dt = Math.min(0.032, Math.max(0.001, (now - sp.lastTime) / 1000))
      sp.lastTime = now

      const ax = -TILT_SPRING_STIFFNESS * (sp.rx - sp.targetRx) - TILT_SPRING_DAMPING * sp.vx
      const ay = -TILT_SPRING_STIFFNESS * (sp.ry - sp.targetRy) - TILT_SPRING_DAMPING * sp.vy

      sp.vx += ax * dt
      sp.vy += ay * dt
      sp.rx = Math.max(-8, Math.min(8, sp.rx + sp.vx * dt))
      sp.ry = Math.max(-8, Math.min(8, sp.ry + sp.vy * dt))

      const glareLerp = 1 - Math.pow(0.001, dt * 3.2)
      sp.glareOpacity += (sp.targetGlare - sp.glareOpacity) * glareLerp

      if (coverTiltRef.current) {
        coverTiltRef.current.style.transform = `rotateX(${sp.rx.toFixed(3)}deg) rotateY(${sp.ry.toFixed(3)}deg)`
      }
      if (coverGlareRef.current) {
        coverGlareRef.current.style.opacity = sp.glareOpacity.toFixed(3)
        coverGlareRef.current.style.background = `radial-gradient(circle at ${sp.gx.toFixed(1)}% ${sp.gy.toFixed(1)}%, rgba(255,255,255,0.17) 0%, rgba(255,255,255,0.045) 36%, rgba(255,255,255,0) 68%)`
      }

      const settled =
        Math.abs(sp.targetRx - sp.rx) < 0.015 &&
        Math.abs(sp.targetRy - sp.ry) < 0.015 &&
        Math.abs(sp.vx) < 0.02 &&
        Math.abs(sp.vy) < 0.02 &&
        Math.abs(sp.targetGlare - sp.glareOpacity) < 0.008

      if (settled) {
        sp.rx = sp.targetRx
        sp.ry = sp.targetRy
        sp.vx = 0
        sp.vy = 0
        sp.glareOpacity = sp.targetGlare
        if (coverTiltRef.current) {
          coverTiltRef.current.style.transform =
            sp.rx === 0 && sp.ry === 0
              ? 'rotateX(0deg) rotateY(0deg)'
              : `rotateX(${sp.rx.toFixed(3)}deg) rotateY(${sp.ry.toFixed(3)}deg)`
        }
        if (coverGlareRef.current) {
          coverGlareRef.current.style.opacity = sp.glareOpacity.toFixed(3)
        }
        sp.rafId = null
        return
      }

      sp.rafId = window.requestAnimationFrame(step)
    }

    sp.rafId = window.requestAnimationFrame(step)
  }

  // Clean up timers, native pointerleave/blur & tilt spring on unmount or RenderGate pause
  useEffect(() => {
    const resetTiltToZero = (): void => {
      const sp = tiltSpringRef.current
      sp.targetRx = 0
      sp.targetRy = 0
      sp.targetGlare = 0
      startTiltSpring()
    }

    const stageEl = coverStageRef.current
    stageEl?.addEventListener('pointerleave', resetTiltToZero)
    window.addEventListener('blur', resetTiltToZero)

    const unsubscribeGate = renderGate.subscribe((active) => {
      if (!active && tiltSpringRef.current.rafId !== null) {
        window.cancelAnimationFrame(tiltSpringRef.current.rafId)
        tiltSpringRef.current.rafId = null
      }
    })

    return () => {
      stageEl?.removeEventListener('pointerleave', resetTiltToZero)
      window.removeEventListener('blur', resetTiltToZero)
      unsubscribeGate()
      if (tiltSpringRef.current.rafId !== null) {
        window.cancelAnimationFrame(tiltSpringRef.current.rafId)
        tiltSpringRef.current.rafId = null
      }
      if (volumeHudTimerRef.current !== null) {
        window.clearTimeout(volumeHudTimerRef.current)
      }
      if (ambianceTimerRef.current !== null) {
        window.clearTimeout(ambianceTimerRef.current)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const effectiveTime = isScrubbing ? scrubValue : currentTime
  const safeDuration = duration > 0 ? duration : 0
  const progressPercent =
    safeDuration > 0 ? Math.min(100, Math.max(0, (effectiveTime / safeDuration) * 100)) : 0

  const effectiveVolume = muted ? 0 : volume
  const volumePercent = Math.round(effectiveVolume * 100)

  const currentBookmarks = currentTrack ? bookmarksByTrack[currentTrack.id] ?? [] : []

  const { label: modeLabel, Icon: ModeIcon } = PLAY_MODE_META[playMode]
  const VolumeIcon = muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2

  const [gr, gg, gb] = ambientGlow
  const restingShadow = `0 36px 84px -14px rgba(${gr}, ${gg}, ${gb}, 0.52), 0 22px 48px -18px rgba(0, 0, 0, 0.78)`

  // Bass & Mid Direct-DOM Reactivity Loop (paused in Quiet Mode, hidden window, or Mode B WAVE stage)
  useEffect(() => {
    let rafId: number | null = null
    let haloAngle = 0
    let lastTime = performance.now()

    const shouldRenderHalo = (): boolean =>
      Boolean(
        currentTrack &&
          !quietMode &&
          stageMode === 'split' &&
          (isCenteredRef.current || ambianceModeRef.current === 'stardust')
      )

    const applyRestingCoverState = (): void => {
      const [r, g, b] = ambientGlowRef.current
      if (coverCardRef.current) {
        coverCardRef.current.style.transform = 'scale(1)'
        coverCardRef.current.style.boxShadow = `0 36px 84px -14px rgba(${r}, ${g}, ${b}, 0.52), 0 22px 48px -18px rgba(0, 0, 0, 0.78)`
      }
      if (haloRingRef.current) {
        haloRingRef.current.style.opacity = shouldRenderHalo() ? '0.18' : '0'
        haloRingRef.current.style.transform = 'scale(1)'
      }
    }

    if (quietMode || !currentTrack || stageMode !== 'split') {
      applyRestingCoverState()
      ;(window as unknown as { __AETHER_DECK_HAS_RAF__?: () => boolean }).__AETHER_DECK_HAS_RAF__ =
        () => false
      return
    }

    const tick = (now: number): void => {
      if (!renderGate.isActive()) {
        rafId = null
        return
      }

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000))
      lastTime = now

      const bands = audioEngine.sampleBandEnergies(now)
      const [r, g, b] = ambientGlowRef.current

      // Bass: Cover breathing scale strictly clamped in [1.000, 1.035] + shadow diffusion
      const scale = Math.min(1.035, Math.max(1.0, 1 + bands.bass * 0.035))
      const shadowBlur = 84 + bands.bass * 26
      const shadowSpread = -14 + bands.bass * 5
      const shadowAlpha = 0.52 + bands.bass * 0.18

      if (coverCardRef.current) {
        coverCardRef.current.style.transform = `scale(${scale.toFixed(4)})`
        coverCardRef.current.style.boxShadow = `0 36px ${shadowBlur.toFixed(1)}px ${shadowSpread.toFixed(1)}px rgba(${r}, ${g}, ${b}, ${shadowAlpha.toFixed(3)}), 0 22px 48px -18px rgba(0, 0, 0, 0.78)`
      }

      // Mid: Fluid breathing halo in Centered Instrumental Mode OR Stardust Ambiance Mode
      if (haloRingRef.current) {
        if (shouldRenderHalo()) {
          const stardustBoost = ambianceModeRef.current === 'stardust' ? 1.28 : 1.0
          haloAngle = (haloAngle + dt * (18 + bands.mid * 46) * stardustBoost) % 360
          const haloOpacity = Math.min(0.75, (0.16 + bands.mid * 0.44) * stardustBoost)
          const haloScale = 1 + bands.mid * 0.024 * stardustBoost
          const haloGlow = (10 + bands.mid * 18) * stardustBoost
          haloRingRef.current.style.opacity = haloOpacity.toFixed(3)
          haloRingRef.current.style.transform = `scale(${haloScale.toFixed(4)})`
          haloRingRef.current.style.boxShadow = `0 0 ${haloGlow.toFixed(1)}px rgba(${r}, ${g}, ${b}, ${(0.12 + bands.mid * 0.28).toFixed(3)})`
          haloRingRef.current.style.setProperty('--halo-angle', `${haloAngle.toFixed(1)}deg`)
        } else {
          haloRingRef.current.style.opacity = '0'
        }
      }

      const settledWhilePaused =
        !isPlaying &&
        !shouldRenderHalo() &&
        bands.bass < 0.001 &&
        bands.mid < 0.001 &&
        bands.treble < 0.001

      if (settledWhilePaused) {
        applyRestingCoverState()
        rafId = null
        return
      }

      rafId = window.requestAnimationFrame(tick)
    }

    const startLoop = (): void => {
      if (rafId !== null || !renderGate.isActive()) return
      lastTime = performance.now()
      rafId = window.requestAnimationFrame(tick)
    }

    const stopLoop = (): void => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId)
        rafId = null
      }
    }

    if (isPlaying || shouldRenderHalo()) {
      startLoop()
    } else {
      applyRestingCoverState()
    }

    const unsubscribeGate = renderGate.subscribe((active) => {
      if (active && (isPlaying || shouldRenderHalo())) {
        startLoop()
      } else {
        stopLoop()
      }
    })

    ;(window as unknown as { __AETHER_DECK_HAS_RAF__?: () => boolean }).__AETHER_DECK_HAS_RAF__ =
      () => rafId !== null

    return () => {
      stopLoop()
      unsubscribeGate()
    }
  }, [isPlaying, quietMode, currentTrack, isCenteredMode, ambianceMode, stageMode])

  const handleCoverPointerMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    const rect = e.currentTarget.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return

    const px = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width))
    const py = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height))
    const nx = (px - 0.5) * 2
    const ny = (py - 0.5) * 2

    const sp = tiltSpringRef.current
    sp.targetRy = Math.max(-MAX_TILT_DEG, Math.min(MAX_TILT_DEG, nx * MAX_TILT_DEG))
    sp.targetRx = Math.max(-MAX_TILT_DEG, Math.min(MAX_TILT_DEG, -ny * MAX_TILT_DEG))
    sp.targetGlare = 1
    sp.gx = px * 100
    sp.gy = py * 100
    startTiltSpring()
  }

  const handleCoverPointerLeave = (): void => {
    const sp = tiltSpringRef.current
    sp.targetRx = 0
    sp.targetRy = 0
    sp.targetGlare = 0
    startTiltSpring()
  }

  const handleCoverDoubleClick = (e: React.MouseEvent<HTMLDivElement>): void => {
    e.stopPropagation()
    const nextMode = cycleAmbianceMode()
    setAmbianceBadgeText(AMBIANCE_LABELS[nextMode])
    if (ambianceTimerRef.current !== null) {
      window.clearTimeout(ambianceTimerRef.current)
    }
    ambianceTimerRef.current = window.setTimeout(() => {
      setAmbianceBadgeText(null)
      ambianceTimerRef.current = null
    }, 1350)
  }

  const handleCoverWheelVolume = (e: React.WheelEvent<HTMLDivElement>): void => {
    e.stopPropagation()
    const step = e.deltaY < 0 ? 0.04 : -0.04
    setVolume(Math.min(1, Math.max(0, (muted ? 0 : volume) + step)))

    setShowCoverVolumeHud(true)
    if (volumeHudTimerRef.current !== null) {
      window.clearTimeout(volumeHudTimerRef.current)
    }
    volumeHudTimerRef.current = window.setTimeout(() => {
      setShowCoverVolumeHud(false)
      volumeHudTimerRef.current = null
    }, 1150)
  }

  const handleConsoleWheelVolume = (e: React.WheelEvent<HTMLDivElement>): void => {
    const step = e.deltaY < 0 ? 0.05 : -0.05
    setVolume(Math.min(1, Math.max(0, (muted ? 0 : volume) + step)))
  }

  const controlsVisibilityClass = isImmersive
    ? 'opacity-0 translate-y-1.5 pointer-events-none duration-700 ease-out'
    : 'opacity-100 translate-y-0 pointer-events-auto duration-250 ease-out'

  const showHaloBase = Boolean(
    currentTrack &&
      !quietMode &&
      stageMode === 'split' &&
      (isCenteredMode || ambianceMode === 'stardust')
  )

  return (
    <section className="flex h-full w-full flex-col items-center justify-center px-8 pt-6">
      <div className="flex w-full max-w-[352px] flex-col items-center">
        {/* Enlarged Physical 3D Perspective Cover Stage */}
        <div
          ref={coverStageRef}
          data-interactive-zone="true"
          data-testid="cover-interactive-stage"
          onPointerMove={handleCoverPointerMove}
          onPointerLeave={handleCoverPointerLeave}
          onMouseLeave={handleCoverPointerLeave}
          onDoubleClick={handleCoverDoubleClick}
          onWheel={handleCoverWheelVolume}
          style={{ perspective: '940px' }}
          className={`relative aspect-square w-full cursor-pointer transition-[max-width] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            isCenteredMode ? 'max-w-[324px]' : 'max-w-[298px]'
          }`}
          title="双击封面切换氛围模式 · 滚轮微调音量"
        >
          {/* Mid-frequency Fluid Breathing Halo */}
          <div
            ref={haloRingRef}
            data-testid="cover-fluid-halo"
            className="pointer-events-none absolute -inset-[10px] rounded-[34px] transition-opacity duration-500 will-change-[transform,opacity]"
            style={{
              opacity: showHaloBase ? 0.18 : 0,
              padding: '1px',
              background: `conic-gradient(from var(--halo-angle, 0deg), rgba(255,255,255,0.06), rgba(${gr}, ${gg}, ${gb}, 0.55), rgba(255,255,255,0.72), rgba(${gr}, ${gg}, ${gb}, 0.35), rgba(255,255,255,0.06))`,
              WebkitMask:
                'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
              WebkitMaskComposite: 'xor',
              maskComposite: 'exclude'
            }}
          />

          {/* 3D Spring Parallax Tilt Layer (strictly <= 8 deg) */}
          <div
            ref={coverTiltRef}
            data-testid="cover-tilt-layer"
            className="h-full w-full will-change-transform"
            style={{ transformStyle: 'preserve-3d' }}
          >
            {/* Bass-driven Breathing Scale & Ambient Shadow Layer */}
            <div
              ref={coverCardRef}
              data-testid="album-cover-card"
              onContextMenu={(e) => {
                if (!currentTrack) return
                e.preventDefault()
                e.stopPropagation()
                const x = Math.min(e.clientX, window.innerWidth - 200)
                const y = Math.min(e.clientY, window.innerHeight - 100)
                setCoverContextMenu({ x, y })
              }}
              onDragOver={(e) => {
                if (!currentTrack) return
                e.preventDefault()
                e.stopPropagation()
                e.dataTransfer.dropEffect = 'copy'
              }}
              onDrop={(e) => {
                if (!currentTrack) return
                const files = Array.from(e.dataTransfer.files)
                const imgFile = files.find((f) => /\.(jpg|jpeg|png|webp)$/i.test(f.name))
                if (!imgFile) return
                e.preventDefault()
                e.stopPropagation()
                void bindDroppedCoverImage(imgFile).then((ok) => {
                  if (ok) {
                    setAmbianceBadgeText('已替换专辑封面')
                  }
                })
              }}
              className="relative h-full w-full overflow-hidden rounded-[26px] bg-white/[0.03] ring-1 ring-inset ring-white/[0.11] will-change-transform"
              style={{
                boxShadow: restingShadow
              }}
            >
              {coverDataUrl ? (
                <img
                  src={coverDataUrl}
                  alt={currentTrack?.title ?? 'Album Cover'}
                  className="h-full w-full object-cover select-none"
                  draggable={false}
                />
              ) : currentTrack ? (
                <img
                  src={defaultAppIcon}
                  alt={currentTrack.title}
                  className="h-full w-full object-cover select-none"
                  draggable={false}
                />
              ) : (
                <div className="relative flex h-full w-full flex-col items-center justify-center bg-gradient-to-b from-white/[0.04] to-black/35">
                  <img
                    src={defaultAppIcon}
                    alt="竹山雨"
                    className="h-36 w-36 rounded-[22%] object-cover opacity-90 drop-shadow-[0_12px_28px_rgba(0,0,0,0.45)] select-none"
                    draggable={false}
                  />

                  {!currentTrack && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        void importFolder()
                      }}
                      className={`app-no-drag absolute bottom-6 rounded-full border border-white/[0.12] bg-white/[0.06] px-4 py-1.5 text-xs font-medium text-white/80 backdrop-blur-md transition hover:border-white/25 hover:bg-white/[0.12] hover:text-white ${
                        isImmersive ? 'pointer-events-none opacity-0' : 'opacity-100'
                      }`}
                    >
                      选择音乐文件夹
                    </button>
                  )}
                </div>
              )}

              {/* Base static bevel highlight */}
              <div
                className="pointer-events-none absolute inset-0 rounded-[26px]"
                style={{
                  background:
                    'linear-gradient(145deg, rgba(255,255,255,0.09) 0%, rgba(255,255,255,0.0) 38%)'
                }}
              />

              {/* Dynamic Pointer-Following Specular Glare */}
              <div
                ref={coverGlareRef}
                className="pointer-events-none absolute inset-0 rounded-[26px] mix-blend-screen"
                style={{ opacity: 0 }}
              />

              {/* Ephemeral Ambiance Mode Switch Whisper Pill */}
              <div
                data-testid="ambiance-toast"
                className={`pointer-events-none absolute left-1/2 top-3.5 -translate-x-1/2 rounded-full border border-white/[0.14] bg-black/55 px-3 py-0.5 text-[11px] font-medium tracking-wider text-white/90 backdrop-blur-xl transition-all duration-300 ${
                  ambianceBadgeText
                    ? 'translate-y-0 opacity-100'
                    : '-translate-y-1 opacity-0'
                }`}
              >
                {ambianceBadgeText ?? AMBIANCE_LABELS[ambianceMode]}
              </div>

              {/* Ephemeral Cover-Bottom Ultra-Thin Volume Micro-Bar */}
              <div
                data-testid="cover-volume-microbar"
                className={`pointer-events-none absolute inset-x-4 bottom-3 flex items-center gap-2 rounded-full bg-black/45 px-2.5 py-1 backdrop-blur-md transition-all duration-200 ${
                  showCoverVolumeHud
                    ? 'translate-y-0 opacity-100'
                    : 'translate-y-1 opacity-0'
                }`}
              >
                <div className="h-[2px] flex-1 overflow-hidden rounded-full bg-white/20">
                  <div
                    className="h-full rounded-full bg-white/95 transition-[width] duration-75"
                    style={{ width: `${volumePercent}%` }}
                  />
                </div>
                <span className="text-[10px] font-medium tabular-nums text-white/85">
                  {volumePercent}%
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Frameless Song Title & Artist */}
        <div className="mt-7 w-full px-1 text-center">
          <h1
            className="truncate text-[21px] font-semibold tracking-[-0.02em] text-white/95"
            title={currentTrack?.title ?? '竹山雨'}
          >
            {currentTrack ? currentTrack.title : '竹山雨'}
          </h1>

          <p
            className="mt-1.5 truncate text-[13.5px] font-normal text-white/48"
            title={
              currentTrack
                ? `${currentTrack.artist} · ${currentTrack.album}`
                : '极简无损本地音乐播放器'
            }
          >
            {currentTrack
              ? `${currentTrack.artist}${
                  currentTrack.album && currentTrack.album !== '未知专辑'
                    ? ` · ${currentTrack.album}`
                    : ''
                }`
              : '导入本地曲库，开启纯粹聆听'}
          </p>

          {currentTrack && isCenteredMode && lyricsStatus === 'empty' && (
            <div className="mt-3 flex flex-col items-center gap-1.5">
              <div className="inline-flex items-center gap-2 text-[11px] tracking-wide text-white/38">
                <SpectrumMiniMeter isPlaying={isPlaying && !quietMode} />
                <span>{manualInstrumental ? '纯音乐模式（已隐藏歌词）' : '纯音乐 / 未匹配歌词'}</span>
              </div>

              <div
                data-interactive-zone="true"
                className={`flex items-center gap-2 text-[11px] text-white/32 transition-opacity duration-500 ${
                  isImmersive ? 'pointer-events-none opacity-0' : 'opacity-100'
                }`}
              >
                <button
                  type="button"
                  data-testid="centered-search-lyrics"
                  onClick={() => setManualSearchOpen(true)}
                  className="transition hover:text-white/85"
                >
                  手动搜索歌词
                </button>
                <span className="text-white/15">·</span>
                <button
                  type="button"
                  data-testid="centered-import-lrc"
                  onClick={() => void importLocalLrcForCurrentTrack()}
                  className="transition hover:text-white/85"
                >
                  导入 .lrc
                </button>
                {manualInstrumental && (
                  <>
                    <span className="text-white/15">·</span>
                    <button
                      type="button"
                      onClick={() => void setTrackManualInstrumental(false)}
                      className="transition hover:text-white/85"
                    >
                      恢复搜词
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {audioError && (
            <p className="mt-1.5 truncate text-[11px] text-rose-300/90" title={audioError}>
              {audioError}
            </p>
          )}
        </div>

        {/* Frameless Bare Floating Controls & Ultra-Thin Progress Line (Zero Dark Box / Zero Card Shadow) */}
        <div
          data-interactive-zone="true"
          data-testid="bare-player-controls"
          className={`mt-6 flex w-full max-w-[304px] flex-col gap-3 bg-transparent transition-all ${controlsVisibilityClass}`}
        >
          {/* Ultra-Thin Bare Progress Line + Golden Lyric Bookmark Micro-Dots */}
          <div className="w-full">
            <div className="group relative flex h-4 items-center">
              <div className="relative h-[1.5px] w-full overflow-hidden rounded-full bg-white/[0.14] transition-all duration-200 group-hover:h-[3px] group-hover:bg-white/[0.22]">
                <div
                  className="h-full rounded-full bg-white/80 transition-none group-hover:bg-white"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>

              {/* Golden Lyric Bookmark Luminous Micro-Dots */}
              {safeDuration > 0 &&
                currentBookmarks.map((bm) => {
                  const pct = Math.min(100, Math.max(0, (bm.time / safeDuration) * 100))
                  return (
                    <button
                      key={`${bm.time}-${bm.createdAt}`}
                      type="button"
                      data-testid="golden-lyric-dot"
                      onClick={(e) => {
                        e.stopPropagation()
                        seekTo(bm.time)
                        if (!isPlaying) {
                          void audioEngine.play()
                        }
                      }}
                      style={{ left: `${pct}%` }}
                      title={`金句 ${formatTime(bm.time)} · ${bm.text}`}
                      className="absolute z-20 h-1.5 w-1.5 -translate-x-1/2 rounded-full bg-white shadow-[0_0_8px_1.5px_rgba(255,255,255,0.95)] transition-transform duration-200 hover:scale-150"
                      aria-label={`跳转至金句 ${bm.text}`}
                    />
                  )
                })}

              {/* Hover Scrub Thumb */}
              <div
                className="pointer-events-none absolute h-2 w-2 -translate-x-1/2 rounded-full bg-white opacity-0 shadow-[0_0_8px_rgba(255,255,255,0.85)] transition-opacity group-hover:opacity-100"
                style={{ left: `${progressPercent}%` }}
              />

              <input
                type="range"
                min={0}
                max={safeDuration || 1}
                step={0.05}
                disabled={!currentTrack || safeDuration <= 0}
                value={Math.min(effectiveTime, safeDuration || 1)}
                onPointerDown={() => {
                  setIsScrubbing(true)
                  setScrubValue(currentTime)
                }}
                onChange={(e) => {
                  const nextVal = Number.parseFloat(e.target.value)
                  setScrubValue(nextVal)
                  if (!isScrubbing) {
                    seekTo(nextVal)
                  }
                }}
                onPointerUp={(e) => {
                  const finalVal = Number.parseFloat((e.target as HTMLInputElement).value)
                  setIsScrubbing(false)
                  seekTo(finalVal)
                }}
                onKeyUp={(e) => {
                  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                    const finalVal = Number.parseFloat((e.target as HTMLInputElement).value)
                    seekTo(finalVal)
                  }
                }}
                className="absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
                aria-label="播放进度"
              />
            </div>

            <div className="flex items-center justify-between text-[10.5px] font-medium tabular-nums text-white/30">
              <span>{formatTime(effectiveTime)}</span>
              <span className="text-[9.5px] tracking-[0.18em] text-white/22">
                {quietMode ? 'QUIET' : currentTrack?.format ?? ''}
              </span>
              <span>{formatTime(safeDuration)}</span>
            </div>
          </div>

          {/* Bare Floating Transport Icons Row (ultra-low resting presence) */}
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={cyclePlayMode}
                className="flex h-7 w-7 items-center justify-center text-white/36 transition hover:text-white/90"
                title={`当前：${modeLabel}（点击切换）`}
                aria-label={modeLabel}
              >
                <ModeIcon className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                data-testid="quiet-mode-toggle"
                onClick={toggleQuietMode}
                className={`relative flex h-7 w-7 items-center justify-center transition ${
                  quietMode
                    ? 'text-white/22 hover:text-white/60'
                    : 'text-white/40 hover:text-white/95'
                }`}
                title={
                  quietMode
                    ? '静谧锁死已开启（已暂停 WebGL 渲染与律动）· 按 R 恢复'
                    : '节奏律动已开启 · 按 R 切换静谧锁死'
                }
                aria-label={quietMode ? '恢复节奏律动' : '开启静谧锁死'}
              >
                <Sparkles className="h-3.5 w-3.5" />
                {quietMode && (
                  <span className="pointer-events-none absolute h-[1.5px] w-3.5 rotate-45 rounded-full bg-white/45" />
                )}
              </button>

              {/* Bare Minimalist Desktop Lyrics & Unlock Entry + Mini Capsule Icon */}
              <button
                type="button"
                data-testid="deck-desktop-lyrics-btn"
                onClick={() => {
                  if (
                    companionWindows.desktopLyricsOpen &&
                    companionWindows.desktopLyricsLocked
                  ) {
                    void window.aetherAPI.companion.setDesktopLyricsLocked(false)
                  } else {
                    void window.aetherAPI.companion.toggleDesktopLyrics()
                  }
                }}
                className={`flex h-7 w-7 items-center justify-center transition ${
                  companionWindows.desktopLyricsOpen
                    ? 'text-white/90 hover:text-white'
                    : 'text-white/36 hover:text-white/90'
                }`}
                title={
                  companionWindows.desktopLyricsOpen && companionWindows.desktopLyricsLocked
                    ? '解锁桌面歌词穿透 (Ctrl+Alt+L)'
                    : companionWindows.desktopLyricsOpen
                      ? '隐藏桌面歌词 (Ctrl+Alt+D)'
                      : '开启桌面歌词 (Ctrl+Alt+D)'
                }
              >
                {companionWindows.desktopLyricsOpen && companionWindows.desktopLyricsLocked ? (
                  <LockOpen className="h-3.5 w-3.5 text-amber-200" />
                ) : (
                  <Captions className="h-3.5 w-3.5" />
                )}
              </button>

              <button
                type="button"
                data-testid="deck-enter-mini-btn"
                onClick={() => void window.aetherAPI.companion.enterMiniMode()}
                className="flex h-7 w-7 items-center justify-center text-white/36 transition hover:text-white/90"
                title="切换迷你悬浮胶囊 (Ctrl+M)"
              >
                <PictureInPicture2 className="h-3.5 w-3.5" />
              </button>

              <AmbientTriggerButton />
            </div>

            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => void playPrev()}
                className="flex h-8 w-8 items-center justify-center text-white/55 transition hover:scale-105 hover:text-white active:scale-95"
                title="上一首"
                aria-label="上一首"
              >
                <SkipBack className="h-4 w-4 fill-current" />
              </button>

              <button
                type="button"
                onClick={() => void togglePlay()}
                className="flex h-10 w-10 items-center justify-center text-white/90 drop-shadow-[0_2px_12px_rgba(255,255,255,0.22)] transition hover:scale-110 hover:text-white active:scale-95"
                title={isPlaying ? '暂停 (Space)' : '播放 (Space)'}
                aria-label={isPlaying ? '暂停' : '播放'}
              >
                {isBuffering ? (
                  <Loader2 className="h-5 w-5 animate-spin text-white/90" />
                ) : isPlaying ? (
                  <Pause className="h-5 w-5 fill-current" />
                ) : (
                  <Play className="ml-0.5 h-5 w-5 fill-current" />
                )}
              </button>

              <button
                type="button"
                onClick={() => void playNext(false)}
                className="flex h-8 w-8 items-center justify-center text-white/55 transition hover:scale-105 hover:text-white active:scale-95"
                title="下一首"
                aria-label="下一首"
              >
                <SkipForward className="h-4 w-4 fill-current" />
              </button>
            </div>

            <div
              className="group/vol flex items-center gap-1"
              onWheel={handleConsoleWheelVolume}
              title={`音量 ${volumePercent}%（Up/Down 或滚轮调节）`}
            >
              <button
                type="button"
                onClick={toggleMute}
                className="flex h-7 w-7 items-center justify-center text-white/36 transition hover:text-white/90"
                aria-label={muted ? '取消静音' : '静音'}
              >
                <VolumeIcon className="h-3.5 w-3.5" />
              </button>

              <div className="relative flex h-5 w-11 items-center">
                <div className="h-[1.5px] w-full overflow-hidden rounded-full bg-white/[0.14] transition-all group-hover/vol:h-[2.5px]">
                  <div
                    className="h-full rounded-full bg-white/65 transition-colors group-hover/vol:bg-white/95"
                    style={{ width: `${volumePercent}%` }}
                  />
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={effectiveVolume}
                  onChange={(e) => setVolume(Number.parseFloat(e.target.value))}
                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                  aria-label="音量调节"
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {coverContextMenu && currentTrack && (
        <div
          ref={coverMenuRef}
          data-testid="cover-context-menu"
          role="menu"
          style={{ left: `${coverContextMenu.x}px`, top: `${coverContextMenu.y}px` }}
          className="fixed z-50 w-48 rounded-xl border border-white/[0.12] bg-[#0D1018]/92 p-1.5 shadow-[0_20px_56px_rgba(0,0,0,0.68)] backdrop-blur-2xl"
        >
          <button
            type="button"
            role="menuitem"
            data-testid="menu-replace-cover"
            onClick={() => {
              setCoverContextMenu(null)
              void replaceLocalCoverFromDialog().then((ok) => {
                if (ok) setAmbianceBadgeText('已替换本地封面')
              })
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-white/85 transition hover:bg-white/[0.08] hover:text-white"
          >
            <ImagePlus className="h-3.5 w-3.5 text-white/65" />
            <span>替换本地封面图片</span>
          </button>

          <button
            type="button"
            role="menuitem"
            data-testid="menu-refetch-cover"
            onClick={() => {
              setCoverContextMenu(null)
              setAmbianceBadgeText('正在匹配高清封面…')
              void refetchCoverOnline().then((url) => {
                setAmbianceBadgeText(url ? '已更新在线封面' : '未匹配到新封面')
              })
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-white/85 transition hover:bg-white/[0.08] hover:text-white"
          >
            <RefreshCw className="h-3.5 w-3.5 text-white/65" />
            <span>重新联网匹配封面</span>
          </button>
        </div>
      )}
    </section>
  )
}
