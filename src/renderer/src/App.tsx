import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { CompanionWindowsState, WaveLyricStyleMode } from '@shared/types'
import { CommandPalette } from './components/CommandPalette'
import { FluidBackground, isBlankStageTarget } from './components/FluidBackground'
import { LyricsView } from './components/LyricsView'
import { ManualLyricsModal } from './components/ManualLyricsModal'
import { PlayerDeck } from './components/PlayerDeck'
import { PlaylistDrawer } from './components/PlaylistDrawer'
import { TitleBar } from './components/TitleBar'
import { WaveStageView } from './components/WaveStageView'
import { mountMainCompanionBroadcaster } from './core/CompanionSyncBridge'
import { useImmersiveMode } from './hooks/useImmersiveMode'
import { WAVE_LYRIC_STYLE_MODE_ORDER, usePlayerStore } from './store/usePlayerStore'
import {
  DEFAULT_FLUID_PALETTE,
  extractPaletteFromCover,
  type FluidPalette
} from './utils/paletteExtractor'

const DEFAULT_COMPANION_WINDOWS: CompanionWindowsState = {
  miniModeActive: false,
  desktopLyricsOpen: false,
  desktopLyricsLocked: false,
  desktopLyricsFontSize: 30,
  desktopLyricsBilingual: true
}

function isTextEditableTarget(el: HTMLElement | null): boolean {
  if (!el) return false
  if (el.isContentEditable) return true
  const tag = el.tagName
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (tag === 'INPUT') {
    const inputType = (el as HTMLInputElement).type.toLowerCase()
    return inputType !== 'range' && inputType !== 'button' && inputType !== 'checkbox'
  }
  return false
}

function formatOffsetLabel(sec: number): string {
  return `${sec > 0 ? '+' : ''}${sec.toFixed(1)}s`
}

export const App: React.FC = () => {
  const initialize = usePlayerStore((s) => s.initialize)
  const togglePlay = usePlayerStore((s) => s.togglePlay)
  const seekTo = usePlayerStore((s) => s.seekTo)
  const setVolume = usePlayerStore((s) => s.setVolume)
  const togglePlaylistDrawer = usePlayerStore((s) => s.togglePlaylistDrawer)
  const toggleQuietMode = usePlayerStore((s) => s.toggleQuietMode)
  const toggleStageMode = usePlayerStore((s) => s.toggleStageMode)
  const cycleWaveLyricStyle = usePlayerStore((s) => s.cycleWaveLyricStyle)
  const setWaveLyricStyle = usePlayerStore((s) => s.setWaveLyricStyle)
  const adjustLyricsOffset = usePlayerStore((s) => s.adjustLyricsOffset)
  const bindDroppedLrcFile = usePlayerStore((s) => s.bindDroppedLrcFile)
  const importAndPlayAudioPaths = usePlayerStore((s) => s.importAndPlayAudioPaths)

  const currentTrack = usePlayerStore((s) => s.currentTrack)
  const coverDataUrl = usePlayerStore((s) => s.coverDataUrl)
  const isPlaying = usePlayerStore((s) => s.isPlaying)
  const quietMode = usePlayerStore((s) => s.quietMode)
  const ambianceMode = usePlayerStore((s) => s.ambianceMode)
  const stageMode = usePlayerStore((s) => s.stageMode)
  const waveColorPreset = usePlayerStore((s) => s.waveColorPreset)
  const waveLyricStyle = usePlayerStore((s) => s.waveLyricStyle)
  const detectedBpm = usePlayerStore((s) => s.detectedBpm)
  const activeLyricIndex = usePlayerStore((s) => s.activeLyricIndex)
  const lyricsLength = usePlayerStore((s) => s.lyrics.length)
  const plainLyricsLength = usePlayerStore((s) => s.plainLyrics.length)
  const lyricsStatus = usePlayerStore((s) => s.lyricsStatus)
  const isPlaylistOpen = usePlayerStore((s) => s.isPlaylistOpen)
  const isManualSearchOpen = usePlayerStore((s) => s.isManualSearchOpen)

  const [palette, setPalette] = useState<FluidPalette>(DEFAULT_FLUID_PALETTE)
  const [companionWindows, setCompanionWindows] =
    useState<CompanionWindowsState>(DEFAULT_COMPANION_WINDOWS)
  const [isCenteredMode, setIsCenteredMode] = useState<boolean>(true)
  const [isDraggingLrc, setIsDraggingLrc] = useState(false)
  const [globalToast, setGlobalToast] = useState<string | null>(null)
  const [isStylePickerOpen, setIsStylePickerOpen] = useState(false)
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false)

  const paletteRef = useRef<FluidPalette>(DEFAULT_FLUID_PALETTE)
  paletteRef.current = palette

  const isFullScreenRef = useRef(false)
  const extractReqRef = useRef(0)
  const dragDepthRef = useRef(0)
  const globalToastTimerRef = useRef<number | null>(null)
  const stylePickerTimerRef = useRef<number | null>(null)
  const isStylePickerOpenRef = useRef(false)
  isStylePickerOpenRef.current = isStylePickerOpen
  const isCommandPaletteOpenRef = useRef(false)
  isCommandPaletteOpenRef.current = isCommandPaletteOpen

  const clearStylePickerTimer = useCallback(() => {
    if (stylePickerTimerRef.current !== null) {
      window.clearTimeout(stylePickerTimerRef.current)
      stylePickerTimerRef.current = null
    }
  }, [])

  const closeStylePicker = useCallback(() => {
    clearStylePickerTimer()
    setIsStylePickerOpen(false)
  }, [clearStylePickerTimer])

  const resetStylePickerTimer = useCallback(() => {
    clearStylePickerTimer()
    stylePickerTimerRef.current = window.setTimeout(() => {
      setIsStylePickerOpen(false)
      stylePickerTimerRef.current = null
    }, 3000)
  }, [clearStylePickerTimer])

  const openOrCycleStylePicker = useCallback(() => {
    if (!isStylePickerOpenRef.current) {
      setIsStylePickerOpen(true)
    } else {
      cycleWaveLyricStyle()
    }
    resetStylePickerTimer()
  }, [cycleWaveLyricStyle, resetStylePickerTimer])

  const handleToggleStylePickerFromTitleBar = useCallback(() => {
    if (isStylePickerOpenRef.current) {
      closeStylePicker()
    } else {
      setIsStylePickerOpen(true)
      resetStylePickerTimer()
    }
  }, [closeStylePicker, resetStylePickerTimer])

  const handleSelectStyleMode = useCallback(
    (mode: WaveLyricStyleMode) => {
      setWaveLyricStyle(mode)
      resetStylePickerTimer()
    },
    [setWaveLyricStyle, resetStylePickerTimer]
  )

  useEffect(() => {
    if (stageMode !== 'wave') {
      closeStylePicker()
    }
  }, [stageMode, closeStylePicker])

  useEffect(() => {
    return () => {
      clearStylePickerTimer()
    }
  }, [clearStylePickerTimer])

  const { isImmersive, setImmersiveManual } = useImmersiveMode(
    isPlaylistOpen || isManualSearchOpen,
    stageMode === 'wave' ? 2500 : 3000
  )

  // Mode B (Concentric Ripple Fullscreen Stage) defaults to pure distraction-free state until mouse moves
  useEffect(() => {
    if (stageMode === 'wave' && !isPlaylistOpen && !isManualSearchOpen) {
      setImmersiveManual(true)
    }
  }, [stageMode, isPlaylistOpen, isManualSearchOpen, setImmersiveManual])

  const showGlobalToast = useCallback((msg: string): void => {
    setGlobalToast(msg)
    if (globalToastTimerRef.current !== null) {
      window.clearTimeout(globalToastTimerRef.current)
    }
    globalToastTimerRef.current = window.setTimeout(() => {
      setGlobalToast(null)
      globalToastTimerRef.current = null
    }, 1500)
  }, [])

  const handleSwitchStageWithToast = useCallback((): void => {
    const next = toggleStageMode()
    showGlobalToast(
      next === 'wave' ? '已切换至：WAVE 全屏动感波光舞台' : '已切换至：电影级流体双栏舞台'
    )
  }, [toggleStageMode, showGlobalToast])

  useEffect(() => {
    void initialize().then(() => {
      void window.aetherAPI.library.consumeLaunchAudioFiles().then((paths) => {
        if (paths && paths.length > 0) {
          void importAndPlayAudioPaths(paths)
        }
      })
    })
    const unsubLaunch = window.aetherAPI.library.onLaunchAudioFiles((paths) => {
      if (paths && paths.length > 0) {
        void importAndPlayAudioPaths(paths)
      }
    })
    return () => {
      unsubLaunch()
      if (globalToastTimerRef.current !== null) {
        window.clearTimeout(globalToastTimerRef.current)
      }
    }
  }, [initialize, importAndPlayAudioPaths])

  // Subscribe to companion windows state & mount low-frequency IPC playback broadcaster
  useEffect(() => {
    void window.aetherAPI.companion.getWindowsState().then(setCompanionWindows)
    const unsubWindows = window.aetherAPI.companion.onWindowsStateChange(setCompanionWindows)
    const unsubBroadcaster = mountMainCompanionBroadcaster(() => paletteRef.current.ambientGlow)

    return () => {
      unsubWindows()
      unsubBroadcaster()
    }
  }, [])

  useEffect(() => {
    void window.aetherAPI.windowControls.isFullScreen().then((fs) => {
      isFullScreenRef.current = fs
    })
    const unsubscribe = window.aetherAPI.windowControls.onFullScreenChange((fs) => {
      isFullScreenRef.current = fs
    })
    return unsubscribe
  }, [])

  useEffect(() => {
    const reqId = ++extractReqRef.current
    void extractPaletteFromCover(coverDataUrl).then((nextPalette) => {
      if (reqId === extractReqRef.current) {
        setPalette(nextPalette)
        // Re-push accent color immediately once cover HSL palette resolves
        usePlayerStore.setState({})
      }
    })
  }, [coverDataUrl, currentTrack?.id])

  // Mode A asymmetric 40% / 60% stage opens for both synced LRC and static plain-text lyrics
  useEffect(() => {
    if (!currentTrack) {
      setIsCenteredMode(true)
      return
    }
    if (
      (lyricsStatus === 'synced' && lyricsLength > 0) ||
      (lyricsStatus === 'plain' && plainLyricsLength > 0)
    ) {
      setIsCenteredMode(false)
      return
    }
    if (lyricsStatus === 'empty') {
      setIsCenteredMode(true)
    }
  }, [currentTrack, lyricsLength, plainLyricsLength, lyricsStatus])

  const toggleFullscreenPureImmersive = useCallback(async (): Promise<void> => {
    const store = usePlayerStore.getState()
    if (store.isPlaylistOpen) {
      store.setPlaylistOpen(false)
    }
    const enteredFull = await window.aetherAPI.windowControls.toggleFullScreen()
    isFullScreenRef.current = enteredFull
    setImmersiveManual(enteredFull)
  }, [setImmersiveManual])

  // Global Keyboard Shortcuts (including Ctrl+M Mini Capsule, V Dual-Stage, [ / ] ±0.5s offset)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      // Ctrl+K -> Toggle Spotlight-style Command Palette
      if (e.code === 'KeyK' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
        e.preventDefault()
        setIsCommandPaletteOpen((prev) => !prev)
        return
      }

      if (isCommandPaletteOpenRef.current) {
        if (e.code === 'Escape') {
          e.preventDefault()
          setIsCommandPaletteOpen(false)
        }
        return
      }

      const target = e.target as HTMLElement | null
      if (isTextEditableTarget(target)) {
        if (e.code === 'Escape') {
          target?.blur()
        }
        return
      }

      const hasSystemMod = e.ctrlKey || e.metaKey || e.altKey

      if (e.code === 'Space' && !hasSystemMod) {
        e.preventDefault()
        void togglePlay()
        return
      }

      // Ctrl+M -> Switch seamlessly into Mini Floating Capsule (auto-hides Main Window & hibernates WebGL)
      if (e.code === 'KeyM' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
        e.preventDefault()
        void window.aetherAPI.companion.enterMiniMode()
        return
      }

      if (e.code === 'ArrowRight' && e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault()
        void usePlayerStore.getState().playNext(false)
        return
      }

      if (e.code === 'ArrowLeft' && e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault()
        void usePlayerStore.getState().playPrev()
        return
      }

      if (hasSystemMod) return

      switch (e.code) {
        case 'ArrowLeft': {
          e.preventDefault()
          const state = usePlayerStore.getState()
          if (state.stageMode === 'wave' && isStylePickerOpenRef.current) {
            const idx = WAVE_LYRIC_STYLE_MODE_ORDER.indexOf(state.waveLyricStyleMode)
            const prevIdx =
              (idx - 1 + WAVE_LYRIC_STYLE_MODE_ORDER.length) % WAVE_LYRIC_STYLE_MODE_ORDER.length
            setWaveLyricStyle(WAVE_LYRIC_STYLE_MODE_ORDER[prevIdx])
            resetStylePickerTimer()
            return
          }
          const { currentTime, currentTrack: active } = state
          if (!active) return
          seekTo(Math.max(0, currentTime - 5))
          break
        }
        case 'ArrowRight': {
          e.preventDefault()
          const state = usePlayerStore.getState()
          if (state.stageMode === 'wave' && isStylePickerOpenRef.current) {
            const idx = WAVE_LYRIC_STYLE_MODE_ORDER.indexOf(state.waveLyricStyleMode)
            const nextIdx = (idx + 1) % WAVE_LYRIC_STYLE_MODE_ORDER.length
            setWaveLyricStyle(WAVE_LYRIC_STYLE_MODE_ORDER[nextIdx])
            resetStylePickerTimer()
            return
          }
          const { currentTime, duration, currentTrack: active } = state
          if (!active) return
          seekTo(Math.min(duration || currentTime + 5, currentTime + 5))
          break
        }
        case 'ArrowUp': {
          e.preventDefault()
          const { volume, muted } = usePlayerStore.getState()
          setVolume(Math.min(1, (muted ? 0 : volume) + 0.05))
          break
        }
        case 'ArrowDown': {
          e.preventDefault()
          const { volume, muted } = usePlayerStore.getState()
          setVolume(Math.max(0, (muted ? 0 : volume) - 0.05))
          break
        }
        case 'KeyV': {
          e.preventDefault()
          handleSwitchStageWithToast()
          break
        }
        case 'KeyT': {
          if (usePlayerStore.getState().stageMode === 'wave') {
            e.preventDefault()
            openOrCycleStylePicker()
          }
          break
        }
        case 'BracketLeft': {
          if (usePlayerStore.getState().lyricsStatus === 'synced') {
            e.preventDefault()
            void adjustLyricsOffset(-0.5).then((val) => {
              showGlobalToast(`歌词提前 0.5s（当前偏移 ${formatOffsetLabel(val)}）`)
            })
          }
          break
        }
        case 'BracketRight': {
          if (usePlayerStore.getState().lyricsStatus === 'synced') {
            e.preventDefault()
            void adjustLyricsOffset(0.5).then((val) => {
              showGlobalToast(`歌词延后 0.5s（当前偏移 ${formatOffsetLabel(val)}）`)
            })
          }
          break
        }
        case 'KeyF': {
          e.preventDefault()
          void toggleFullscreenPureImmersive()
          break
        }
        case 'KeyL': {
          e.preventDefault()
          togglePlaylistDrawer()
          break
        }
        case 'KeyR':
        case 'KeyM': {
          e.preventDefault()
          toggleQuietMode()
          break
        }
        case 'Escape': {
          if (isStylePickerOpenRef.current) {
            e.preventDefault()
            closeStylePicker()
          } else if (usePlayerStore.getState().isManualSearchOpen) {
            e.preventDefault()
            usePlayerStore.getState().setManualSearchOpen(false)
          } else if (usePlayerStore.getState().isPlaylistOpen) {
            e.preventDefault()
            usePlayerStore.getState().setPlaylistOpen(false)
          } else if (isFullScreenRef.current) {
            e.preventDefault()
            void window.aetherAPI.windowControls.toggleFullScreen().then((fs) => {
              isFullScreenRef.current = fs
              setImmersiveManual(false)
            })
          }
          break
        }
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    togglePlay,
    seekTo,
    setVolume,
    togglePlaylistDrawer,
    toggleQuietMode,
    handleSwitchStageWithToast,
    cycleWaveLyricStyle,
    adjustLyricsOffset,
    toggleFullscreenPureImmersive,
    setImmersiveManual,
    showGlobalToast
  ])

  // Double-clicking blank stage area smoothly switches between Mode A (Split) and Mode B (WAVE)
  const handleRootDoubleClick = (e: React.MouseEvent<HTMLDivElement>): void => {
    if (isPlaylistOpen || isManualSearchOpen) return
    if (e.target instanceof Element && e.target.closest('.app-drag')) return
    if (!isBlankStageTarget(e.target)) return
    handleSwitchStageWithToast()
  }

  // Smart Drag-and-Drop routing: .lrc binds lyrics to current track; audio files add to playlist & play
  const handleDragEnter = (e: React.DragEvent<HTMLDivElement>): void => {
    e.preventDefault()
    if (Array.from(e.dataTransfer.types).includes('Files')) {
      dragDepthRef.current += 1
      setIsDraggingLrc(true)
    }
  }

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>): void => {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  }

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>): void => {
    e.preventDefault()
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) {
      setIsDraggingLrc(false)
    }
  }

  const handleDrop = (e: React.DragEvent<HTMLDivElement>): void => {
    e.preventDefault()
    dragDepthRef.current = 0
    setIsDraggingLrc(false)

    const files = Array.from(e.dataTransfer.files)
    const audioFiles = files.filter((f) => /\.(mp3|flac|wav|m4a|ogg)$/i.test(f.name))
    if (audioFiles.length > 0) {
      const resolvedPaths = audioFiles
        .map((f) => {
          const viaPreload = window.aetherAPI.library.getFilePath?.(f)
          if (viaPreload) return viaPreload
          return (f as File & { path?: string }).path || ''
        })
        .filter((p) => Boolean(p))

      if (resolvedPaths.length > 0) {
        void importAndPlayAudioPaths(resolvedPaths).then((firstTrack) => {
          if (firstTrack) {
            showGlobalToast(
              resolvedPaths.length > 1
                ? `已添加 ${resolvedPaths.length} 首曲目，正在播放：${firstTrack.title}`
                : `正在播放：${firstTrack.title}`
            )
          }
        })
      }
      return
    }

    const lrcFile = files.find((f) => f.name.toLowerCase().endsWith('.lrc'))
    if (lrcFile) {
      if (!currentTrack) {
        showGlobalToast('请先选择或播放一首歌曲再绑定 .lrc 歌词')
        return
      }
      void bindDroppedLrcFile(lrcFile).then((ok) => {
        if (ok) {
          showGlobalToast(`已绑定本地歌词：${lrcFile.name}`)
        }
      })
      return
    }

    showGlobalToast('请拖入音频文件 (.mp3/.flac/.wav/.m4a/.ogg) 或 .lrc 歌词')
  }

  const isWaveStage = stageMode === 'wave'

  return (
    <div
      data-stage-mode={stageMode}
      onDoubleClick={handleRootDoubleClick}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`relative flex h-screen w-screen flex-col overflow-hidden bg-[#0B0C10] text-zinc-100 ${
        isImmersive ? 'cursor-none' : ''
      }`}
    >
      {/* Layer 0: Monochrome WebGL Background (Mode A Lake Ripples / Mode B Morandi Concentric Bands) */}
      <FluidBackground
        palette={palette}
        isPlaying={isPlaying}
        quietMode={quietMode}
        ambianceMode={ambianceMode}
        stageMode={stageMode}
        waveColorPreset={waveColorPreset}
        waveLyricStyle={waveLyricStyle}
        detectedBpm={detectedBpm}
        activeLyricIndex={activeLyricIndex}
      />

      {/* Layer 1: Frameless Floating TitleBar */}
      <TitleBar
        isImmersive={isImmersive}
        companionWindows={companionWindows}
        palette={palette}
        onToggleStylePicker={handleToggleStylePickerFromTitleBar}
      />

      {/* Global Subtle Feedback Toast */}
      {globalToast && (
        <div
          data-testid="global-stage-toast"
          className="pointer-events-none fixed bottom-8 left-1/2 z-50 -translate-x-1/2 rounded-full border border-white/[0.12] bg-[#0D0F17]/88 px-4 py-1.5 text-xs font-medium text-white/90 shadow-lg backdrop-blur-xl"
        >
          {globalToast}
        </div>
      )}

      {/* Drag-and-Drop Smart Frosted Overlay */}
      {isDraggingLrc && (
        <div className="pointer-events-none fixed inset-4 z-50 flex items-center justify-center rounded-3xl border border-dashed border-white/30 bg-black/50 backdrop-blur-md">
          <p className="text-sm font-medium tracking-wide text-white/90">
            {currentTrack
              ? `松手添加音频立即播放，或将 .lrc 歌词绑定至「${currentTrack.title}」`
              : '松手添加音频文件至播放列表并立即播放'}
          </p>
        </div>
      )}

      {/* Layer 2: Dual-Stage Seamless Morph Container */}
      <main className="relative z-10 h-full w-full overflow-hidden">
        {/* Stage A: Cinematic Fluid 40% / 60% Split Stage */}
        <div
          data-testid="split-stage-container"
          aria-hidden={isWaveStage}
          className={`absolute inset-0 flex h-full w-full items-center will-change-[transform,opacity] ${
            isWaveStage ? 'pointer-events-none' : 'pointer-events-auto'
          }`}
          style={{
            opacity: isWaveStage ? 0 : 1,
            transform: isWaveStage
              ? 'scale(0.955) translate3d(0, 14px, 0)'
              : 'scale(1) translate3d(0, 0, 0)',
            transition:
              'opacity 520ms cubic-bezier(0.22, 1, 0.36, 1), transform 680ms cubic-bezier(0.22, 1, 0.36, 1)'
          }}
        >
          {/* Left 40%: Enlarged Cover + Frameless Title/Artist + Bare Floating Controls */}
          <div
            data-testid="split-left-column"
            className="h-full w-[40%] shrink-0 will-change-transform"
            style={{
              transform: isCenteredMode
                ? 'translate3d(75%, 0, 0)'
                : 'translate3d(0%, 0, 0)',
              transition: 'transform 840ms cubic-bezier(0.22, 1, 0.36, 1)'
            }}
          >
            <PlayerDeck
              isImmersive={isImmersive}
              isCenteredMode={isCenteredMode}
              ambientGlow={palette.ambientGlow}
              companionWindows={companionWindows}
            />
          </div>

          {/* Right 60%: 34-40px Bold Sweeping Lyrics + 30ms Staggered Wave-Spring Scroll */}
          <div
            data-testid="split-right-column"
            className={`h-full w-[60%] shrink-0 will-change-[transform,opacity] ${
              isCenteredMode || isWaveStage ? 'pointer-events-none' : 'pointer-events-auto'
            }`}
            style={{
              opacity: isCenteredMode ? 0 : 1,
              transform: isCenteredMode
                ? 'translate3d(36px, 0, 0)'
                : 'translate3d(0, 0, 0)',
              transition:
                'opacity 560ms cubic-bezier(0.22, 1, 0.36, 1), transform 840ms cubic-bezier(0.22, 1, 0.36, 1)'
            }}
          >
            <LyricsView isImmersive={isImmersive} palette={palette} />
          </div>
        </div>

        {/* Stage B: QQ-Music-Style Fullscreen WAVE Acoustic Light Stage */}
        <div
          data-testid="wave-stage-container"
          aria-hidden={!isWaveStage}
          className={`absolute inset-0 h-full w-full will-change-[transform,opacity] ${
            isWaveStage ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
          style={{
            opacity: isWaveStage ? 1 : 0,
            transform: isWaveStage
              ? 'scale(1) translate3d(0, 0, 0)'
              : 'scale(1.045) translate3d(0, -12px, 0)',
            transition:
              'opacity 540ms cubic-bezier(0.22, 1, 0.36, 1), transform 700ms cubic-bezier(0.22, 1, 0.36, 1)'
          }}
        >
          <WaveStageView
            isActiveStage={isWaveStage}
            isImmersive={isImmersive}
            palette={palette}
            waveColorPreset={waveColorPreset}
            waveLyricStyle={waveLyricStyle}
            companionWindows={companionWindows}
            isStylePickerOpen={isStylePickerOpen}
            onSelectStyleMode={handleSelectStyleMode}
            onCloseStylePicker={closeStylePicker}
          />
        </div>
      </main>

      {/* Layer 3: Frosted Glass Playlist Drawer */}
      <PlaylistDrawer />

      {/* Layer 4: Frosted Glass Manual Lyrics Search & Correction Modal */}
      <ManualLyricsModal />

      {/* Layer 5: Ctrl+K Spotlight Command Palette */}
      <CommandPalette
        open={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        onShowToast={showGlobalToast}
      />
    </div>
  )
}
