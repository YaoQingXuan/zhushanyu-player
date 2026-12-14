import React, { useEffect, useState } from 'react'
import {
  Captions,
  LockOpen,
  Maximize2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  X
} from 'lucide-react'
import { useCompanionData, useCompanionWindowDrag } from '../../hooks/useCompanionData'

export const MiniCapsuleApp: React.FC = () => {
  const { snapshot, windowsState } = useCompanionData()
  const dragHandlers = useCompanionWindowDrag(false)
  const [isHovered, setIsHovered] = useState(false)

  // Ctrl+M while Mini Capsule is focused seamlessly restores Main Window
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.code === 'KeyM' && (e.ctrlKey || e.metaKey) && !e.altKey) {
        e.preventDefault()
        void window.aetherAPI.companion.restoreMainFromMini()
      } else if (e.code === 'Space' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault()
        window.aetherAPI.companion.sendPlayerCommand('toggle-play')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const [ar, ag, ab] = snapshot.accentColor
  const hasTrack = Boolean(snapshot.title)
  const fallbackTrackLine = hasTrack
    ? `${snapshot.title} - ${snapshot.artist || '未知歌手'}`
    : 'Aether Player · 等待播放'

  const centerPrimaryText =
    snapshot.lyricsStatus === 'synced' && snapshot.currentLyricText
      ? snapshot.currentLyricText
      : fallbackTrackLine

  const centerSubText =
    snapshot.lyricsStatus === 'synced' && snapshot.currentLyricText
      ? `${snapshot.title ?? ''}${snapshot.artist ? ` · ${snapshot.artist}` : ''}`
      : hasTrack
        ? '纯享迷你胶囊'
        : '点击还原导入本地音乐'

  // Local lightweight progress interpolation (0..100%) for subtle bottom capsule progress filament
  const [progressPct, setProgressPct] = useState(0)
  useEffect(() => {
    const computePct = (): number => {
      if (!snapshot.duration || snapshot.duration <= 0) return 0
      const elapsed = snapshot.isPlaying
        ? Math.max(0, (Date.now() - snapshot.syncedAtEpochMs) / 1000)
        : 0
      const est = Math.min(snapshot.duration, snapshot.syncedCurrentTime + elapsed)
      return Math.min(100, Math.max(0, (est / snapshot.duration) * 100))
    }

    setProgressPct(computePct())
    if (!snapshot.isPlaying || snapshot.duration <= 0) return

    const timer = window.setInterval(() => {
      setProgressPct(computePct())
    }, 500)
    return () => window.clearInterval(timer)
  }, [snapshot])

  const handleDesktopLyricsQuickAction = (): void => {
    // Triple Anti-Lockout Entry #3: If Desktop Lyrics is currently open & locked, unlock it directly; otherwise toggle show/hide
    if (windowsState.desktopLyricsOpen && windowsState.desktopLyricsLocked) {
      void window.aetherAPI.companion.setDesktopLyricsLocked(false)
    } else {
      void window.aetherAPI.companion.toggleDesktopLyrics()
    }
  }

  return (
    <div
      data-testid="mini-capsule-root"
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      {...dragHandlers}
      style={{
        background: `radial-gradient(155px 76px at 14% 50%, rgba(${ar}, ${ag}, ${ab}, 0.34) 0%, rgba(${ar}, ${ag}, ${ab}, 0.08) 62%, rgba(0, 0, 0, 0) 100%), linear-gradient(135deg, rgba(13, 15, 22, 0.95) 0%, rgba(19, 22, 32, 0.91) 100%)`,
        boxShadow:
          'inset 0 0 0 1px rgba(255, 255, 255, 0.14), inset 0 1px 0 0 rgba(255, 255, 255, 0.22)'
      }}
      className="relative flex h-screen w-screen cursor-grab items-center justify-between overflow-hidden rounded-full px-2.5 select-none active:cursor-grabbing"
    >
      {/* Left: Miniature Rotating / Breathing Circular Album Cover */}
      <div
        className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
        style={{
          boxShadow: `0 0 18px -2px rgba(${ar}, ${ag}, ${ab}, ${snapshot.isPlaying ? '0.62' : '0.28'})`
        }}
      >
        <div
          data-testid="mini-cover-disc"
          style={{ animationDuration: '18s' }}
          className={`h-11 w-11 overflow-hidden rounded-full bg-[#0E1018] ring-1 ring-white/20 ${
            snapshot.isPlaying ? 'animate-spin' : ''
          }`}
        >
          {snapshot.coverThumbDataUrl ? (
            <img
              src={snapshot.coverThumbDataUrl}
              alt={snapshot.title ?? 'Cover'}
              className="h-full w-full object-cover"
              draggable={false}
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-white/10 to-black/60">
              <div className="h-3.5 w-3.5 rounded-full border border-white/30 bg-white/10" />
            </div>
          )}
        </div>
        {/* Center Vinyl Spindle Pin */}
        <span className="pointer-events-none absolute h-2 w-2 rounded-full border border-white/25 bg-[#0B0C10]" />
      </div>

      {/* Middle: Smooth Single-Line Current Lyric (or Title - Artist for Instrumental) */}
      <div className="min-w-0 flex-1 px-3">
        <p
          key={`${snapshot.trackId ?? 'idle'}-${centerPrimaryText}`}
          data-testid="mini-lyric-line"
          className="mini-lyric-slide-in truncate text-[13px] font-medium tracking-[-0.01em] text-white/94"
          title={centerPrimaryText}
        >
          {centerPrimaryText}
        </p>
        <p className="mt-0.5 truncate text-[10.5px] text-white/44" title={centerSubText}>
          {centerSubText}
        </p>
      </div>

      {/* Right Area: Cross-fades between 3 Ultra-Thin Micro Sound Bars (Normal) & Floating Controls (Hover) */}
      <div className="relative flex h-10 shrink-0 items-center justify-end">
        {/* Resting State: 3 Ultra-Thin Low-Frequency Micro Sound Bars */}
        <div
          data-testid="mini-sound-bars"
          className={`flex h-6 w-8 items-center justify-center gap-[3px] pr-2 transition-all duration-200 ${
            isHovered ? 'pointer-events-none scale-90 opacity-0' : 'scale-100 opacity-100'
          }`}
        >
          <span
            className={`w-[1.5px] rounded-full bg-white/75 transition-all ${
              snapshot.isPlaying ? 'mini-bar-1' : 'h-1.5 opacity-40'
            }`}
          />
          <span
            className={`w-[1.5px] rounded-full bg-white/90 transition-all ${
              snapshot.isPlaying ? 'mini-bar-2' : 'h-2.5 opacity-40'
            }`}
          />
          <span
            className={`w-[1.5px] rounded-full bg-white/70 transition-all ${
              snapshot.isPlaying ? 'mini-bar-3' : 'h-1.5 opacity-40'
            }`}
          />
        </div>

        {/* Hover State: Minimalist Floating Controls (-webkit-app-region: no-drag + data-no-drag) */}
        <div
          data-no-drag="true"
          data-testid="mini-hover-controls"
          className={`app-no-drag absolute right-0.5 flex items-center gap-0.5 rounded-full bg-[#0B0D14]/88 px-1.5 py-1 ring-1 ring-white/[0.12] transition-all duration-200 ${
            isHovered
              ? 'pointer-events-auto translate-x-0 opacity-100'
              : 'pointer-events-none translate-x-2 opacity-0'
          }`}
        >
          <button
            type="button"
            onClick={() => window.aetherAPI.companion.sendPlayerCommand('prev')}
            className="flex h-6 w-6 items-center justify-center rounded-full text-white/65 transition hover:bg-white/10 hover:text-white"
            title="上一首"
            aria-label="上一首"
          >
            <SkipBack className="h-3 w-3 fill-current" />
          </button>

          <button
            type="button"
            data-testid="mini-toggle-play"
            onClick={() => window.aetherAPI.companion.sendPlayerCommand('toggle-play')}
            className="flex h-7 w-7 items-center justify-center rounded-full bg-white/90 text-[#0B0C10] transition hover:scale-105 hover:bg-white"
            title={snapshot.isPlaying ? '暂停' : '播放'}
            aria-label={snapshot.isPlaying ? '暂停' : '播放'}
          >
            {snapshot.isPlaying ? (
              <Pause className="h-3.5 w-3.5 fill-current" />
            ) : (
              <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
            )}
          </button>

          <button
            type="button"
            onClick={() => window.aetherAPI.companion.sendPlayerCommand('next')}
            className="flex h-6 w-6 items-center justify-center rounded-full text-white/65 transition hover:bg-white/10 hover:text-white"
            title="下一首"
            aria-label="下一首"
          >
            <SkipForward className="h-3 w-3 fill-current" />
          </button>

          <button
            type="button"
            data-testid="mini-desktop-lyrics-btn"
            onClick={handleDesktopLyricsQuickAction}
            className={`flex h-6 w-6 items-center justify-center rounded-full transition hover:bg-white/10 ${
              windowsState.desktopLyricsOpen
                ? 'text-white'
                : 'text-white/55 hover:text-white'
            }`}
            title={
              windowsState.desktopLyricsOpen && windowsState.desktopLyricsLocked
                ? '解锁桌面歌词鼠标穿透 (Ctrl+Alt+L)'
                : windowsState.desktopLyricsOpen
                  ? '隐藏桌面歌词 (Ctrl+Alt+D)'
                  : '开启桌面歌词 (Ctrl+Alt+D)'
            }
          >
            {windowsState.desktopLyricsOpen && windowsState.desktopLyricsLocked ? (
              <LockOpen className="h-3 w-3 text-amber-200" />
            ) : (
              <Captions className="h-3.5 w-3.5" />
            )}
          </button>

          <button
            type="button"
            data-testid="mini-restore-main"
            onClick={() => void window.aetherAPI.companion.restoreMainFromMini()}
            className="flex h-6 w-6 items-center justify-center rounded-full text-white/65 transition hover:bg-white/10 hover:text-white"
            title="还原主窗口 (Ctrl+M)"
            aria-label="还原主窗口"
          >
            <Maximize2 className="h-3 w-3" />
          </button>

          <button
            type="button"
            data-testid="mini-close-btn"
            onClick={() => void window.aetherAPI.companion.closeMiniMode()}
            className="flex h-6 w-6 items-center justify-center rounded-full text-white/50 transition hover:bg-rose-500/80 hover:text-white"
            title="收起迷你胶囊至系统托盘"
            aria-label="关闭迷你模式"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* Hairline Bottom Progress Filament */}
      <div className="pointer-events-none absolute inset-x-7 bottom-[1px] h-[1.5px] overflow-hidden rounded-full bg-white/[0.06]">
        <div
          className="h-full rounded-full bg-white/55 transition-[width] duration-500"
          style={{ width: `${progressPct}%` }}
        />
      </div>
    </div>
  )
}
