import React, { useEffect, useRef, useState } from 'react'
import {
  GripHorizontal,
  Lock,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  X
} from 'lucide-react'
import { useCompanionData, useCompanionWindowDrag } from '../../hooks/useCompanionData'
import { computePseudoWordSweepProgress } from '../../utils/lrcParser'

export const DesktopLyricsApp: React.FC = () => {
  const { snapshot, windowsState } = useCompanionData()
  const isLocked = windowsState.desktopLyricsLocked
  const fontSize = windowsState.desktopLyricsFontSize
  const isBilingual = windowsState.desktopLyricsBilingual

  const dragHandlers = useCompanionWindowDrag(isLocked)

  const [isHovered, setIsHovered] = useState(false)
  const [lockNotice, setLockNotice] = useState<string | null>(null)
  const prevLockedRef = useRef<boolean>(isLocked)
  const sweepSpanRef = useRef<HTMLSpanElement | null>(null)

  // Clear hover immediately when locked & show brief non-interactive unlock hint
  useEffect(() => {
    if (isLocked) {
      setIsHovered(false)
    }
    if (prevLockedRef.current !== isLocked) {
      prevLockedRef.current = isLocked
      setLockNotice(
        isLocked
          ? '已锁定鼠标穿透 · 按 Ctrl+Alt+L 或托盘菜单解锁'
          : '桌面歌词已解锁'
      )
      const timer = window.setTimeout(() => {
        setLockNotice(null)
      }, 1500)
      return () => window.clearTimeout(timer)
    }
    return undefined
  }, [isLocked])

  // Locally interpolated 60FPS pseudo-word sweep (zero high-frequency IPC!)
  useEffect(() => {
    let rafId: number | null = null

    const updateSweep = (): void => {
      const span = sweepSpanRef.current
      if (!span) return

      if (
        snapshot.lyricsStatus !== 'synced' ||
        !snapshot.currentLyricText ||
        snapshot.currentLyricStartSec === null
      ) {
        span.style.setProperty('--lyric-prog', '100%')
        return
      }

      const elapsed = snapshot.isPlaying
        ? Math.max(0, (Date.now() - snapshot.syncedAtEpochMs) / 1000)
        : 0
      const estMediaTime = snapshot.syncedCurrentTime + elapsed

      const prog = computePseudoWordSweepProgress(
        snapshot.currentLyricText,
        snapshot.currentLyricStartSec,
        snapshot.nextLyricStartSec,
        estMediaTime,
        snapshot.duration
      )
      span.style.setProperty('--lyric-prog', `${(prog * 100).toFixed(1)}%`)

      if (snapshot.isPlaying) {
        rafId = window.requestAnimationFrame(updateSweep)
      } else {
        rafId = null
      }
    }

    updateSweep()

    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId)
      }
    }
  }, [snapshot])

  const hasTrack = Boolean(snapshot.title)
  const primaryDisplayLine =
    snapshot.lyricsStatus === 'synced' && snapshot.currentLyricText
      ? snapshot.currentLyricText
      : snapshot.lyricsStatus === 'plain' && snapshot.currentLyricText
        ? snapshot.currentLyricText
        : hasTrack
          ? `${snapshot.title} - ${snapshot.artist || '未知歌手'}`
          : 'Aether Player · 桌面歌词就绪'

  const secondaryDisplayLine =
    isBilingual && snapshot.lyricsStatus === 'synced'
      ? snapshot.currentLyricTranslation || snapshot.nextLyricText || null
      : null

  const subFontSize = Math.max(14, Math.round(fontSize * 0.56))
  const showUnlockedChrome = !isLocked && isHovered

  const adjustFontSize = (delta: number): void => {
    const next = Math.min(44, Math.max(22, fontSize + delta))
    void window.aetherAPI.companion.updateDesktopLyricsStyle({ fontSize: next })
  }

  const toggleLineCountMode = (): void => {
    void window.aetherAPI.companion.updateDesktopLyricsStyle({
      bilingual: !isBilingual
    })
  }

  return (
    <div
      data-testid="desktop-lyrics-root"
      data-locked={isLocked ? 'true' : 'false'}
      onMouseEnter={() => {
        if (!isLocked) setIsHovered(true)
      }}
      onMouseLeave={() => setIsHovered(false)}
      {...dragHandlers}
      className={`relative flex h-screen w-screen flex-col items-center justify-center overflow-hidden rounded-2xl px-5 transition-colors duration-200 select-none ${
        showUnlockedChrome
          ? 'cursor-grab bg-[#0B0D14]/60 ring-1 ring-inset ring-white/[0.15] active:cursor-grabbing'
          : 'bg-transparent'
      }`}
    >
      {/* Unlocked Hover Micro-Toolbar (strictly hidden & unmounted when locked) */}
      {!isLocked && (
        <div
          data-testid="desktop-lyrics-toolbar"
          className={`absolute top-2 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-full border border-white/[0.14] bg-[#0D1018]/92 px-2.5 py-1 shadow-[0_8px_24px_rgba(0,0,0,0.55)] transition-all duration-200 ${
            showUnlockedChrome
              ? 'pointer-events-auto translate-y-0 opacity-100'
              : 'pointer-events-none -translate-y-1 opacity-0'
          }`}
        >
          {/* Drag Grip Handle */}
          <div
            className="flex cursor-grab items-center gap-1 pr-1.5 text-white/45 active:cursor-grabbing"
            title="按住拖动桌面歌词位置"
          >
            <GripHorizontal className="h-3.5 w-3.5" />
          </div>

          <div
            data-no-drag="true"
            className="app-no-drag flex items-center gap-1"
          >
            <button
              type="button"
              onClick={() => window.aetherAPI.companion.sendPlayerCommand('prev')}
              className="flex h-6 w-6 items-center justify-center rounded-full text-white/65 transition hover:bg-white/10 hover:text-white"
              title="上一首"
            >
              <SkipBack className="h-3 w-3 fill-current" />
            </button>

            <button
              type="button"
              onClick={() => window.aetherAPI.companion.sendPlayerCommand('toggle-play')}
              className="flex h-6 w-6 items-center justify-center rounded-full text-white/85 transition hover:bg-white/10 hover:text-white"
              title={snapshot.isPlaying ? '暂停' : '播放'}
            >
              {snapshot.isPlaying ? (
                <Pause className="h-3 w-3 fill-current" />
              ) : (
                <Play className="ml-0.5 h-3 w-3 fill-current" />
              )}
            </button>

            <button
              type="button"
              onClick={() => window.aetherAPI.companion.sendPlayerCommand('next')}
              className="flex h-6 w-6 items-center justify-center rounded-full text-white/65 transition hover:bg-white/10 hover:text-white"
              title="下一首"
            >
              <SkipForward className="h-3 w-3 fill-current" />
            </button>

            <span className="mx-1 h-3 w-px bg-white/12" />

            {/* Font Size A- / A+ */}
            <button
              type="button"
              data-testid="desktop-lyrics-font-dec"
              onClick={() => adjustFontSize(-2)}
              className="flex h-6 items-center justify-center rounded-md px-1.5 text-[11px] font-semibold text-white/70 transition hover:bg-white/10 hover:text-white"
              title="缩小字号"
            >
              A-
            </button>
            <button
              type="button"
              data-testid="desktop-lyrics-font-inc"
              onClick={() => adjustFontSize(2)}
              className="flex h-6 items-center justify-center rounded-md px-1.5 text-[11px] font-semibold text-white/70 transition hover:bg-white/10 hover:text-white"
              title="放大字号"
            >
              A+
            </button>

            {/* Single / Dual Line Switch */}
            <button
              type="button"
              data-testid="desktop-lyrics-bilingual-toggle"
              onClick={toggleLineCountMode}
              className="flex h-6 items-center justify-center rounded-md px-2 text-[11px] font-medium text-white/75 transition hover:bg-white/10 hover:text-white"
              title="切换单行 / 双行（原词+翻译）排版"
            >
              {isBilingual ? '双行' : '单行'}
            </button>

            <span className="mx-1 h-3 w-px bg-white/12" />

            {/* Lock Click-Through Button */}
            <button
              type="button"
              data-testid="desktop-lyrics-lock-btn"
              onClick={() => void window.aetherAPI.companion.setDesktopLyricsLocked(true)}
              className="flex h-6 items-center gap-1 rounded-full bg-white/10 px-2.5 text-[11px] font-medium text-white/90 transition hover:bg-white/20 hover:text-white"
              title="锁定桌面歌词并开启鼠标穿透（解锁：Ctrl+Alt+L 或托盘菜单）"
            >
              <Lock className="h-3 w-3" />
              <span>锁定</span>
            </button>

            {/* Close Desktop Lyrics */}
            <button
              type="button"
              data-testid="desktop-lyrics-close-btn"
              onClick={() => void window.aetherAPI.companion.setDesktopLyricsOpen(false)}
              className="flex h-6 w-6 items-center justify-center rounded-full text-white/55 transition hover:bg-rose-500/80 hover:text-white"
              title="关闭桌面歌词 (Ctrl+Alt+D)"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Brief Non-Interactive Lock/Unlock Whisper Notice */}
      {lockNotice && (
        <div className="pointer-events-none absolute top-2.5 left-1/2 z-30 -translate-x-1/2 rounded-full bg-black/75 px-3 py-0.5 text-[11px] font-medium text-white/90">
          {lockNotice}
        </div>
      )}

      {/* High-Contrast Dual-Layer Stroked + Sweeping Lyrics Stage (legible on pure white & pitch black) */}
      <div
        className={`flex w-full flex-col items-center justify-center text-center transition-transform duration-200 ${
          showUnlockedChrome ? 'translate-y-2.5' : 'translate-y-0'
        }`}
      >
        {/* Primary Lyric Line: Crisp Dark Outer Stroke Underlayer + Pure White Feathered Sweep Overlayer */}
        <div
          key={`dl-primary-${snapshot.trackId ?? 'idle'}-${primaryDisplayLine}`}
          className="mini-lyric-slide-in relative max-w-full px-3"
          style={{ fontSize: `${fontSize}px`, lineHeight: 1.24 }}
        >
          {/* Underlayer: Crisp Dark Stroke & Soft Shadow (prevents Chromium text-shadow + background-clip muddying) */}
          <span
            aria-hidden="true"
            className="desktop-lyric-stroke-layer pointer-events-none block truncate font-bold tracking-[-0.015em]"
          >
            {primaryDisplayLine}
          </span>

          {/* Overlayer: Pure White Fill + Pseudo-Word Feathered Luminance Sweep */}
          <span
            ref={sweepSpanRef}
            data-testid="desktop-lyric-primary"
            className="desktop-lyric-sweep-layer absolute inset-x-3 top-0 block truncate font-bold tracking-[-0.015em]"
          >
            {primaryDisplayLine}
          </span>
        </div>

        {/* Optional Dual-Line Translation / Next Preview */}
        {secondaryDisplayLine && (
          <div
            key={`dl-sub-${snapshot.trackId ?? 'idle'}-${secondaryDisplayLine}`}
            className="mini-lyric-slide-in relative mt-1.5 max-w-[92%] px-3"
            style={{ fontSize: `${subFontSize}px`, lineHeight: 1.28 }}
          >
            <span
              aria-hidden="true"
              className="desktop-lyric-sub-stroke pointer-events-none block truncate font-semibold tracking-[-0.01em]"
            >
              {secondaryDisplayLine}
            </span>
            <span
              data-testid="desktop-lyric-secondary"
              className=" absolute inset-x-3 top-0 block truncate font-semibold tracking-[-0.01em] text-white/90"
            >
              {secondaryDisplayLine}
            </span>
          </div>
        )}
      </div>
    </div>
  )
}
