import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUpDown,
  Bookmark,
  Clock,
  Download,
  EyeOff,
  FolderOpen,
  Languages,
  Loader2,
  RotateCcw,
  Search
} from 'lucide-react'
import type { LyricLine, LyricsHitSource } from '@shared/types'
import { audioEngine } from '../core/AudioEngine'
import { renderGate } from '../core/RenderGate'
import { usePlayerStore } from '../store/usePlayerStore'
import { formatTime } from '../utils/format'
import { computePseudoWordSweepProgress } from '../utils/lrcParser'
import { generateLyricCardPngDataUrl } from '../utils/lyricCardGenerator'
import type { FluidPalette } from '../utils/paletteExtractor'

interface LyricsViewProps {
  isImmersive: boolean
  palette: FluidPalette
}

interface ContextMenuState {
  x: number
  y: number
  line: LyricLine | null
}

const WHEEL_LOCK_PAUSE_MS = 4000
const STAGGER_STEP_MS = 30
// Active line readability comes from pure #FFFFFF + soft dark text-shadow; no white bloom at rest
const RESTING_ACTIVE_GLOW = 'none'

const SOURCE_BADGE_MAP: Record<LyricsHitSource, string> = {
  cache: 'CACHE',
  'manual-bind': 'LOCAL LRC',
  'manual-search': 'MATCHED',
  'manual-instrumental': 'INSTRUMENTAL',
  'local-lrc': 'LOCAL LRC',
  embedded: 'EMBEDDED',
  'lrclib-get': 'LRCLIB',
  'lrclib-search': 'LRCLIB',
  netease: 'NETEASE',
  none: ''
}

/**
 * Lightweight 60FPS Depth-of-Field Hierarchy:
 * Strictly ZERO dynamic Gaussian blur() repainting on multi-line giant lyrics!
 * Uses pure compositor-thread opacity hierarchy + micro-scaling.
 */
function computeZeroBlurDepth(
  distance: number,
  isManualScrolling: boolean
): { opacity: number; scale: number } {
  if (distance === 0) {
    return { opacity: 1, scale: 1.035 }
  }

  // Clean translucent pure white for non-active lines: strictly within 0.35 – 0.55
  if (isManualScrolling) {
    const manualOpacity = Math.max(0.35, 0.55 - (distance - 1) * 0.04)
    return { opacity: Number(manualOpacity.toFixed(3)), scale: 0.965 }
  }

  if (distance === 1) return { opacity: 0.55, scale: 0.965 }
  if (distance === 2) return { opacity: 0.47, scale: 0.95 }
  if (distance === 3) return { opacity: 0.41, scale: 0.94 }
  return { opacity: 0.35, scale: 0.93 }
}

function formatSignedOffset(sec: number): string {
  const sign = sec > 0 ? '+' : ''
  return `${sign}${sec.toFixed(1)}s`
}

export const LyricsView: React.FC<LyricsViewProps> = ({ isImmersive, palette }) => {
  const currentTrack = usePlayerStore((s) => s.currentTrack)
  const currentTrackId = currentTrack?.id ?? null
  const coverDataUrl = usePlayerStore((s) => s.coverDataUrl)
  const lyrics = usePlayerStore((s) => s.lyrics)
  const plainLyrics = usePlayerStore((s) => s.plainLyrics)
  const lyricsStatus = usePlayerStore((s) => s.lyricsStatus)
  const lyricsSource = usePlayerStore((s) => s.lyricsSource)
  const lyricsOriginSource = usePlayerStore((s) => s.lyricsOriginSource)
  const lyricsOffset = usePlayerStore((s) => s.lyricsOffset)
  const activeLyricIndex = usePlayerStore((s) => s.activeLyricIndex)
  const isPlaying = usePlayerStore((s) => s.isPlaying)
  const quietMode = usePlayerStore((s) => s.quietMode)
  const stageMode = usePlayerStore((s) => s.stageMode)
  const bookmarksByTrack = usePlayerStore((s) => s.bookmarksByTrack)

  const seekTo = usePlayerStore((s) => s.seekTo)
  const toggleLyricBookmark = usePlayerStore((s) => s.toggleLyricBookmark)
  const setManualSearchOpen = usePlayerStore((s) => s.setManualSearchOpen)
  const importLocalLrcForCurrentTrack = usePlayerStore((s) => s.importLocalLrcForCurrentTrack)
  const setTrackManualInstrumental = usePlayerStore((s) => s.setTrackManualInstrumental)
  const adjustLyricsOffset = usePlayerStore((s) => s.adjustLyricsOffset)
  const lyricsDisplayMode = usePlayerStore((s) => s.lyricsDisplayMode)
  const toggleLyricsDisplayMode = usePlayerStore((s) => s.toggleLyricsDisplayMode)
  const toggleSwapBilingual = usePlayerStore((s) => s.toggleSwapBilingual)
  const hasAnyTranslation = useMemo(() => lyrics.some((l) => Boolean(l.translation)), [lyrics])
  const resetLyricsOffset = usePlayerStore((s) => s.resetLyricsOffset)

  const stageRef = useRef<HTMLDivElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const lineRefs = useRef<(HTMLButtonElement | null)[]>([])
  const activeLineParaRef = useRef<HTMLParagraphElement | null>(null)
  const activePrimarySpanRef = useRef<HTMLSpanElement | null>(null)

  const [focalTranslateY, setFocalTranslateY] = useState(0)
  const [isTrackLayoutReady, setIsTrackLayoutReady] = useState(false)
  const [isManualScrolling, setIsManualScrolling] = useState(false)
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null)
  const [isExportingCard, setIsExportingCard] = useState(false)
  const [feedbackToast, setFeedbackToast] = useState<string | null>(null)

  const manualCooldownTimerRef = useRef<number | null>(null)
  const toastTimerRef = useRef<number | null>(null)
  const isManualScrollingRef = useRef(false)
  const focalTranslateYRef = useRef(0)

  const bookmarkedTimes = useMemo(() => {
    const list = currentTrackId ? bookmarksByTrack[currentTrackId] ?? [] : []
    return list.map((b) => b.time)
  }, [bookmarksByTrack, currentTrackId])

  const isLineBookmarked = (time: number): boolean =>
    bookmarkedTimes.some((t) => Math.abs(t - time) < 0.08)

  const showToast = (msg: string): void => {
    setFeedbackToast(msg)
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current)
    }
    toastTimerRef.current = window.setTimeout(() => {
      setFeedbackToast(null)
      toastTimerRef.current = null
    }, 1800)
  }

  const computeFocalTargetY = useCallback(
    (indexToFocus: number): number | null => {
      const stage = stageRef.current
      if (!stage || lyrics.length === 0) return null
      const safeIdx = Math.max(0, Math.min(lyrics.length - 1, indexToFocus))
      const lineEl = lineRefs.current[safeIdx]
      if (!lineEl) return null

      const focalAxisY = stage.clientHeight * 0.42
      const lineCenter = lineEl.offsetTop + lineEl.offsetHeight * 0.5
      return focalAxisY - lineCenter
    },
    [lyrics.length]
  )

  // Snap cleanly on track / lyrics document replacement without flying from previous song's Y
  useLayoutEffect(() => {
    setContextMenu(null)
    lineRefs.current = lineRefs.current.slice(0, lyrics.length)
    setIsTrackLayoutReady(false)

    const initialY = computeFocalTargetY(Math.max(0, activeLyricIndex))
    if (initialY !== null) {
      focalTranslateYRef.current = initialY
      setFocalTranslateY(initialY)
    }

    const id = window.requestAnimationFrame(() => {
      const verifiedY = computeFocalTargetY(Math.max(0, usePlayerStore.getState().activeLyricIndex))
      if (verifiedY !== null) {
        focalTranslateYRef.current = verifiedY
        setFocalTranslateY(verifiedY)
      }
      setIsTrackLayoutReady(true)
    })

    return () => window.cancelAnimationFrame(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTrackId, lyrics])

  // Update staggered wave-spring target Y whenever activeLyricIndex advances or viewport resizes
  useEffect(() => {
    const syncActiveTarget = (): void => {
      if (isManualScrollingRef.current || lyricsStatus !== 'synced') return
      const nextTarget = computeFocalTargetY(activeLyricIndex >= 0 ? activeLyricIndex : 0)
      if (nextTarget !== null) {
        focalTranslateYRef.current = nextTarget
        setFocalTranslateY(nextTarget)
      }
    }

    syncActiveTarget()

    const observer = new ResizeObserver(() => {
      syncActiveTarget()
    })
    if (stageRef.current) {
      observer.observe(stageRef.current)
    }

    return () => {
      observer.disconnect()
    }
  }, [activeLyricIndex, lyricsStatus, computeFocalTargetY])

  // Direct DOM pseudo word-by-word feathered wave sweep (T_eff = Math.min(T, Math.max(1.2, N * 0.35)))
  useEffect(() => {
    const updatePseudoWordSweep = (
      currentTime: number,
      totalDuration: number,
      offsetSec: number
    ): void => {
      if (!renderGate.isActive()) return
      const el = activePrimarySpanRef.current
      if (!el || activeLyricIndex < 0 || activeLyricIndex >= lyrics.length) return

      const currentLine = lyrics[activeLyricIndex]
      const nextLine = lyrics[activeLyricIndex + 1]
      const startSec = currentLine.time + offsetSec
      const nextSec = nextLine ? nextLine.time + offsetSec : null

      const progress = computePseudoWordSweepProgress(
        currentLine.text,
        startSec,
        nextSec,
        currentTime,
        totalDuration
      )
      el.style.setProperty('--lyric-prog', `${(progress * 100).toFixed(1)}%`)
    }

    const initialState = usePlayerStore.getState()
    updatePseudoWordSweep(
      initialState.currentTime,
      initialState.duration,
      initialState.lyricsOffset
    )

    // Use a lightweight 60fps interpolation ticker ONLY while playing & visible in Mode A
    // so the feathered wave sweep glides smoothly between HTMLAudioElement timeupdate ticks!
    let sweepRafId: number | null = null
    let anchorMediaTime = initialState.currentTime
    let anchorPerfNow = performance.now()

    const unsubscribeStore = usePlayerStore.subscribe((state, prev) => {
      if (state.currentTime !== prev.currentTime || state.lyricsOffset !== prev.lyricsOffset) {
        anchorMediaTime = state.currentTime
        anchorPerfNow = performance.now()
        updatePseudoWordSweep(state.currentTime, state.duration, state.lyricsOffset)
      }
    })

    const tickSmoothSweep = (now: number): void => {
      if (!renderGate.isActive() || stageMode !== 'split' || quietMode) {
        sweepRafId = null
        return
      }
      const st = usePlayerStore.getState()
      const estTime = st.isPlaying
        ? anchorMediaTime + Math.min(0.35, Math.max(0, (now - anchorPerfNow) / 1000))
        : st.currentTime
      updatePseudoWordSweep(estTime, st.duration, st.lyricsOffset)

      if (st.isPlaying) {
        sweepRafId = window.requestAnimationFrame(tickSmoothSweep)
      } else {
        sweepRafId = null
      }
    }

    if (isPlaying && !quietMode && stageMode === 'split' && renderGate.isActive()) {
      sweepRafId = window.requestAnimationFrame(tickSmoothSweep)
    }

    const unsubscribeGate = renderGate.subscribe((active) => {
      if (active && isPlaying && !quietMode && stageMode === 'split' && sweepRafId === null) {
        anchorMediaTime = usePlayerStore.getState().currentTime
        anchorPerfNow = performance.now()
        sweepRafId = window.requestAnimationFrame(tickSmoothSweep)
      } else if (!active && sweepRafId !== null) {
        window.cancelAnimationFrame(sweepRafId)
        sweepRafId = null
      }
    })

    return () => {
      unsubscribeStore()
      unsubscribeGate()
      if (sweepRafId !== null) {
        window.cancelAnimationFrame(sweepRafId)
      }
    }
  }, [activeLyricIndex, lyrics, isPlaying, quietMode, stageMode])

  // Mid-Frequency Soft Outer Glow Modulation on Active Lyric Line (Zero blur on other lines)
  useEffect(() => {
    let rafId: number | null = null

    const resetGlow = (): void => {
      if (activeLineParaRef.current) {
        activeLineParaRef.current.style.filter = RESTING_ACTIVE_GLOW
      }
    }

    if (quietMode || stageMode !== 'split' || activeLyricIndex < 0 || lyrics.length === 0) {
      resetGlow()
      ;(window as unknown as { __AETHER_LYRICS_HAS_RAF__?: () => boolean }).__AETHER_LYRICS_HAS_RAF__ =
        () => false
      return
    }

    const tickGlow = (now: number): void => {
      if (!renderGate.isActive()) {
        rafId = null
        return
      }

      const bands = audioEngine.sampleBandEnergies(now)
      if (activeLineParaRef.current) {
        // Ultra-restrained mid-frequency halo (keeps #FFFFFF text crisp over bright ripple glints)
        const radius = 10 + bands.mid * 10
        const alpha = bands.mid * 0.12
        activeLineParaRef.current.style.filter =
          alpha < 0.004
            ? 'none'
            : `drop-shadow(0 0 ${radius.toFixed(1)}px rgba(255, 255, 255, ${alpha.toFixed(3)}))`
      }

      if (!isPlaying && bands.mid < 0.001) {
        resetGlow()
        rafId = null
        return
      }

      rafId = window.requestAnimationFrame(tickGlow)
    }

    const startGlowLoop = (): void => {
      if (rafId !== null || !renderGate.isActive()) return
      rafId = window.requestAnimationFrame(tickGlow)
    }

    const stopGlowLoop = (): void => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId)
        rafId = null
      }
    }

    if (isPlaying) {
      startGlowLoop()
    } else {
      resetGlow()
    }

    const unsubscribeGate = renderGate.subscribe((active) => {
      if (active && isPlaying) {
        startGlowLoop()
      } else {
        stopGlowLoop()
      }
    })

    ;(window as unknown as { __AETHER_LYRICS_HAS_RAF__?: () => boolean }).__AETHER_LYRICS_HAS_RAF__ =
      () => rafId !== null

    return () => {
      stopGlowLoop()
      unsubscribeGate()
    }
  }, [isPlaying, quietMode, stageMode, activeLyricIndex, lyrics.length])

  useEffect(() => {
    if (!contextMenu) return

    const onMouseDown = (e: MouseEvent): void => {
      if (menuRef.current && menuRef.current.contains(e.target as Node)) {
        return
      }
      setContextMenu(null)
    }

    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.code === 'Escape') {
        setContextMenu(null)
      }
    }

    window.addEventListener('mousedown', onMouseDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [contextMenu])

  useEffect(() => {
    return () => {
      if (manualCooldownTimerRef.current !== null) {
        window.clearTimeout(manualCooldownTimerRef.current)
      }
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current)
      }
    }
  }, [])

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>): void => {
    if (lyricsStatus !== 'synced' || lyrics.length === 0) return
    if (contextMenu) {
      setContextMenu(null)
    }

    const firstY = computeFocalTargetY(0)
    const lastY = computeFocalTargetY(lyrics.length - 1)
    if (firstY === null || lastY === null) return

    isManualScrollingRef.current = true
    if (!isManualScrolling) {
      setIsManualScrolling(true)
    }

    const minTarget = Math.min(firstY, lastY)
    const maxTarget = Math.max(firstY, lastY)
    const nextY = Math.min(
      maxTarget,
      Math.max(minTarget, focalTranslateYRef.current - e.deltaY * 0.85)
    )
    focalTranslateYRef.current = nextY
    setFocalTranslateY(nextY)

    if (manualCooldownTimerRef.current !== null) {
      window.clearTimeout(manualCooldownTimerRef.current)
    }
    manualCooldownTimerRef.current = window.setTimeout(() => {
      isManualScrollingRef.current = false
      setIsManualScrolling(false)
      manualCooldownTimerRef.current = null
      const latestIdx = usePlayerStore.getState().activeLyricIndex
      const returnTarget = computeFocalTargetY(latestIdx >= 0 ? latestIdx : 0)
      if (returnTarget !== null) {
        focalTranslateYRef.current = returnTarget
        setFocalTranslateY(returnTarget)
      }
    }, WHEEL_LOCK_PAUSE_MS)
  }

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

  const handleStageContextMenu = (e: React.MouseEvent<HTMLElement>): void => {
    if (!currentTrack) return
    e.preventDefault()
    openContextMenu(e.clientX, e.clientY, null)
  }

  const handleLineContextMenu = (
    e: React.MouseEvent<HTMLButtonElement>,
    line: LyricLine
  ): void => {
    e.preventDefault()
    e.stopPropagation()
    openContextMenu(e.clientX, e.clientY, line)
  }

  const handleToggleBookmarkAction = (): void => {
    if (!contextMenu?.line) return
    const targetLine = contextMenu.line
    setContextMenu(null)
    const marked = toggleLyricBookmark(targetLine)
    showToast(marked ? `已定格金句 · ${formatTime(targetLine.time)}` : '已移除金句标记')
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
      console.error('[LyricsView] Failed to export lyric card:', err)
      showToast('导出卡片失败')
    } finally {
      setIsExportingCard(false)
    }
  }

  const resolvedBadge =
    lyricsSource === 'cache'
      ? `${SOURCE_BADGE_MAP[lyricsOriginSource] || 'CACHE'}`
      : SOURCE_BADGE_MAP[lyricsSource]

  const effectiveAnchor = activeLyricIndex >= 0 ? activeLyricIndex : 0
  const visibleWindowStart = Math.max(0, effectiveAnchor - 4)
  const visibleWindowEnd = Math.min(lyrics.length - 1, effectiveAnchor + 6)

  return (
    <section
      onContextMenu={handleStageContextMenu}
      className="relative flex h-full w-full flex-col overflow-hidden pl-4 pr-12 pt-12 pb-8"
    >
      {/* Top-Right Lightweight Status & Offset Pills */}
      <div
        className={`absolute right-10 top-14 z-20 flex items-center gap-2 transition-opacity duration-500 ${
          isImmersive ? 'pointer-events-none opacity-0' : 'opacity-100'
        }`}
      >
        {feedbackToast && (
          <span className="pointer-events-none rounded-full border border-white/[0.14] bg-black/55 px-3 py-0.5 text-[11px] text-white/90 backdrop-blur-xl">
            {feedbackToast}
          </span>
        )}

        {lyricsStatus === 'synced' && Math.abs(lyricsOffset) > 0.01 && (
          <button
            type="button"
            data-interactive-zone="true"
            onClick={() => {
              void resetLyricsOffset()
              showToast('歌词时间轴偏移已归零')
            }}
            title="点击归零时间轴偏移（快捷键 [ / ] 微调）"
            className="flex items-center gap-1 rounded-full border border-white/[0.1] bg-white/[0.05] px-2.5 py-0.5 text-[10px] tabular-nums text-white/65 backdrop-blur-md transition hover:border-white/25 hover:text-white"
          >
            <Clock className="h-2.5 w-2.5" />
            <span>{formatSignedOffset(lyricsOffset)}</span>
          </button>
        )}

        {lyricsStatus === 'plain' && (
          <span
            data-testid="plain-lyrics-notice"
            className="pointer-events-none rounded-full border border-white/[0.08] bg-white/[0.04] px-3 py-0.5 text-[11px] text-white/50 backdrop-blur-md"
          >
            纯文本歌词（不支持滚动）
          </span>
        )}

        {resolvedBadge && (lyricsStatus === 'synced' || lyricsStatus === 'plain') && (
          <button
            type="button"
            data-interactive-zone="true"
            onClick={() => setManualSearchOpen(true)}
            title="点击手动搜索或纠偏歌词（或右键打开歌词菜单）"
            className="rounded-full border border-white/[0.06] bg-white/[0.03] px-2.5 py-0.5 text-[10px] tracking-wider text-white/35 backdrop-blur-md transition hover:border-white/20 hover:text-white/75"
          >
            {resolvedBadge}
          </button>
        )}
      </div>

      {/* Main Viewport: Synced Staggered Wave-Spring Stage OR Static Scrollable Plain-Text Stage */}
      {lyricsStatus === 'plain' && plainLyrics.length > 0 ? (
        <div
          data-interactive-zone="true"
          data-testid="plain-lyrics-scroll"
          className="relative h-full w-full overflow-y-auto pr-4 pt-8 pb-16"
          style={{
            maskImage:
              'linear-gradient(to bottom, transparent 0%, black 10%, black 90%, transparent 100%)',
            WebkitMaskImage:
              'linear-gradient(to bottom, transparent 0%, black 10%, black 90%, transparent 100%)'
          }}
        >
          <div className="mx-auto max-w-[92%] space-y-5 py-6">
            {plainLyrics.map((textLine, idx) => (
              <p
                key={idx}
                className="select-text text-[22px] font-semibold leading-[1.68] tracking-[-0.015em] text-white/75"
              >
                {textLine}
              </p>
            ))}
          </div>
        </div>
      ) : (
        <div
          ref={stageRef}
          onWheel={handleWheel}
          className="relative h-full w-full overflow-hidden"
          style={{
            maskImage:
              'linear-gradient(to bottom, transparent 0%, black 14%, black 86%, transparent 100%)',
            WebkitMaskImage:
              'linear-gradient(to bottom, transparent 0%, black 14%, black 86%, transparent 100%)'
          }}
        >
          {lyrics.length > 0 && (
            <div className="relative flex flex-col items-start">
              {lyrics.map((line, index) => {
                const isActive = index === activeLyricIndex
                const distance = isActive ? 0 : Math.max(1, Math.abs(index - effectiveAnchor))
                const isFarOffscreen = !isManualScrolling && distance > 8
                const bookmarked = isLineBookmarked(line.time)

                const { opacity, scale } = computeZeroBlurDepth(distance, isManualScrolling)
                const effectiveAudioTime = Math.max(0, line.time + lyricsOffset)

                // 30ms incremental wave-spring stagger across visible lyric window
                const isWithinVisibleWave =
                  !isManualScrolling &&
                  isTrackLayoutReady &&
                  index >= visibleWindowStart &&
                  index <= visibleWindowEnd
                const staggerDelayMs = isWithinVisibleWave
                  ? (index - visibleWindowStart) * STAGGER_STEP_MS
                  : 0

                const transitionStyle = !isTrackLayoutReady
                  ? 'none'
                  : isManualScrolling
                    ? 'transform 130ms cubic-bezier(0.22, 1, 0.36, 1), opacity 220ms ease'
                    : 'transform 660ms cubic-bezier(0.19, 1.13, 0.30, 1), opacity 420ms ease'

                return (
                  <button
                    key={`${line.time}-${index}`}
                    ref={(el) => {
                      lineRefs.current[index] = el
                    }}
                    type="button"
                    data-interactive-zone="true"
                    data-lyric-index={index}
                    data-stagger-delay={staggerDelayMs}
                    onClick={() => {
                      if (manualCooldownTimerRef.current !== null) {
                        window.clearTimeout(manualCooldownTimerRef.current)
                        manualCooldownTimerRef.current = null
                      }
                      isManualScrollingRef.current = false
                      setIsManualScrolling(false)
                      setContextMenu(null)
                      seekTo(effectiveAudioTime)
                      if (!isPlaying) {
                        void audioEngine.play()
                      }
                    }}
                    onContextMenu={(e) => handleLineContextMenu(e, line)}
                    style={
                      {
                        '--dof-opacity': isFarOffscreen ? 0 : opacity,
                        transform: `translate3d(0, ${focalTranslateY.toFixed(2)}px, 0) scale(${scale})`,
                        transformOrigin: 'left center',
                        transition: transitionStyle,
                        transitionDelay: `${staggerDelayMs}ms`
                      } as React.CSSProperties
                    }
                    className="lyric-dof-item group relative flex w-full max-w-[96%] items-baseline justify-between gap-4 border-0 bg-transparent px-1 py-4 text-left outline-none will-change-[transform,opacity]"
                  >
                    <div className="min-w-0 flex-1">
                      <p
                        ref={isActive ? activeLineParaRef : null}
                        style={isActive ? { filter: RESTING_ACTIVE_GLOW } : undefined}
                        className={`text-[35px] xl:text-[39px] leading-[1.24] tracking-[-0.022em] text-white ${
                          isActive ? 'font-extrabold' : 'font-bold lyric-inactive-text'
                        }`}
                      >
                        {isActive ? (
                          <span
                            ref={activePrimarySpanRef}
                            data-testid="active-lyric-sweep"
                            className="lyric-sweep-mask"
                          >
                            {line.text}
                          </span>
                        ) : (
                          line.text
                        )}
                      </p>

                      {lyricsDisplayMode === 'bilingual' && line.translation && (
                        <p
                          className={`mt-1.5 text-[16.5px] xl:text-[17.5px] font-medium leading-snug tracking-[-0.01em] ${
                            isActive ? 'lyric-active-translation text-white/80' : 'lyric-inactive-text text-white/75'
                          }`}
                        >
                          {line.translation}
                        </p>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-2 self-center">
                      {bookmarked && (
                        <span
                          className="h-1.5 w-1.5 rounded-full bg-white/90 shadow-[0_0_6px_rgba(255,255,255,0.9)]"
                          title="已标记金句"
                        />
                      )}
                      <span className="translate-x-1 text-[12px] font-medium tabular-nums text-white/0 opacity-0 transition-all duration-200 group-hover:translate-x-0 group-hover:text-white/65 group-hover:opacity-100">
                        {formatTime(effectiveAudioTime)}
                      </span>
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* Minimalist Right-Click Floating Context Menu */}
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
                data-testid="menu-bookmark-lyric"
                onClick={handleToggleBookmarkAction}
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
                data-testid="menu-export-card"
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

          {/* Timeline Offset Fine-Tuning (±0.5s) */}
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
                    data-testid="menu-offset-earlier"
                    onClick={() => {
                      void adjustLyricsOffset(-0.5).then((val) => {
                        showToast(`歌词提前 0.5s (${formatSignedOffset(val)})`)
                      })
                    }}
                    className="flex-1 rounded-md border border-white/[0.08] bg-white/[0.04] py-1 text-[11px] text-white/80 transition hover:bg-white/[0.1] hover:text-white"
                    title="快捷键 ["
                  >
                    提前 0.5s [
                  </button>
                  <button
                    type="button"
                    data-testid="menu-offset-later"
                    onClick={() => {
                      void adjustLyricsOffset(0.5).then((val) => {
                        showToast(`歌词延后 0.5s (${formatSignedOffset(val)})`)
                      })
                    }}
                    className="flex-1 rounded-md border border-white/[0.08] bg-white/[0.04] py-1 text-[11px] text-white/80 transition hover:bg-white/[0.1] hover:text-white"
                    title="快捷键 ]"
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
                      title="重置偏移为 0.0s"
                    >
                      <RotateCcw className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>
              <div className="my-1 h-px bg-white/[0.07]" />
            </>
          )}

          {/* Bilingual Display & Manual Swap Controls */}
          <button
            type="button"
            role="menuitem"
            data-testid="menu-toggle-lyrics-display"
            onClick={() => {
              setContextMenu(null)
              const next = toggleLyricsDisplayMode()
              showToast(next === 'bilingual' ? '歌词显示：原词 + 翻译' : '歌词显示：仅显示原词')
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-white/85 transition hover:bg-white/[0.08] hover:text-white"
          >
            <Languages className="h-3.5 w-3.5 text-white/65" />
            <span>
              {lyricsDisplayMode === 'bilingual' ? '仅显示原词' : '显示原词 + 翻译'}
            </span>
          </button>

          {hasAnyTranslation && (
            <button
              type="button"
              role="menuitem"
              data-testid="menu-swap-bilingual"
              onClick={() => {
                setContextMenu(null)
                void toggleSwapBilingual().then((swapped) => {
                  showToast(swapped ? '已互换主副歌词' : '已恢复默认主副顺序')
                })
              }}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-white/85 transition hover:bg-white/[0.08] hover:text-white"
            >
              <ArrowUpDown className="h-3.5 w-3.5 text-white/65" />
              <span>手动互换主副歌词</span>
            </button>
          )}

          {/* Three Manual Lyrics Correction Entries */}
          <button
            type="button"
            role="menuitem"
            data-testid="menu-manual-search"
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
            data-testid="menu-import-lrc"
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
            data-testid="menu-mark-instrumental"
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
