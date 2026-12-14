import React, { useEffect, useState } from 'react'
import {
  AudioWaveform,
  Captions,
  Columns2,
  Copy,
  FolderPlus,
  Image as ImageIcon,
  ListMusic,
  Loader2,
  LockOpen,
  Minus,
  PictureInPicture2,
  Square,
  Type as TypeIcon,
  X
} from 'lucide-react'
import type { CompanionWindowsState, WaveLyricStyleMode } from '@shared/types'
import { usePlayerStore } from '../store/usePlayerStore'
import { WAVE_COLOR_PRESETS, type FluidPalette } from '../utils/paletteExtractor'

interface TitleBarProps {
  isImmersive: boolean
  companionWindows: CompanionWindowsState
  palette: FluidPalette
  onToggleStylePicker?: () => void
}

const WAVE_STYLE_LABELS: Record<WaveLyricStyleMode, string> = {
  auto: '自动智能',
  'kinetic-ripple': '涟漪逐字',
  'editorial-cinema': '电影诗行',
  'depth-horizon': '时空纵深',
  'vertical-poetic': '东方竖排',
  'swiss-editorial': '瑞士海报',
  'phantom-echo': '巨字水印',
  'canvas-drift': '留白漫游',
  'kinetic-focal': '焦点重音'
}

export const TitleBar: React.FC<TitleBarProps> = ({
  isImmersive,
  companionWindows,
  palette,
  onToggleStylePicker
}) => {
  const [isMaximized, setIsMaximized] = useState(false)

  const importFolder = usePlayerStore((s) => s.importFolder)
  const togglePlaylistDrawer = usePlayerStore((s) => s.togglePlaylistDrawer)
  const toggleStageMode = usePlayerStore((s) => s.toggleStageMode)
  const setWaveColorPreset = usePlayerStore((s) => s.setWaveColorPreset)
  const cycleWaveLyricStyle = usePlayerStore((s) => s.cycleWaveLyricStyle)
  const stageMode = usePlayerStore((s) => s.stageMode)
  const waveColorPreset = usePlayerStore((s) => s.waveColorPreset)
  const waveLyricStyleMode = usePlayerStore((s) => s.waveLyricStyleMode)
  const isPlaylistOpen = usePlayerStore((s) => s.isPlaylistOpen)
  const playlistCount = usePlayerStore((s) => s.playlist.length)
  const isScanning = usePlayerStore((s) => s.isScanning)
  const scanProgress = usePlayerStore((s) => s.scanProgress)

  useEffect(() => {
    void window.aetherAPI.windowControls.isMaximized().then(setIsMaximized)
    const unsubscribe = window.aetherAPI.windowControls.onMaximizedChange((maximized) => {
      setIsMaximized(maximized)
    })
    return unsubscribe
  }, [])

  const isWave = stageMode === 'wave'
  const chromeVisibilityClass = isImmersive
    ? 'opacity-0 -translate-y-1 pointer-events-none duration-700 ease-out'
    : `${isWave ? 'opacity-85' : 'opacity-100'} translate-y-0 pointer-events-auto duration-200 ease-out`

  const pillSurfaceClass = isWave
    ? 'border-white/20 bg-black/18 text-white/90 hover:border-white/35 hover:bg-black/28 hover:text-white'
    : 'border-white/[0.07] bg-white/[0.03] text-white/70 hover:border-white/[0.16] hover:bg-white/[0.08] hover:text-white'

  return (
    <header className="app-drag fixed inset-x-0 top-0 z-30 flex h-13 w-full items-center justify-between px-5 py-3">
      {/* Top-Left Minimalist Controls */}
      <div
        className={`app-no-drag flex items-center gap-2 transition-all ${chromeVisibilityClass}`}
      >
        <span
          data-testid="brand-mark"
          className={`mr-2 select-none text-[13px] font-light tracking-[0.32em] ${
            isWave ? 'text-white/85' : 'text-white/55'
          }`}
        >
          竹山雨
        </span>

        <button
          type="button"
          onClick={() => void importFolder()}
          disabled={isScanning}
          className={`group flex h-7 items-center gap-1.5 rounded-full border px-3 text-[11px] font-medium backdrop-blur-xl transition disabled:cursor-wait disabled:opacity-60 ${pillSurfaceClass}`}
          title="选择本地音乐文件夹递归导入"
        >
          {isScanning ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-white/85" />
          ) : (
            <FolderPlus className="h-3.5 w-3.5 text-white/75 transition group-hover:text-white" />
          )}
          <span className="tabular-nums">
            {isScanning
              ? scanProgress
                ? `扫描 ${scanProgress.scanned}/${scanProgress.total}`
                : '扫描中...'
              : '导入文件夹'}
          </span>
        </button>

        <button
          type="button"
          onClick={togglePlaylistDrawer}
          className={`group flex h-7 items-center gap-1.5 rounded-full border px-3 text-[11px] font-medium backdrop-blur-xl transition ${
            isPlaylistOpen
              ? 'border-white/30 bg-black/30 text-white'
              : pillSurfaceClass
          }`}
          title="展开/收起播放列表 (快捷键 L)"
        >
          <ListMusic className="h-3.5 w-3.5 text-white/75 transition group-hover:text-white" />
          <span>播放列表</span>
          <span className="rounded-full bg-white/[0.12] px-1.5 py-0.2 text-[10px] tabular-nums text-white/80">
            {playlistCount}
          </span>
        </button>

        <button
          type="button"
          data-testid="stage-mode-toggle"
          onClick={toggleStageMode}
          className={`group flex h-7 items-center gap-1.5 rounded-full border px-3 text-[11px] font-medium backdrop-blur-xl transition ${
            stageMode === 'wave'
              ? 'border-white/28 bg-black/22 text-white hover:bg-black/32'
              : pillSurfaceClass
          }`}
          title="切换舞台形态：全屏涟漪舞台 / 电影级双栏（快捷键 V 或双击画面空白处）"
        >
          {stageMode === 'wave' ? (
            <AudioWaveform className="h-3.5 w-3.5 text-white/95" />
          ) : (
            <Columns2 className="h-3.5 w-3.5 text-white/75 transition group-hover:text-white" />
          )}
          <span>{stageMode === 'wave' ? '涟漪舞台' : '双栏舞台'}</span>
        </button>

        {/* Morandi Pure-Color Palette Swatches (shown on hover in Mode B) */}
        {isWave && (
          <div
            data-testid="wave-color-presets"
            className="ml-0.5 flex h-7 items-center gap-1.5 rounded-full border border-white/20 bg-black/18 px-2.5 backdrop-blur-xl"
            title="切换纯色同心涟漪色调"
          >
            {WAVE_COLOR_PRESETS.map((preset) => {
              const isSelected = waveColorPreset === preset.id
              const swatchBg =
                preset.id === 'cover-morandi'
                  ? `rgb(${palette.morandiCoverBase[0]}, ${palette.morandiCoverBase[1]}, ${palette.morandiCoverBase[2]})`
                  : preset.hex

              return (
                <button
                  key={preset.id}
                  type="button"
                  data-testid={`wave-preset-${preset.id}`}
                  onClick={() => setWaveColorPreset(preset.id)}
                  style={{ backgroundColor: swatchBg }}
                  className={`relative flex h-4 w-4 items-center justify-center rounded-full transition-transform duration-200 ${
                    isSelected
                      ? 'scale-110 ring-[1.5px] ring-white ring-offset-1 ring-offset-black/25'
                      : 'opacity-80 hover:scale-110 hover:opacity-100'
                  }`}
                  title={
                    preset.id === 'cover-morandi'
                      ? '跟随封面单色（低饱和莫兰迪）'
                      : `${preset.label} (${preset.hex})`
                  }
                  aria-label={preset.label}
                >
                  {preset.id === 'cover-morandi' && (
                    <ImageIcon className="h-2.5 w-2.5 text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)]" />
                  )}
                </button>
              )
            })}
          </div>
        )}

        {/* Kinetic Lyric Typography Style Toggle (Mode B) */}
        {isWave && (
          <button
            type="button"
            data-testid="wave-lyric-style-toggle"
            onClick={() => {
              if (onToggleStylePicker) {
                onToggleStylePicker()
              } else {
                cycleWaveLyricStyle()
              }
            }}
            className={`group flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium backdrop-blur-xl transition ${pillSurfaceClass}`}
            title="切换歌词排版流派 (快捷键 T)"
          >
            <TypeIcon className="h-3.5 w-3.5 text-white/80 group-hover:text-white" />
            <span>{WAVE_STYLE_LABELS[waveLyricStyleMode]}</span>
          </button>
        )}

        {/* Desktop Lyrics Toggle + Direct Unlock Anti-Lockout Entry */}
        <button
          type="button"
          data-testid="titlebar-desktop-lyrics-btn"
          onClick={() => void window.aetherAPI.companion.toggleDesktopLyrics()}
          className={`group flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium backdrop-blur-xl transition ${
            companionWindows.desktopLyricsOpen
              ? 'border-white/30 bg-black/28 text-white'
              : pillSurfaceClass
          }`}
          title="开启 / 关闭桌面悬浮歌词 (全局快捷键 Ctrl+Alt+D)"
        >
          <Captions className="h-3.5 w-3.5 text-white/80 group-hover:text-white" />
          <span>桌面词</span>
        </button>

        {companionWindows.desktopLyricsOpen && companionWindows.desktopLyricsLocked && (
          <button
            type="button"
            data-testid="titlebar-unlock-desktop-lyrics"
            onClick={() => void window.aetherAPI.companion.setDesktopLyricsLocked(false)}
            className="flex h-7 items-center gap-1 rounded-full border border-amber-300/25 bg-amber-300/10 px-2.5 text-[11px] font-medium text-amber-100 backdrop-blur-xl transition hover:border-amber-200/40 hover:bg-amber-300/18"
            title="桌面歌词当前处于穿透锁定态，点击一键解锁 (Ctrl+Alt+L)"
          >
            <LockOpen className="h-3 w-3" />
            <span>解锁词</span>
          </button>
        )}
      </div>

      {/* Drag Spacer */}
      <div className="h-full flex-1" />

      {/* Top-Right Frameless Window Controls + Mini Capsule Switch */}
      <div
        className={`app-no-drag flex items-center gap-1 transition-all ${chromeVisibilityClass} ${
          isWave ? 'rounded-full border border-white/15 bg-black/18 px-1.5 py-0.5 backdrop-blur-xl' : ''
        }`}
      >
        <button
          type="button"
          data-testid="titlebar-enter-mini-btn"
          onClick={() => void window.aetherAPI.companion.enterMiniMode()}
          className={`mr-0.5 flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition hover:bg-white/[0.12] hover:text-white ${
            isWave ? 'text-white/85' : 'text-white/55'
          }`}
          title="切换迷你悬浮胶囊模式 (Ctrl+M · 自动休眠主界面 WebGL)"
          aria-label="切换迷你胶囊模式"
        >
          <PictureInPicture2 className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">迷你</span>
        </button>

        <button
          type="button"
          onClick={() => void window.aetherAPI.windowControls.minimize()}
          className={`flex h-7 w-8 items-center justify-center rounded-full transition hover:bg-white/[0.12] hover:text-white ${
            isWave ? 'text-white/85' : 'text-white/50'
          }`}
          title="最小化"
          aria-label="最小化"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => void window.aetherAPI.windowControls.toggleMaximize()}
          className={`flex h-7 w-8 items-center justify-center rounded-full transition hover:bg-white/[0.12] hover:text-white ${
            isWave ? 'text-white/85' : 'text-white/50'
          }`}
          title={isMaximized ? '向下还原' : '最大化'}
          aria-label={isMaximized ? '向下还原' : '最大化'}
        >
          {isMaximized ? (
            <Copy className="h-3 w-3 rotate-180" />
          ) : (
            <Square className="h-3 w-3" />
          )}
        </button>

        <button
          type="button"
          onClick={() => void window.aetherAPI.windowControls.close()}
          className={`flex h-7 w-8 items-center justify-center rounded-full transition hover:bg-rose-500/85 hover:text-white ${
            isWave ? 'text-white/85' : 'text-white/50'
          }`}
          title="关闭至系统托盘"
          aria-label="关闭"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </header>
  )
}
