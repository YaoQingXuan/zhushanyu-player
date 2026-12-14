import React, { useMemo, useState } from 'react'
import {
  FolderOpen,
  FolderPlus,
  RefreshCw,
  Search,
  Trash2,
  X
} from 'lucide-react'
import { usePlayerStore } from '../store/usePlayerStore'
import { formatTime } from '../utils/format'
import { SpectrumMiniMeter } from './SpectrumMiniMeter'

export const PlaylistDrawer: React.FC = () => {
  const isPlaylistOpen = usePlayerStore((s) => s.isPlaylistOpen)
  const setPlaylistOpen = usePlayerStore((s) => s.setPlaylistOpen)
  const playlist = usePlayerStore((s) => s.playlist)
  const folders = usePlayerStore((s) => s.folders)
  const currentTrack = usePlayerStore((s) => s.currentTrack)
  const isPlaying = usePlayerStore((s) => s.isPlaying)
  const quietMode = usePlayerStore((s) => s.quietMode)
  const isScanning = usePlayerStore((s) => s.isScanning)

  const selectTrack = usePlayerStore((s) => s.selectTrack)
  const importFolder = usePlayerStore((s) => s.importFolder)
  const rescanAllFolders = usePlayerStore((s) => s.rescanAllFolders)
  const removeFolder = usePlayerStore((s) => s.removeFolder)

  const [keyword, setKeyword] = useState('')
  const [showFolders, setShowFolders] = useState(false)

  const filteredTracks = useMemo(() => {
    const q = keyword.trim().toLowerCase()
    if (!q) return playlist
    return playlist.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.album.toLowerCase().includes(q) ||
        t.fileName.toLowerCase().includes(q)
    )
  }, [playlist, keyword])

  return (
    <div
      className={`fixed inset-0 z-40 transition-all duration-300 ${
        isPlaylistOpen ? 'pointer-events-auto visible' : 'pointer-events-none invisible'
      }`}
    >
      {/* Soft Backdrop */}
      <div
        className={`fixed inset-0 bg-black/45 backdrop-blur-[3px] transition-opacity duration-300 ${
          isPlaylistOpen ? 'opacity-100' : 'opacity-0'
        }`}
        onClick={() => setPlaylistOpen(false)}
      />

      {/* Frosted Drawer Panel */}
      <aside
        className={`relative z-10 flex h-full w-[380px] max-w-[86vw] flex-col border-r border-white/[0.08] bg-[#0D0F16]/88 pt-12 shadow-[24px_0_64px_rgba(0,0,0,0.65)] backdrop-blur-2xl transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          isPlaylistOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-3.5">
          <div>
            <h2 className="text-[13px] font-semibold tracking-tight text-white/90">
              播放列表
            </h2>
            <p className="mt-0.5 text-[11px] tabular-nums text-white/40">
              {playlist.length} 首曲目 · {folders.length} 个目录
            </p>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setShowFolders((v) => !v)}
              className={`flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] transition ${
                showFolders
                  ? 'bg-white/[0.14] text-white'
                  : 'text-white/55 hover:bg-white/[0.07] hover:text-white/90'
              }`}
              title="管理已导入目录"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span>目录</span>
            </button>

            <button
              type="button"
              onClick={() => void rescanAllFolders()}
              disabled={isScanning || folders.length === 0}
              className="flex h-7 w-7 items-center justify-center rounded-full text-white/55 transition hover:bg-white/[0.07] hover:text-white/90 disabled:opacity-35"
              title="重新扫描全部目录"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isScanning ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="button"
              onClick={() => setPlaylistOpen(false)}
              className="flex h-7 w-7 items-center justify-center rounded-full text-white/55 transition hover:bg-white/[0.07] hover:text-white"
              title="关闭抽屉"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Collapsible Directory Manager */}
        {showFolders && (
          <div className="border-b border-white/[0.06] bg-black/20 px-4 py-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[11px] font-medium text-white/45">
                本地监听目录
              </span>
              <button
                type="button"
                onClick={() => void importFolder()}
                disabled={isScanning}
                className="flex items-center gap-1 text-[11px] text-white/75 transition hover:text-white"
              >
                <FolderPlus className="h-3 w-3" />
                <span>新增目录</span>
              </button>
            </div>

            {folders.length === 0 ? (
              <p className="py-1 text-xs text-white/35">尚未添加文件夹</p>
            ) : (
              <ul className="max-h-28 space-y-1.5 overflow-y-auto">
                {folders.map((dir) => (
                  <li
                    key={dir}
                    className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.05] bg-white/[0.03] px-2.5 py-1.5 text-xs text-white/70"
                  >
                    <span className="truncate text-[11px]" title={dir}>
                      {dir}
                    </span>
                    <button
                      type="button"
                      onClick={() => void removeFolder(dir)}
                      className="shrink-0 text-white/35 transition hover:text-rose-400"
                      title="移除此目录"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Search Input */}
        <div className="px-4 py-2.5">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-white/35" />
            <input
              type="text"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="搜索曲目、歌手、专辑..."
              className="h-8 w-full rounded-full border border-white/[0.07] bg-white/[0.04] pl-8 pr-7 text-xs text-white/90 placeholder-white/35 outline-none transition focus:border-white/20 focus:bg-white/[0.07]"
            />
            {keyword && (
              <button
                type="button"
                onClick={() => setKeyword('')}
                className="absolute right-2.5 text-white/40 hover:text-white/80"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Track List */}
        <div className="flex-1 overflow-y-auto px-2.5 pb-4">
          {filteredTracks.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center px-6 text-center">
              <p className="text-xs text-white/40">
                {playlist.length === 0 ? '曲库为空' : '无匹配曲目'}
              </p>
              {playlist.length === 0 && (
                <button
                  type="button"
                  onClick={() => void importFolder()}
                  className="mt-3 flex items-center gap-1.5 rounded-full border border-white/[0.12] bg-white/[0.05] px-3.5 py-1.5 text-xs text-white/80 transition hover:border-white/25 hover:bg-white/[0.1]"
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                  <span>导入本地文件夹</span>
                </button>
              )}
            </div>
          ) : (
            <ul className="space-y-0.5">
              {filteredTracks.map((track, idx) => {
                const active = currentTrack?.id === track.id
                return (
                  <li key={track.id}>
                    <button
                      type="button"
                      onClick={() => void selectTrack(track, true)}
                      className={`group flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition ${
                        active
                          ? 'bg-white/[0.1] text-white'
                          : 'text-white/70 hover:bg-white/[0.045] hover:text-white/95'
                      }`}
                    >
                      <div className="flex w-5 shrink-0 items-center justify-center text-[11px] tabular-nums text-white/35">
                        {active ? (
                          <SpectrumMiniMeter isPlaying={isPlaying && !quietMode} />
                        ) : (
                          <span>{String(idx + 1).padStart(2, '0')}</span>
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`truncate text-[12.5px] font-medium ${
                              active ? 'text-white' : 'text-white/85'
                            }`}
                          >
                            {track.title}
                          </span>
                          <span className="shrink-0 rounded bg-white/[0.06] px-1 py-0.2 text-[9px] font-medium tracking-wider text-white/45">
                            {track.format}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-[11px] text-white/40">
                          {track.artist}
                          {track.album && track.album !== '未知专辑'
                            ? ` · ${track.album}`
                            : ''}
                        </p>
                      </div>

                      <span className="shrink-0 text-[11px] tabular-nums text-white/35">
                        {track.duration > 0 ? formatTime(track.duration) : '--:--'}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </aside>
    </div>
  )
}
