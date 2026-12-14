import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Bookmark,
  Captions,
  Columns2,
  Download,
  EyeOff,
  FolderOpen,
  Loader2,
  LockOpen,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  Search,
  SkipBack,
  SkipForward,
  Sparkles
} from 'lucide-react'
import type {
  CompanionWindowsState,
  LyricLine,
  WaveColorPreset,
  WaveLyricStyle
} from '@shared/types'
import { audioEngine } from '../core/AudioEngine'
import { renderGate } from '../core/RenderGate'
import { usePlayerStore } from '../store/usePlayerStore'
import { formatTime } from '../utils/format'
import {
  hasJapaneseKana,
  isPredominantlyLatin,
  splitWaveDisplayLines,
  tokenizeKineticUnits,
  type KineticToken,
  type SplitDisplayLines
} from '../utils/kineticTokenizer'
import { computePseudoWordSweepProgress } from '../utils/lrcParser'
import { generateLyricCardPngDataUrl } from '../utils/lyricCardGenerator'
import { resolveWaveRippleColor, type FluidPalette } from '../utils/paletteExtractor'

interface WaveStageViewProps {
  isActiveStage: boolean
  isImmersive: boolean
  palette: FluidPalette
  waveColorPreset: WaveColorPreset
  waveLyricStyle: WaveLyricStyle
  companionWindows: CompanionWindowsState
}

interface ContextMenuState {
  x: number
  y: number
  line: LyricLine | null
}

interface KineticSlot {
  key: string
  lines: SplitDisplayLines
  line1Tokens: KineticToken[]
  line2Tokens: KineticToken[]
  sourceLine: LyricLine | null
  lyricIndex: number
}

const EXIT_DURATION_MS = 330
const STAGGER_PER_UNIT_MS = 22

function formatSignedOffset(sec: number): string {
  const sign = sec > 0 ? '+' : ''
  return `${sign}${sec.toFixed(1)}s`
}

export const WaveStageView: React.FC<WaveStageViewProps> = ({
  isActiveStage,
  isImmersive,
  palette,
  waveColorPreset,
  waveLyricStyle,
  companionWindows
}) => {
  const currentTrack = usePlayerStore((s) => s.currentTrack)
  const currentTrackId = currentTrack?.id ?? null
  const coverDataUrl = usePlayerStore((s) => s.coverDataUrl)
  const isPlaying = usePlayerStore((s) => s.isPlaying)
  const isBuffering = usePlayerStore((s) => s.isBuffering)
  const currentTime = usePlayerStore((s) => s.currentTime)
  const duration = usePlayerStore((s) => s.duration)
  const quietMode = usePlayerStore((s) => s.quietMode)
  const lyrics = usePlayerStore((s) => s.lyrics)
  const plainLyrics = usePlayerStore((s) => s.plainLyrics)
  const lyricsStatus = usePlayerStore((s) => s.lyricsStatus)
  const lyricsOffset = usePlayerStore((s) => s.lyricsOffset)
  const activeLyricIndex = usePlayerStore((s) => s.activeLyricIndex)
  const manualInstrumental = usePlayerStore((s) => s.manualInstrumental)
  const bookmarksByTrack = usePlayerStore((s) => s.bookmarksByTrack)
  const autoRoutingNotice = usePlayerStore((s) => s.autoRoutingNotice)

  const togglePlay = usePlayerStore((s) => s.togglePlay)
  const playPrev = usePlayerStore((s) => s.playPrev)
  const playNext = usePlayerStore((s) => s.playNext)
  const seekTo = usePlayerStore((s) => s.seekTo)
  const toggleQuietMode = usePlayerStore((s) => s.toggleQuietMode)
  const setStageMode = usePlayerStore((s) => s.setStageMode)
  const importFolder = usePlayerStore((s) => s.importFolder)
  const toggleLyricBookmark = usePlayerStore((s) => s.toggleLyricBookmark)
  const setManualSearchOpen = usePlayerStore((s) => s.setManualSearchOpen)
  const importLocalLrcForCurrentTrack = usePlayerStore((s) => s.importLocalLrcForCurrentTrack)
  const setTrackManualInstrumental = usePlayerStore((s) => s.setTrackManualInstrumental)
  const adjustLyricsOffset = usePlayerStore((s) => s.adjustLyricsOffset)
  const resetLyricsOffset = usePlayerStore((s) => s.resetLyricsOffset)

  const menuRef = useRef<HTMLDivElement | null>(null)
  const exitTimerRef = useRef<number | null>(null)
  const toastTimerRef = useRef<number | null>(null)

  // Direct-DOM refs for 60FPS sweep + frontier micro-float + beat letter-spacing breathing
  const primaryUnitRefs = useRef<(HTMLSpanElement | null)[]>([])
  const activeLine1WrapRef = useRef<HTMLParagraphElement | null>(null)
  const activeLine2WrapRef = useRef<HTMLParagraphElement | null>(null)

  const [isScrubbing, setIsScrubbing] = useState(false)
  const [scrubValue, setScrubValue] = useState(0)
  const [hoverProgressPct, setHoverProgressPct] = useState<number | null>(null)
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null)
  const [isExportingCard, setIsExportingCard] = useState(false)
  const [waveToast, setWaveToast] = useState<string | null>(null)
  const [visibleAutoPill, setVisibleAutoPill] = useState<string | null>(null)
  const autoPillTimerRef = useRef<number | null>(null)

  const effectiveTime = isScrubbing ? scrubValue : currentTime
  const safeDuration = duration > 0 ? duration : 0
  const progressPercent =
    safeDuration > 0 ? Math.min(100, Math.max(0, (effectiveTime / safeDuration) * 100)) : 0

  const currentBookmarks = useMemo(
    () => (currentTrackId ? bookmarksByTrack[currentTrackId] ?? [] : []),
    [bookmarksByTrack, currentTrackId]
  )

  const isLineBookmarked = (time: number): boolean =>
    currentBookmarks.some((b) => Math.abs(b.time - time) < 0.08)

  const showToast = (msg: string): void => {
    setWaveToast(msg)
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current)
    }
    toastTimerRef.current = window.setTimeout(() => {
      setWaveToast(null)
      toastTimerRef.current = null
    }, 1800)
  }

  // Active, Previous, and Next lyric indices for Depth Horizon & Sweep
  const resolvedHeroIdx =
    lyrics.length === 0 ? -1 : activeLyricIndex >= 0 ? activeLyricIndex : 0
  const prevLine = resolvedHeroIdx > 0 ? lyrics[resolvedHeroIdx - 1] : null
  const heroLine = resolvedHeroIdx >= 0 ? lyrics[resolvedHeroIdx] : null
  const nextLine =
    resolvedHeroIdx >= 0 && resolvedHeroIdx + 1 < lyrics.length
      ? lyrics[resolvedHeroIdx + 1]
      : null

  // Build tokenized kinetic slot (capped at 36 primary tokens so active + exiting <= 80 spans)
  const targetSlot = useMemo<KineticSlot | null>(() => {
    if (!currentTrack) return null
    if (lyricsStatus === 'synced' && heroLine) {
      const lines = splitWaveDisplayLines(heroLine.text, heroLine.translation)
      const line1Tokens = tokenizeKineticUnits(lines.line1, lines.line2 && !lines.isTranslation ? 20 : 36)
      const line2Tokens =
        lines.line2 && !lines.isTranslation
          ? tokenizeKineticUnits(lines.line2, Math.max(8, 36 - line1Tokens.length))
          : []
      return {
        key: `${currentTrackId}-${resolvedHeroIdx}-${heroLine.text}`,
        lines,
        line1Tokens,
        line2Tokens,
        sourceLine: heroLine,
        lyricIndex: resolvedHeroIdx
      }
    }
    if (lyricsStatus === 'plain' && plainLyrics.length > 0) {
      const lines = splitWaveDisplayLines(plainLyrics[0])
      const line1Tokens = tokenizeKineticUnits(lines.line1, 36)
      const line2Tokens =
        lines.line2 && !lines.isTranslation ? tokenizeKineticUnits(lines.line2, 18) : []
      return {
        key: `${currentTrackId}-plain`,
        lines,
        line1Tokens,
        line2Tokens,
        sourceLine: null,
        lyricIndex: -1
      }
    }
    return {
      key: `${currentTrackId}-instrumental`,
      lines: {
        line1: currentTrack.title,
        line2: currentTrack.artist,
        isTranslation: true
      },
      line1Tokens: tokenizeKineticUnits(currentTrack.title, 30),
      line2Tokens: [],
      sourceLine: null,
      lyricIndex: -1
    }
  }, [currentTrack, currentTrackId, lyricsStatus, heroLine, resolvedHeroIdx, plainLyrics])

  const [currentSlot, setCurrentSlot] = useState<KineticSlot | null>(targetSlot)
  const [exitingSlot, setExitingSlot] = useState<KineticSlot | null>(null)

  useEffect(() => {
    if (targetSlot?.key === currentSlot?.key) return

    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current)
      exitTimerRef.current = null
    }

    if (currentSlot) {
      setExitingSlot(currentSlot)
      exitTimerRef.current = window.setTimeout(() => {
        setExitingSlot(null)
        exitTimerRef.current = null
      }, EXIT_DURATION_MS)
    }
    setCurrentSlot(targetSlot)
  }, [targetSlot, currentSlot])

  // Show subtle top-right auto-routing pill for 2.5s whenever auto mood routing resolves
  useEffect(() => {
    if (!autoRoutingNotice) {
      setVisibleAutoPill(null)
      return
    }
    setVisibleAutoPill(autoRoutingNotice.text)
    if (autoPillTimerRef.current !== null) {
      window.clearTimeout(autoPillTimerRef.current)
    }
    autoPillTimerRef.current = window.setTimeout(() => {
      setVisibleAutoPill(null)
      autoPillTimerRef.current = null
    }, 2500)
  }, [autoRoutingNotice])

  useEffect(() => {
    return () => {
      if (exitTimerRef.current !== null) window.clearTimeout(exitTimerRef.current)
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
      if (autoPillTimerRef.current !== null) window.clearTimeout(autoPillTimerRef.current)
    }
  }, [])

  const { isDark } = resolveWaveRippleColor(waveColorPreset, palette)
  const baseTextShadow = isDark
    ? '0 2px 14px rgba(0, 10, 24, 0.30)'
    : '0 2px 12px rgba(0, 20, 40, 0.14)'
  const activeIsLatin = currentSlot ? isPredominantlyLatin(currentSlot.lines.line1) : false
  const baseLetterSpacingEm = activeIsLatin
    ? 0.04
    : waveLyricStyle === 'editorial-cinema'
      ? 0.12
      : 0.06

  // Reset unit ref array length whenever active slot changes
  const totalPrimaryUnits =
    (currentSlot?.line1Tokens.length ?? 0) + (currentSlot?.line2Tokens.length ?? 0)
  primaryUnitRefs.current = primaryUnitRefs.current.slice(0, totalPrimaryUnits)

  // 60FPS Direct-DOM Kinetic Liquid Sweep + Frontier Micro-Float + Mid/Bass Audio Linkage
  useEffect(() => {
    if (!isActiveStage) return

    let rafId: number | null = null
    let lastNow = performance.now()
    let prevBass = 0
    let lastBeatAt = 0
    let beatSpacingBoost = 0

    const init = usePlayerStore.getState()
    let anchorMediaTime = init.currentTime
    let anchorPerfNow = performance.now()

    const unsubscribeStore = usePlayerStore.subscribe((state, prev) => {
      if (state.currentTime !== prev.currentTime || state.lyricsOffset !== prev.lyricsOffset) {
        anchorMediaTime = state.currentTime
        anchorPerfNow = performance.now()
      }
    })

    const applyKineticFrame = (now: number, dt: number): void => {
      const st = usePlayerStore.getState()
      const estMediaTime = st.isPlaying
        ? anchorMediaTime + Math.min(0.35, Math.max(0, (now - anchorPerfNow) / 1000))
        : st.currentTime

      const bands =
        !quietMode && st.isPlaying
          ? audioEngine.sampleBandEnergies(now)
          : { bass: 0, mid: 0, treble: 0 }

      // 1. Low-frequency (kick/beat) transient: +0.015em letter-spacing elastic pulse -> 400ms damped decay
      const bassRise = Math.max(0, bands.bass - prevBass)
      prevBass = bands.bass
      if (!quietMode && st.isPlaying && bands.bass > 0.38 && bassRise > 0.12 && now - lastBeatAt > 260) {
        lastBeatAt = now
        beatSpacingBoost = 1.0
      }
      beatSpacingBoost *= Math.pow(0.012, dt)
      const dynamicLs = `${(baseLetterSpacingEm + beatSpacingBoost * 0.015).toFixed(4)}em`
      if (activeLine1WrapRef.current) {
        activeLine1WrapRef.current.style.letterSpacing = dynamicLs
      }
      if (activeLine2WrapRef.current && currentSlot && !currentSlot.lines.isTranslation) {
        activeLine2WrapRef.current.style.letterSpacing = dynamicLs
      }

      // 2. Pseudo word-by-word liquid sweep + frontier micro-float + mid vocal glow
      const spans = primaryUnitRefs.current
      const count = totalPrimaryUnits
      if (count === 0) return

      if (st.lyricsStatus !== 'synced' || !currentSlot?.sourceLine || st.activeLyricIndex < 0) {
        for (let i = 0; i < count; i++) {
          const el = spans[i]
          if (!el) continue
          el.style.opacity = '0.95'
          el.style.transform = 'translate3d(0, 0, 0) scale(1)'
          el.style.textShadow = baseTextShadow
        }
        return
      }

      const startSec = currentSlot.sourceLine.time + st.lyricsOffset
      const nextLyric = st.lyrics[currentSlot.lyricIndex + 1]
      const nextSec = nextLyric ? nextLyric.time + st.lyricsOffset : null
      const fullText = currentSlot.lines.line2 && !currentSlot.lines.isTranslation
        ? `${currentSlot.lines.line1} ${currentSlot.lines.line2}`
        : currentSlot.lines.line1

      const progress = computePseudoWordSweepProgress(
        fullText,
        startSec,
        nextSec,
        estMediaTime,
        st.duration
      )

      const cursor = progress * count - 0.15
      const vocalGlowRadius = 14 + bands.mid * 8
      const vocalGlowAlpha = 0.55 + bands.mid * 0.35

      for (let i = 0; i < count; i++) {
        const el = spans[i]
        if (!el) continue

        const dist = i - cursor
        if (dist < -0.95) {
          // Already sung: crisp high-clarity pure white
          el.style.setProperty('--unit-rest-opacity', '0.95')
          el.style.opacity = '0.95'
          el.style.transform = 'translate3d(0, 0, 0) scale(1)'
          el.style.textShadow = baseTextShadow
        } else if (dist <= 0.95) {
          // Sweep frontier (1-2 units): real-time micro-float + scale 1.04 + mid-driven glow
          const f = Math.max(0, 1 - Math.abs(dist) / 1.05)
          const op = (0.42 + (0.95 - 0.42) * Math.min(1, 0.55 + f * 0.65)).toFixed(3)
          const ty = -2.5 * f
          const sc = 1 + 0.04 * f
          const ga = (vocalGlowAlpha * f).toFixed(3)
          el.style.setProperty('--unit-rest-opacity', op)
          el.style.opacity = op
          el.style.transform = `translate3d(0, ${ty.toFixed(2)}px, 0) scale(${sc.toFixed(4)})`
          el.style.textShadow = `0 0 ${vocalGlowRadius.toFixed(1)}px rgba(255, 255, 255, ${ga}), ${baseTextShadow}`
        } else {
          // Unsung: low-presence translucent pure white
          el.style.setProperty('--unit-rest-opacity', '0.42')
          el.style.opacity = '0.42'
          el.style.transform = 'translate3d(0, 0, 0) scale(1)'
          el.style.textShadow = baseTextShadow
        }
      }
    }

    const tick = (now: number): void => {
      if (!renderGate.isActive() || !isActiveStage || quietMode) {
        rafId = null
        return
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000))
      lastNow = now
      applyKineticFrame(now, dt)

      if (usePlayerStore.getState().isPlaying) {
        rafId = window.requestAnimationFrame(tick)
      } else {
        rafId = null
      }
    }

    // Paint initial state immediately
    applyKineticFrame(performance.now(), 0.016)

    if (isPlaying && !quietMode && renderGate.isActive()) {
      rafId = window.requestAnimationFrame(tick)
    }

    const unsubscribeGate = renderGate.subscribe((active) => {
      if (active && isPlaying && !quietMode && isActiveStage && rafId === null) {
        anchorMediaTime = usePlayerStore.getState().currentTime
        anchorPerfNow = performance.now()
        lastNow = performance.now()
        rafId = window.requestAnimationFrame(tick)
      } else if (!active && rafId !== null) {
        window.cancelAnimationFrame(rafId)
        rafId = null
      }
    })

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId)
      unsubscribeStore()
      unsubscribeGate()
    }
  }, [
    isActiveStage,
    isPlaying,
    quietMode,
    currentSlot,
    totalPrimaryUnits,
    baseLetterSpacingEm,
    baseTextShadow
  ])

  // Close right-click context menu on outside click or Escape
  useEffect(() => {
    if (!contextMenu) return
    const onMouseDown = (e: MouseEvent): void => {
      if (menuRef.current && menuRef.current.contains(e.target as Node)) return
      setContextMenu(null)
    }
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.code === 'Escape') setContextMenu(null)
    }
    window.addEventListener('mousedown', onMouseDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [contextMenu])

  const openContextMenu = (
    clientX: number,
    clientY: number,
    line: LyricLine | null
  ): void => {
    const menuW = 212
    const menuH = line ? 276 : 168
    const clampedX = Math.min(window.innerWidth - menuW - 16, Math.max(16, clientX))
    const clampedY = Math.min(window.innerHeight - menuH - 16, Math.max(16, clientY))
    setContextMenu({ x: clampedX, y: clampedY, line })
  }

  const handleExportLyricCardAction = async (): Promise<void> => {
    if (!contextMenu?.line || !currentTrack || isExportingCard) return
    const targetLine = contextMenu.line
    setContextMenu(null)
    setIsExportingCard(true)
    try {
      const dataUrl = await generateLyricCardPngDataUrl({
        track: currentTrack,
        line: targetLine,
        coverDataUrl,
        palette
      })
      const timeSlug = formatTime(targetLine.time).replace(':', '-')
      const defaultFileName = `${currentTrack.artist} - ${currentTrack.title}_${timeSlug}.png`
      const res = await window.aetherAPI.library.saveLyricCardPng({
        defaultFileName,
        dataUrl
      })
      if (res.saved) {
        showToast('高清歌词卡片已导出')
      }
    } catch (err) {
      console.error('[WaveStageView] Failed to export lyric card:', err)
      showToast('导出卡片失败')
    } finally {
      setIsExportingCard(false)
    }
  }

  const edgeChromeClass = isImmersive
    ? 'opacity-0 pointer-events-none duration-700 ease-out'
    : 'opacity-80 pointer-events-auto duration-250 ease-out'

  const isCinemaStyle = waveLyricStyle === 'editorial-cinema'
  const isDepthStyle = waveLyricStyle === 'depth-horizon'
  const primaryFontClass = isCinemaStyle ? 'font-editorial-serif font-normal' : 'font-light'

  const renderKineticTokens = (
    tokens: KineticToken[],
    globalOffset: number,
    isExit: boolean
  ): React.ReactNode =>
    tokens.map((tok, idx) => {
      const unitIndex = globalOffset + idx
      const hasRightGap = tok.trailingSpace && idx < tokens.length - 1
      return (
        <span
          key={idx}
          ref={
            isExit
              ? undefined
              : (el) => {
                  primaryUnitRefs.current[unitIndex] = el
                }
          }
          style={
            {
              marginRight: hasRightGap ? '0.28em' : undefined,
              animationDelay: isExit ? undefined : `${unitIndex * STAGGER_PER_UNIT_MS}ms`,
              '--unit-rest-opacity': isExit ? '0.95' : '0.42',
              textShadow: baseTextShadow
            } as React.CSSProperties
          }
          className={isExit ? 'inline-block' : 'kinetic-unit-enter'}
        >
          {tok.text}
        </span>
      )
    })

  const renderSlot = (slot: KineticSlot, role: 'enter' | 'exit'): React.ReactNode => {
    const isExit = role === 'exit'
    const hasTwoLines = Boolean(slot.lines.line2)
    const isCinemaDual = isCinemaStyle && hasTwoLines
    const slotIsLatin = isPredominantlyLatin(slot.lines.line1)
    const slotHasJp = hasJapaneseKana(slot.lines.line1)
    const subHasJp = slot.lines.line2 ? hasJapaneseKana(slot.lines.line2) : false

    // Latin occupies wider horizontal advance, so scale to 0.88x of CJK and use 0.04em tracking
    const slotFontSize = slotIsLatin
      ? isCinemaStyle
        ? 'clamp(30px, 2.82vw, 37px)'
        : 'clamp(33px, 3.08vw, 39px)'
      : isCinemaStyle
        ? 'clamp(34px, 3.2vw, 42px)'
        : 'clamp(38px, 3.5vw, 44px)'
    const slotLetterSpacing = slotIsLatin
      ? 0.04
      : isCinemaStyle
        ? 0.12
        : 0.06

    return (
      <div
        key={`${role}-${slot.key}`}
        data-testid={isExit ? 'wave-exiting-lyric' : 'wave-hero-lyric'}
        className={`absolute inset-0 flex flex-col justify-center ${
          isCinemaDual ? 'mx-auto max-w-[68vw] px-6' : 'items-center px-10 text-center'
        } ${isExit ? 'pointer-events-none kinetic-line-exit' : ''}`}
      >
        <p
          ref={isExit ? undefined : activeLine1WrapRef}
          style={
            {
              fontSize: slotFontSize,
              letterSpacing: `${slotLetterSpacing}em`,
              color: 'rgba(255, 255, 255, 0.96)',
              textWrap: 'balance',
              '--ls-enter-start': isCinemaStyle && !slotIsLatin ? '0.20em' : `${(slotLetterSpacing + 0.08).toFixed(2)}em`,
              '--ls-enter-end': `${slotLetterSpacing}em`
            } as React.CSSProperties
          }
          className={`leading-[1.42] ${primaryFontClass} ${
            slotHasJp ? 'japanese-strict-break' : ''
          } ${isExit ? '' : 'kinetic-line-converge'} ${
            isCinemaDual ? 'max-w-[68vw] self-start text-left -translate-x-2' : 'max-w-[78vw]'
          }`}
        >
          {renderKineticTokens(slot.line1Tokens, 0, isExit)}
        </p>

        {slot.lines.line2 &&
          (slot.lines.isTranslation ? (
            <p
              style={{
                fontSize: 'clamp(17px, 1.5vw, 19px)',
                letterSpacing: isCinemaStyle ? '0.08em' : '0.05em',
                color: 'rgba(255, 255, 255, 0.80)',
                textShadow: baseTextShadow,
                textWrap: 'balance'
              }}
              className={`mt-3.5 leading-[1.45] ${primaryFontClass} ${
                subHasJp ? 'japanese-strict-break' : ''
              } ${isExit ? '' : 'kinetic-sub-enter'} ${
                isCinemaDual ? 'max-w-[68vw] self-end text-right translate-x-2' : 'max-w-[74vw]'
              }`}
            >
              {slot.lines.line2}
            </p>
          ) : (
            <p
              ref={isExit ? undefined : activeLine2WrapRef}
              style={
                {
                  fontSize: slotFontSize,
                  letterSpacing: `${slotLetterSpacing}em`,
                  color: 'rgba(255, 255, 255, 0.96)',
                  textWrap: 'balance',
                  '--ls-enter-start': isCinemaStyle && !slotIsLatin ? '0.20em' : `${(slotLetterSpacing + 0.08).toFixed(2)}em`,
                  '--ls-enter-end': `${slotLetterSpacing}em`
                } as React.CSSProperties
              }
              className={`mt-2.5 leading-[1.42] ${primaryFontClass} ${
                subHasJp ? 'japanese-strict-break' : ''
              } ${isExit ? '' : 'kinetic-line-converge'} ${
                isCinemaDual ? 'max-w-[68vw] self-end text-right translate-x-2' : 'max-w-[78vw]'
              }`}
            >
              {renderKineticTokens(slot.line2Tokens, slot.line1Tokens.length, isExit)}
            </p>
          ))}
      </div>
    )
  }

  return (
    <section
      data-testid="wave-stage-view"
      data-lyric-style={waveLyricStyle}
      onContextMenu={(e) => {
        if (!currentTrack) return
        e.preventDefault()
        openContextMenu(e.clientX, e.clientY, heroLine)
      }}
      className="relative flex h-full w-full flex-col items-center justify-center overflow-hidden select-none"
    >
      {/* Top-Right 2.5s Low-Presence Auto Mood/BPM Routing Pill */}
      <div
        data-testid="auto-mood-pill"
        className={`pointer-events-none fixed right-6 top-14 z-30 rounded-full border border-white/15 bg-black/22 px-3 py-1 text-[11px] font-medium tracking-wide text-white/85 backdrop-blur-xl transition-all duration-500 ${
          visibleAutoPill
            ? 'translate-y-0 opacity-85'
            : '-translate-y-1 opacity-0'
        }`}
      >
        {visibleAutoPill ?? ''}
      </div>

      {/* Ephemeral Toast Pill */}
      {waveToast && (
        <div className="pointer-events-none fixed top-16 left-1/2 z-40 -translate-x-1/2 rounded-full border border-white/20 bg-black/35 px-3.5 py-1 text-[11px] text-white/95 backdrop-blur-xl">
          {waveToast}
        </div>
      )}

      {/* Dead-Center Kinetic Typography Stage */}
      <div className="relative z-10 flex w-full max-w-[86vw] flex-col items-center justify-center">
        {!currentTrack ? (
          <div className="flex flex-col items-center gap-4 text-center">
            <h1
              style={{
                fontSize: 'clamp(36px, 3.4vw, 44px)',
                letterSpacing: '0.08em',
                color: 'rgba(255, 255, 255, 0.96)',
                textShadow: baseTextShadow
              }}
              className={primaryFontClass}
            >
              Aether Player
            </h1>
            <button
              type="button"
              data-interactive-zone="true"
              onClick={() => void importFolder()}
              className="rounded-full border border-white/25 bg-black/15 px-5 py-2 text-xs font-medium text-white/90 backdrop-blur-md transition hover:border-white/45 hover:bg-black/25"
            >
              选择本地音乐文件夹
            </button>
          </div>
        ) : (
          <>
            {/* Style 3 (Depth Horizon): Restrained Previous Line Anchor */}
            {isDepthStyle && lyricsStatus === 'synced' && (
              <div className="mb-3 flex min-h-[34px] items-center justify-center">
                {prevLine && (
                  <button
                    key={`depth-prev-${currentTrackId}-${resolvedHeroIdx - 1}`}
                    type="button"
                    data-interactive-zone="true"
                    data-testid="depth-prev-lyric"
                    onClick={() => seekTo(Math.max(0, prevLine.time + lyricsOffset))}
                    style={{
                      transform: 'translate3d(0, -6px, 0) scale(0.90)',
                      opacity: 0.2,
                      textShadow: baseTextShadow,
                      letterSpacing: '0.06em'
                    }}
                    className="max-w-[70vw] truncate bg-transparent px-3 py-1 text-[20px] font-light text-white transition-opacity duration-500 hover:opacity-70"
                  >
                    {prevLine.text}
                  </button>
                )}
              </div>
            )}

            {/* Active Kinetic Crossfade Core */}
            <div
              data-interactive-zone="true"
              onContextMenu={(e) => {
                e.preventDefault()
                e.stopPropagation()
                openContextMenu(e.clientX, e.clientY, heroLine)
              }}
              className="relative h-[220px] w-full"
            >
              {exitingSlot && renderSlot(exitingSlot, 'exit')}
              {currentSlot && renderSlot(currentSlot, 'enter')}
            </div>

            {/* Style 3 (Depth Horizon): Restrained Next Line Anchor */}
            {isDepthStyle && lyricsStatus === 'synced' && (
              <div className="mt-3 flex min-h-[34px] items-center justify-center">
                {nextLine && (
                  <button
                    key={`depth-next-${currentTrackId}-${resolvedHeroIdx + 1}`}
                    type="button"
                    data-interactive-zone="true"
                    data-testid="depth-next-lyric"
                    onClick={() => seekTo(Math.max(0, nextLine.time + lyricsOffset))}
                    style={{
                      transform: 'translate3d(0, 4px, 0) scale(0.92)',
                      opacity: 0.28,
                      textShadow: baseTextShadow,
                      letterSpacing: '0.06em'
                    }}
                    className="max-w-[70vw] truncate bg-transparent px-3 py-1 text-[20px] font-light text-white transition-opacity duration-500 hover:opacity-75"
                  >
                    {nextLine.text}
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* Subtle Instrumental Quick-Fix Action (only visible on mouse move when instrumental) */}
      {currentTrack && lyricsStatus === 'empty' && (
        <div
          data-interactive-zone="true"
          className={`fixed bottom-16 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2.5 rounded-full bg-black/15 px-3.5 py-1 text-[11px] text-white/80 backdrop-blur-md transition-opacity ${edgeChromeClass}`}
        >
          <span>{manualInstrumental ? '纯音乐模式' : '未匹配同步歌词'}</span>
          <span className="text-white/30">·</span>
          <button
            type="button"
            onClick={() => setManualSearchOpen(true)}
            className="transition hover:text-white"
          >
            手动搜索歌词
          </button>
          <span className="text-white/30">·</span>
          <button
            type="button"
            onClick={() => void importLocalLrcForCurrentTrack()}
            className="transition hover:text-white"
          >
            导入 .lrc
          </button>
          {manualInstrumental && (
            <>
              <span className="text-white/30">·</span>
              <button
                type="button"
                onClick={() => void setTrackManualInstrumental(false)}
                className="transition hover:text-white"
              >
                恢复搜词
              </button>
            </>
          )}
        </div>
      )}

      {/* Edge Mini Cover & Transport Controls — completely hidden (opacity: 0) when idle 2.5s */}
      <div
        data-interactive-zone="true"
        data-testid="wave-mini-cover-buoy"
        className={`group/buoy fixed bottom-5 left-6 z-20 flex items-center gap-3 rounded-full bg-black/18 py-1.5 pl-1.5 pr-3.5 backdrop-blur-md transition-all ${edgeChromeClass}`}
      >
        <button
          type="button"
          onClick={() => setStageMode('split')}
          title="点击返回双栏舞台 (快捷键 V)"
          className="relative h-9 w-9 shrink-0 overflow-hidden rounded-full bg-white/10 ring-1 ring-white/25 transition-transform duration-300 hover:scale-105"
        >
          {coverDataUrl ? (
            <img
              src={coverDataUrl}
              alt={currentTrack?.title ?? 'Cover'}
              className="h-full w-full object-cover"
              draggable={false}
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-black/30">
              <div className="h-3.5 w-3.5 rounded-full border border-white/30" />
            </div>
          )}
          <span className="absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 transition-opacity duration-200 group-hover/buoy:opacity-100">
            <Columns2 className="h-3.5 w-3.5 text-white" />
          </span>
        </button>

        <div className="flex max-w-[165px] flex-col">
          <span className="truncate text-[12px] font-medium text-white/95">
            {currentTrack ? currentTrack.title : 'Aether Player'}
          </span>
          <span className="truncate text-[10.5px] text-white/65">
            {currentTrack ? currentTrack.artist : '动力学涟漪舞台'}
          </span>
        </div>

        <div className="ml-1 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void playPrev()}
            className="flex h-7 w-7 items-center justify-center text-white/75 transition hover:text-white"
            title="上一首"
            aria-label="上一首"
          >
            <SkipBack className="h-3.5 w-3.5 fill-current" />
          </button>

          <button
            type="button"
            onClick={() => void togglePlay()}
            className="flex h-7 w-7 items-center justify-center text-white transition hover:scale-110"
            title={isPlaying ? '暂停 (Space)' : '播放 (Space)'}
            aria-label={isPlaying ? '暂停' : '播放'}
          >
            {isBuffering ? (
              <Loader2 className="h-4 w-4 animate-spin text-white" />
            ) : isPlaying ? (
              <Pause className="h-4 w-4 fill-current" />
            ) : (
              <Play className="ml-0.5 h-4 w-4 fill-current" />
            )}
          </button>

          <button
            type="button"
            onClick={() => void playNext(false)}
            className="flex h-7 w-7 items-center justify-center text-white/75 transition hover:text-white"
            title="下一首"
            aria-label="下一首"
          >
            <SkipForward className="h-3.5 w-3.5 fill-current" />
          </button>

          <button
            type="button"
            onClick={toggleQuietMode}
            className={`relative flex h-7 w-7 items-center justify-center transition ${
              quietMode ? 'text-white/40 hover:text-white/80' : 'text-white/75 hover:text-white'
            }`}
            title={quietMode ? '恢复涟漪动效 (R)' : '静谧锁死 (R)'}
          >
            <Sparkles className="h-3.5 w-3.5" />
            {quietMode && (
              <span className="pointer-events-none absolute h-[1.5px] w-3.5 rotate-45 rounded-full bg-white/70" />
            )}
          </button>

          <button
            type="button"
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
            className="flex h-7 w-7 items-center justify-center text-white/75 transition hover:text-white"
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
            onClick={() => void window.aetherAPI.companion.enterMiniMode()}
            className="flex h-7 w-7 items-center justify-center text-white/75 transition hover:text-white"
            title="切换迷你悬浮胶囊 (Ctrl+M)"
          >
            <PictureInPicture2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Bottom-Right Subtle Time Readout (fades out completely after 2.5s stillness) */}
      <div
        className={`pointer-events-none fixed right-6 bottom-5 z-20 rounded-full bg-black/15 px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-white/85 backdrop-blur-md transition-opacity ${edgeChromeClass}`}
      >
        {formatTime(effectiveTime)} / {formatTime(safeDuration)}
      </div>

      {/* Window Bottom-Edge Flush 2px Interactive Progress Line (hidden in immersive mode) */}
      <div
        data-interactive-zone="true"
        data-testid="wave-bottom-progress-bar"
        onPointerMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect()
          if (rect.width > 0) {
            setHoverProgressPct(
              Math.min(100, Math.max(0, ((e.clientX - rect.left) / rect.width) * 100))
            )
          }
        }}
        onPointerLeave={() => setHoverProgressPct(null)}
        className={`group/bar fixed inset-x-0 bottom-0 z-30 flex h-4 items-end transition-opacity ${edgeChromeClass}`}
      >
        {hoverProgressPct !== null && safeDuration > 0 && (
          <div
            style={{ left: `${hoverProgressPct}%` }}
            className="pointer-events-none absolute bottom-3 -translate-x-1/2 rounded-md bg-black/55 px-2 py-0.5 text-[10px] font-medium tabular-nums text-white/90 backdrop-blur-md"
          >
            {formatTime((hoverProgressPct / 100) * safeDuration)}
          </div>
        )}

        <div
          data-testid="wave-bottom-progress-track"
          className="relative h-[2px] w-full bg-white/25 transition-all duration-200 group-hover/bar:h-[5px] group-hover/bar:bg-white/35"
        >
          <div
            className="h-full bg-white/95 transition-none"
            style={{ width: `${progressPercent}%` }}
          />
        </div>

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
          className="absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
          aria-label="底部播放进度线"
        />
      </div>

      {/* Right-Click Lyric Context Menu */}
      {contextMenu && (
        <div
          ref={menuRef}
          role="menu"
          data-interactive-zone="true"
          data-testid="lyric-context-menu"
          style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
          className="fixed z-50 w-52 overflow-hidden rounded-xl border border-white/[0.12] bg-[#0D0F17]/94 p-1.5 shadow-[0_22px_54px_rgba(0,0,0,0.78)] backdrop-blur-2xl"
        >
          {contextMenu.line && (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = contextMenu.line!
                  setContextMenu(null)
                  const marked = toggleLyricBookmark(target)
                  showToast(marked ? `已定格金句 · ${formatTime(target.time)}` : '已移除金句标记')
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-white/85 transition hover:bg-white/[0.08] hover:text-white"
              >
                <Bookmark
                  className={`h-3.5 w-3.5 ${
                    isLineBookmarked(contextMenu.line.time)
                      ? 'fill-white text-white'
                      : 'text-white/65'
                  }`}
                />
                <span>
                  {isLineBookmarked(contextMenu.line.time) ? '取消金句标记' : '标记金句'}
                </span>
              </button>

              <button
                type="button"
                role="menuitem"
                disabled={isExportingCard}
                onClick={() => void handleExportLyricCardAction()}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-white/85 transition hover:bg-white/[0.08] hover:text-white disabled:opacity-50"
              >
                {isExportingCard ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-white/75" />
                ) : (
                  <Download className="h-3.5 w-3.5 text-white/65" />
                )}
                <span>导出歌词卡片</span>
              </button>

              <div className="my-1 h-px bg-white/[0.07]" />
            </>
          )}

          {lyricsStatus === 'synced' && (
            <>
              <div className="px-2.5 py-1">
                <div className="flex items-center justify-between text-[10.5px] text-white/40">
                  <span>时间轴微调</span>
                  <span className="tabular-nums text-white/65">
                    {formatSignedOffset(lyricsOffset)}
                  </span>
                </div>
                <div className="mt-1.5 flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      void adjustLyricsOffset(-0.5).then((val) => {
                        showToast(`歌词提前 0.5s (${formatSignedOffset(val)})`)
                      })
                    }}
                    className="flex-1 rounded-md border border-white/[0.08] bg-white/[0.04] py-1 text-[11px] text-white/80 transition hover:bg-white/[0.1] hover:text-white"
                  >
                    提前 0.5s [
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void adjustLyricsOffset(0.5).then((val) => {
                        showToast(`歌词延后 0.5s (${formatSignedOffset(val)})`)
                      })
                    }}
                    className="flex-1 rounded-md border border-white/[0.08] bg-white/[0.04] py-1 text-[11px] text-white/80 transition hover:bg-white/[0.1] hover:text-white"
                  >
                    延后 0.5s ]
                  </button>
                  {Math.abs(lyricsOffset) > 0.01 && (
                    <button
                      type="button"
                      onClick={() => {
                        void resetLyricsOffset()
                        showToast('时间轴偏移已归零')
                      }}
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-white/[0.08] bg-white/[0.04] text-white/65 transition hover:bg-white/[0.1] hover:text-white"
                    >
                      <RotateCcw className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>
              <div className="my-1 h-px bg-white/[0.07]" />
            </>
          )}

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setContextMenu(null)
              setManualSearchOpen(true)
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-white/85 transition hover:bg-white/[0.08] hover:text-white"
          >
            <Search className="h-3.5 w-3.5 text-white/65" />
            <span>手动搜索歌词</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setContextMenu(null)
              void importLocalLrcForCurrentTrack().then((ok) => {
                if (ok) showToast('已导入并绑定本地 .lrc')
              })
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-white/85 transition hover:bg-white/[0.08] hover:text-white"
          >
            <FolderOpen className="h-3.5 w-3.5 text-white/65" />
            <span>导入本地 .lrc</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setContextMenu(null)
              void setTrackManualInstrumental(true)
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-white/75 transition hover:bg-white/[0.08] hover:text-white"
          >
            <EyeOff className="h-3.5 w-3.5 text-white/55" />
            <span>标记为纯音乐 / 隐藏歌词</span>
          </button>
        </div>
      )}
    </section>
  )
}
