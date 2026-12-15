import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Command, Music, Search, Sparkles, Timer } from 'lucide-react'
import type { TrackItem, WaveLyricStyleMode } from '@shared/types'
import { usePlayerStore } from '../store/usePlayerStore'

interface CommandPaletteProps {
  open: boolean
  onClose: () => void
  onShowToast: (msg: string) => void
}

interface PaletteItem {
  id: string
  kind: 'track' | 'command'
  title: string
  subtitle: string
  keywords: string
  track?: TrackItem
  run: () => void
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  onShowToast
}) => {
  const playlist = usePlayerStore((s) => s.playlist)
  const currentTrack = usePlayerStore((s) => s.currentTrack)
  const ambientSound = usePlayerStore((s) => s.ambientSound)
  const quietMode = usePlayerStore((s) => s.quietMode)

  const selectTrack = usePlayerStore((s) => s.selectTrack)
  const startSleepTimer = usePlayerStore((s) => s.startSleepTimer)
  const startSleepAfterTrack = usePlayerStore((s) => s.startSleepAfterTrack)
  const cancelSleepTimer = usePlayerStore((s) => s.cancelSleepTimer)
  const setStageMode = usePlayerStore((s) => s.setStageMode)
  const setWaveLyricStyle = usePlayerStore((s) => s.setWaveLyricStyle)
  const updateAmbientSound = usePlayerStore((s) => s.updateAmbientSound)
  const toggleQuietMode = usePlayerStore((s) => s.toggleQuietMode)

  const [query, setQuery] = useState('')
  const [selectedIndex, setSelectedIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (open) {
      setQuery('')
      setSelectedIndex(0)
      window.setTimeout(() => {
        inputRef.current?.focus()
      }, 20)
    }
  }, [open])

  const commandItems = useMemo<PaletteItem[]>(() => {
    const applyStyle = (mode: WaveLyricStyleMode, label: string): void => {
      setStageMode('wave')
      setWaveLyricStyle(mode)
      onShowToast(`已切换排版：${label}`)
    }

    return [
      {
        id: 'cmd-sleep-15',
        kind: 'command',
        title: '睡眠定时 · 15 分钟',
        subtitle: '最后 30 秒平滑渐弱至暂停并休眠',
        keywords: '/睡眠 15 sleep 15 定时',
        run: () => {
          startSleepTimer(15)
          onShowToast('已开启 15 分钟渐弱睡眠定时')
        }
      },
      {
        id: 'cmd-sleep-30',
        kind: 'command',
        title: '睡眠定时 · 30 分钟',
        subtitle: '最后 30 秒平滑渐弱至暂停并休眠',
        keywords: '/睡眠 30 sleep 30 定时',
        run: () => {
          startSleepTimer(30)
          onShowToast('已开启 30 分钟渐弱睡眠定时')
        }
      },
      {
        id: 'cmd-sleep-60',
        kind: 'command',
        title: '睡眠定时 · 60 分钟',
        subtitle: '最后 30 秒平滑渐弱至暂停并休眠',
        keywords: '/睡眠 60 sleep 60 定时',
        run: () => {
          startSleepTimer(60)
          onShowToast('已开启 60 分钟渐弱睡眠定时')
        }
      },
      {
        id: 'cmd-sleep-track',
        kind: 'command',
        title: '播完本首停止',
        subtitle: '当前曲目播放完毕后自动停止并休眠',
        keywords: '/播完本首停止 睡眠 定时 after track',
        run: () => {
          startSleepAfterTrack()
          onShowToast('将在播完本首后停止')
        }
      },
      {
        id: 'cmd-sleep-cancel',
        kind: 'command',
        title: '取消定时',
        subtitle: '关闭当前睡眠倒计时并恢复正常音量',
        keywords: '/取消定时 睡眠 cancel sleep',
        run: () => {
          cancelSleepTimer()
          onShowToast('已取消睡眠定时')
        }
      },
      {
        id: 'cmd-ambient-rain',
        kind: 'command',
        title: ambientSound.rainEnabled ? '关闭「竹雨」伴音' : '开启「竹雨」伴音',
        subtitle: '程序化合成温润细雨打竹声（不干扰波纹）',
        keywords: '/竹雨 雨声 rain ambient',
        run: () => {
          const next = !ambientSound.rainEnabled
          updateAmbientSound({ rainEnabled: next })
          onShowToast(next ? '已开启「竹雨」伴音' : '已关闭「竹雨」伴音')
        }
      },
      {
        id: 'cmd-ambient-vinyl',
        kind: 'command',
        title: ambientSound.vinylEnabled ? '关闭「黑胶」底噪' : '开启「黑胶」底噪',
        subtitle: '极克制黑胶温暖底噪与偶发炒豆脉冲',
        keywords: '/黑胶 vinyl ambient',
        run: () => {
          const next = !ambientSound.vinylEnabled
          updateAmbientSound({ vinylEnabled: next })
          onShowToast(next ? '已开启「黑胶」底噪' : '已关闭「黑胶」底噪')
        }
      },
      {
        id: 'cmd-style-auto',
        kind: 'command',
        title: '排版流派 · 自动智能',
        subtitle: '根据曲风语种与 BPM 自动匹配排版',
        keywords: '/自动 auto 排版',
        run: () => applyStyle('auto', '自动智能')
      },
      {
        id: 'cmd-style-vertical',
        kind: 'command',
        title: '排版流派 · 东方竖排',
        subtitle: '从右向左竖排诗行与纤细双语翻译',
        keywords: '/竖排 vertical 东方',
        run: () => applyStyle('vertical-poetic', '东方竖排')
      },
      {
        id: 'cmd-style-swiss',
        kind: 'command',
        title: '排版流派 · 瑞士海报',
        subtitle: '左对齐粗体大字网格与 1px 细线进度',
        keywords: '/海报 swiss 瑞士',
        run: () => applyStyle('swiss-editorial', '瑞士海报')
      },
      {
        id: 'cmd-style-cinema',
        kind: 'command',
        title: '排版流派 · 电影诗行',
        subtitle: '对角错落双语字幕排版',
        keywords: '/诗行 cinema 电影',
        run: () => applyStyle('editorial-cinema', '电影诗行')
      },
      {
        id: 'cmd-style-drift',
        kind: 'command',
        title: '排版流派 · 留白漫游',
        subtitle: '五锚点轮转浮现与隔空残影对话',
        keywords: '/漫游 drift 留白',
        run: () => applyStyle('canvas-drift', '留白漫游')
      },
      {
        id: 'cmd-style-phantom',
        kind: 'command',
        title: '排版流派 · 巨字水印',
        subtitle: '底层慢移巨幅水印与锋利前景主词',
        keywords: '/水印 phantom 巨字',
        run: () => applyStyle('phantom-echo', '巨字水印')
      },
      {
        id: 'cmd-style-focal',
        kind: 'command',
        title: '排版流派 · 焦点重音',
        subtitle: '撞号语块动态聚光',
        keywords: '/焦点 focal 重音',
        run: () => applyStyle('kinetic-focal', '焦点重音')
      },
      {
        id: 'cmd-quiet',
        kind: 'command',
        title: quietMode ? '退出静谧模式' : '开启静谧模式',
        subtitle: '冻结 WebGL 律动与粒子，专注低功耗挂机',
        keywords: '/静谧模式 quiet',
        run: () => toggleQuietMode()
      },
      {
        id: 'cmd-mini',
        kind: 'command',
        title: '切换迷你胶囊',
        subtitle: '隐藏主窗口并打开置顶悬浮胶囊 (Ctrl+M)',
        keywords: '/迷你胶囊 mini capsule',
        run: () => {
          void window.aetherAPI.companion.enterMiniMode()
        }
      },
      {
        id: 'cmd-desktop-lyrics',
        kind: 'command',
        title: '开关桌面歌词',
        subtitle: '显示或隐藏独立鼠标穿透桌面歌词 (Ctrl+Alt+D)',
        keywords: '/桌面歌词 desktop lyrics',
        run: () => {
          void window.aetherAPI.companion.toggleDesktopLyrics()
        }
      }
    ]
  }, [
    ambientSound.rainEnabled,
    ambientSound.vinylEnabled,
    quietMode,
    startSleepTimer,
    startSleepAfterTrack,
    cancelSleepTimer,
    setStageMode,
    setWaveLyricStyle,
    updateAmbientSound,
    toggleQuietMode,
    onShowToast
  ])

  const results = useMemo<PaletteItem[]>(() => {
    const raw = query.trim()
    const isSlashCmd = raw.startsWith('/')
    const q = (isSlashCmd ? raw.slice(1) : raw).trim().toLowerCase()

    if (!q) {
      const topTracks: PaletteItem[] = playlist.slice(0, 6).map((track) => ({
        id: `track-${track.id}`,
        kind: 'track',
        title: track.title,
        subtitle: `${track.artist}${track.album && track.album !== '未知专辑' ? ` · ${track.album}` : ''}`,
        keywords: '',
        track,
        run: () => {
          void selectTrack(track, true)
        }
      }))
      return isSlashCmd ? commandItems.slice(0, 10) : [...commandItems.slice(0, 5), ...topTracks]
    }

    const matchedCommands = commandItems.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.subtitle.toLowerCase().includes(q) ||
        c.keywords.toLowerCase().includes(q)
    )

    if (isSlashCmd) {
      return matchedCommands.slice(0, 12)
    }

    const matchedTracks: PaletteItem[] = []
    for (const track of playlist) {
      if (
        track.title.toLowerCase().includes(q) ||
        track.artist.toLowerCase().includes(q) ||
        track.album.toLowerCase().includes(q)
      ) {
        matchedTracks.push({
          id: `track-${track.id}`,
          kind: 'track',
          title: track.title,
          subtitle: `${track.artist}${track.album && track.album !== '未知专辑' ? ` · ${track.album}` : ''}`,
          keywords: '',
          track,
          run: () => {
            void selectTrack(track, true)
          }
        })
        if (matchedTracks.length >= 24) break
      }
    }

    return [...matchedTracks, ...matchedCommands].slice(0, 28)
  }, [query, playlist, commandItems, selectTrack])

  useEffect(() => {
    setSelectedIndex(0)
  }, [query])

  useEffect(() => {
    const container = listRef.current
    if (!container) return
    const activeEl = container.children[selectedIndex] as HTMLElement | undefined
    activeEl?.scrollIntoView({ block: 'nearest' })
  }, [selectedIndex])

  if (!open) return null

  const executeItem = (item: PaletteItem | undefined): void => {
    if (!item) return
    item.run()
    onClose()
  }

  return (
    <div
      data-testid="command-palette-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 pt-[16vh] backdrop-blur-sm"
    >
      <div
        data-testid="command-palette-modal"
        className="w-full max-w-[540px] overflow-hidden rounded-2xl border border-white/[0.15] bg-[#0D1018]/90 shadow-[0_28px_80px_rgba(0,0,0,0.75)] backdrop-blur-2xl"
      >
        <div className="flex items-center gap-3 border-b border-white/[0.08] px-4 py-3.5">
          <Search className="h-4 w-4 shrink-0 text-white/50" />
          <input
            ref={inputRef}
            data-testid="command-palette-input"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setSelectedIndex((prev) =>
                  results.length === 0 ? 0 : (prev + 1) % results.length
                )
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setSelectedIndex((prev) =>
                  results.length === 0 ? 0 : (prev - 1 + results.length) % results.length
                )
              } else if (e.key === 'Enter') {
                e.preventDefault()
                executeItem(results[selectedIndex])
              } else if (e.key === 'Escape') {
                e.preventDefault()
                onClose()
              }
            }}
            placeholder="搜索歌曲、歌手、专辑，或输入 / 唤醒指令（如：睡眠 30、竹雨、竖排）…"
            className="w-full bg-transparent text-[13.5px] text-white placeholder:text-white/35 focus:outline-none"
          />
          <kbd className="shrink-0 rounded bg-white/[0.08] px-1.5 py-0.5 text-[10px] font-medium text-white/45">
            ESC
          </kbd>
        </div>

        <div ref={listRef} className="max-h-[340px] overflow-y-auto p-1.5">
          {results.length === 0 ? (
            <div className="py-10 text-center text-xs text-white/40">
              未找到匹配的曲目或指令
            </div>
          ) : (
            results.map((item, idx) => {
              const isSelected = idx === selectedIndex
              const isCurrentTrack =
                item.kind === 'track' && item.track?.id === currentTrack?.id
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`palette-item-${item.id}`}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => executeItem(item)}
                  className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left transition ${
                    isSelected
                      ? 'bg-white/[0.11] text-white'
                      : 'text-white/75 hover:bg-white/[0.06]'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    {item.kind === 'track' ? (
                      <Music
                        className={`h-3.5 w-3.5 shrink-0 ${
                          isCurrentTrack ? 'text-sky-300' : 'text-white/45'
                        }`}
                      />
                    ) : item.id.startsWith('cmd-sleep') ? (
                      <Timer className="h-3.5 w-3.5 shrink-0 text-sky-300/80" />
                    ) : item.id.startsWith('cmd-ambient') ? (
                      <Sparkles className="h-3.5 w-3.5 shrink-0 text-emerald-300/80" />
                    ) : (
                      <Command className="h-3.5 w-3.5 shrink-0 text-white/55" />
                    )}
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-medium">{item.title}</p>
                      <p className="truncate text-[11px] text-white/45">{item.subtitle}</p>
                    </div>
                  </div>
                  <span className="shrink-0 text-[10px] text-white/30">
                    {item.kind === 'track' ? '播放' : '执行'}
                  </span>
                </button>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}
