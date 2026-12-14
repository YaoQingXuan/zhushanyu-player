import React, { useCallback, useEffect, useState } from 'react'
import { Check, FileText, FolderOpen, Loader2, Music2, Search, X } from 'lucide-react'
import type { LyricsSearchCandidate } from '@shared/types'
import { usePlayerStore } from '../store/usePlayerStore'
import { formatTime } from '../utils/format'

export const ManualLyricsModal: React.FC = () => {
  const isOpen = usePlayerStore((s) => s.isManualSearchOpen)
  const setOpen = usePlayerStore((s) => s.setManualSearchOpen)
  const currentTrack = usePlayerStore((s) => s.currentTrack)
  const duration = usePlayerStore((s) => s.duration)
  const cleanedDefaults = usePlayerStore((s) => s.cleanedSearchDefaults)

  const applyManualCandidateLyrics = usePlayerStore((s) => s.applyManualCandidateLyrics)
  const importLocalLrcForCurrentTrack = usePlayerStore((s) => s.importLocalLrcForCurrentTrack)
  const setTrackManualInstrumental = usePlayerStore((s) => s.setTrackManualInstrumental)

  const [titleInput, setTitleInput] = useState('')
  const [artistInput, setArtistInput] = useState('')
  const [isSearching, setIsSearching] = useState(false)
  const [candidates, setCandidates] = useState<LyricsSearchCandidate[]>([])
  const [hasSearched, setHasSearched] = useState(false)

  const executeSearch = useCallback(
    async (t: string, a: string): Promise<void> => {
      if (!t.trim() && !a.trim()) return
      setIsSearching(true)
      setHasSearched(true)
      try {
        const list = await window.aetherAPI.library.searchLyricsCandidates({
          title: t.trim(),
          artist: a.trim(),
          duration: duration || currentTrack?.duration || 0
        })
        setCandidates(list)
      } catch {
        setCandidates([])
      } finally {
        setIsSearching(false)
      }
    },
    [duration, currentTrack?.duration]
  )

  // Pre-fill cleaned keywords and auto-search when opened
  useEffect(() => {
    if (!isOpen || !currentTrack) return
    const initTitle = cleanedDefaults.title || currentTrack.title
    const initArtist =
      cleanedDefaults.artist ||
      (currentTrack.artist !== '未知歌手' ? currentTrack.artist : '')

    setTitleInput(initTitle)
    setArtistInput(initArtist)
    setCandidates([])
    setHasSearched(false)
    void executeSearch(initTitle, initArtist)
  }, [isOpen, currentTrack, cleanedDefaults.title, cleanedDefaults.artist, executeSearch])

  useEffect(() => {
    if (!isOpen) return
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.code === 'Escape') {
        e.stopPropagation()
        setOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, setOpen])

  if (!isOpen || !currentTrack) return null

  const targetDur = duration || currentTrack.duration || 0

  const handleFormSubmit = (e: React.FormEvent): void => {
    e.preventDefault()
    void executeSearch(titleInput, artistInput)
  }

  return (
    <div
      data-interactive-zone="true"
      data-testid="manual-lyrics-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-6"
    >
      {/* Frosted Backdrop */}
      <div
        className="fixed inset-0 bg-black/55 backdrop-blur-sm transition-opacity"
        onClick={() => setOpen(false)}
      />

      {/* Modal Panel */}
      <div className="relative z-10 flex max-h-[82vh] w-full max-w-[540px] flex-col overflow-hidden rounded-2xl border border-white/[0.11] bg-[#0D0F17]/92 shadow-[0_28px_72px_rgba(0,0,0,0.82)] backdrop-blur-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.07] px-5 py-3.5">
          <div>
            <h2 className="text-[13.5px] font-semibold text-white/95">手动搜索与匹配歌词</h2>
            <p className="mt-0.5 truncate text-[11px] text-white/45">
              当前曲目：{currentTrack.title} · {currentTrack.artist}
              {targetDur > 0 ? ` (${formatTime(targetDur)})` : ''}
            </p>
          </div>

          <button
            type="button"
            onClick={() => setOpen(false)}
            className="flex h-7 w-7 items-center justify-center rounded-full text-white/50 transition hover:bg-white/[0.08] hover:text-white"
            aria-label="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Search Form */}
        <form
          onSubmit={handleFormSubmit}
          className="flex items-center gap-2 border-b border-white/[0.06] px-5 py-3"
        >
          <input
            type="text"
            value={titleInput}
            onChange={(e) => setTitleInput(e.target.value)}
            placeholder="歌名关键词"
            data-testid="manual-search-title"
            className="h-8 flex-1 rounded-lg border border-white/[0.09] bg-white/[0.04] px-3 text-xs text-white/95 placeholder-white/30 outline-none transition focus:border-white/25 focus:bg-white/[0.07]"
          />
          <input
            type="text"
            value={artistInput}
            onChange={(e) => setArtistInput(e.target.value)}
            placeholder="歌手（选填）"
            data-testid="manual-search-artist"
            className="h-8 w-36 rounded-lg border border-white/[0.09] bg-white/[0.04] px-3 text-xs text-white/95 placeholder-white/30 outline-none transition focus:border-white/25 focus:bg-white/[0.07]"
          />
          <button
            type="submit"
            disabled={isSearching}
            className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-white/90 px-3.5 text-xs font-medium text-[#0B0C10] transition hover:bg-white disabled:opacity-50"
          >
            {isSearching ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Search className="h-3.5 w-3.5" />
            )}
            <span>搜索</span>
          </button>
        </form>

        {/* Candidate Results List */}
        <div className="min-h-[220px] flex-1 overflow-y-auto px-3 py-2.5">
          {isSearching ? (
            <div className="flex h-48 flex-col items-center justify-center gap-2 text-white/45">
              <Loader2 className="h-5 w-5 animate-spin text-white/70" />
              <span className="text-xs">正在检索 LRCLIB 与华语歌词源...</span>
            </div>
          ) : candidates.length === 0 ? (
            <div className="flex h-48 flex-col items-center justify-center px-6 text-center">
              <FileText className="h-7 w-7 text-white/20" />
              <p className="mt-2 text-xs text-white/45">
                {hasSearched
                  ? '未找到匹配的候选歌词，可尝试精简歌名或直接导入本地 .lrc'
                  : '输入歌名与歌手检索候选歌词'}
              </p>
            </div>
          ) : (
            <ul className="space-y-1">
              {candidates.map((cand) => {
                const durMatch =
                  targetDur > 0 && cand.duration > 0 && Math.abs(cand.duration - targetDur) <= 5
                return (
                  <li key={cand.id}>
                    <button
                      type="button"
                      data-testid="manual-candidate-item"
                      onClick={() => void applyManualCandidateLyrics(cand.rawLyrics)}
                      className="group flex w-full items-start justify-between gap-3 rounded-xl border border-transparent px-3 py-2.5 text-left transition hover:border-white/[0.08] hover:bg-white/[0.06]"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-[13px] font-medium text-white/95">
                            {cand.title}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.2 text-[10px] font-medium ${
                              cand.hasSyncedLyrics
                                ? 'bg-emerald-400/15 text-emerald-200'
                                : 'bg-white/[0.08] text-white/55'
                            }`}
                          >
                            {cand.hasSyncedLyrics
                              ? cand.hasTranslation
                                ? '双语同步'
                                : '同步歌词'
                              : '纯文本'}
                          </span>
                          <span className="rounded bg-white/[0.05] px-1.5 py-0.2 text-[9.5px] uppercase tracking-wider text-white/40">
                            {cand.provider === 'netease' ? '网易云' : 'LRCLIB'}
                          </span>
                        </div>

                        <p className="mt-0.5 truncate text-[11px] text-white/50">
                          {cand.artist}
                          {cand.album ? ` · ${cand.album}` : ''}
                        </p>

                        {cand.previewSnippet && (
                          <p className="mt-1 truncate text-[11px] text-white/35">
                            {cand.previewSnippet}
                          </p>
                        )}
                      </div>

                      <div className="flex shrink-0 flex-col items-end gap-1.5">
                        <span
                          className={`text-[11px] tabular-nums ${
                            durMatch ? 'font-medium text-emerald-300/90' : 'text-white/40'
                          }`}
                          title={durMatch ? '时长误差 ≤ 5 秒' : undefined}
                        >
                          {cand.duration > 0 ? formatTime(cand.duration) : '--:--'}
                        </span>

                        <span className="inline-flex items-center gap-1 rounded-full bg-white/[0.08] px-2 py-0.5 text-[10px] text-white/70 opacity-0 transition group-hover:opacity-100">
                          <Check className="h-3 w-3" />
                          应用
                        </span>
                      </div>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        {/* Footer Quick Actions */}
        <div className="flex items-center justify-between border-t border-white/[0.07] bg-black/20 px-5 py-2.5 text-[11px]">
          <button
            type="button"
            onClick={() => {
              void importLocalLrcForCurrentTrack().then((ok) => {
                if (ok) setOpen(false)
              })
            }}
            className="flex items-center gap-1.5 text-white/60 transition hover:text-white"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span>导入本地 .lrc 文件（亦支持拖拽 .lrc 入窗）</span>
          </button>

          <button
            type="button"
            onClick={() => {
              void setTrackManualInstrumental(true)
              setOpen(false)
            }}
            className="flex items-center gap-1.5 text-white/45 transition hover:text-white/85"
          >
            <Music2 className="h-3.5 w-3.5" />
            <span>标记为纯音乐</span>
          </button>
        </div>
      </div>
    </div>
  )
}
