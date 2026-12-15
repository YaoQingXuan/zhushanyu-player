import React, { useEffect, useRef, useState } from 'react'
import { CloudRain, Disc3, Timer } from 'lucide-react'
import { usePlayerStore } from '../store/usePlayerStore'

interface AmbientButtonProps {
  /** Compact variant for WaveStageView bottom-left buoy vs PlayerDeck */
  compact?: boolean
  onShowToast?: (msg: string) => void
}

function formatCountdown(sec: number): string {
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export const AmbientTriggerButton: React.FC<AmbientButtonProps> = ({
  compact = false,
  onShowToast
}) => {
  const ambientSound = usePlayerStore((s) => s.ambientSound)
  const sleepTimerMode = usePlayerStore((s) => s.sleepTimerMode)
  const sleepRemainingSec = usePlayerStore((s) => s.sleepRemainingSec)
  const updateAmbientSound = usePlayerStore((s) => s.updateAmbientSound)
  const cancelSleepTimer = usePlayerStore((s) => s.cancelSleepTimer)

  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement | null>(null)

  const isAnyAmbientOn = ambientSound.rainEnabled || ambientSound.vinylEnabled
  const isSleepActive = sleepTimerMode !== 'off'

  useEffect(() => {
    if (!open) return
    const handleOutside = (e: MouseEvent): void => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const handleEsc = (e: KeyboardEvent): void => {
      if (e.code === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', handleOutside)
    window.addEventListener('keydown', handleEsc)
    return () => {
      window.removeEventListener('mousedown', handleOutside)
      window.removeEventListener('keydown', handleEsc)
    }
  }, [open])

  return (
    <div ref={wrapRef} className="relative flex items-center gap-1.5" data-interactive-zone="true">
      {isSleepActive && (
        <button
          type="button"
          data-testid="sleep-timer-badge"
          onClick={() => {
            cancelSleepTimer()
            onShowToast?.('已取消睡眠定时')
          }}
          title="点击取消睡眠定时"
          className="flex h-6 items-center gap-1 rounded-full border border-white/15 bg-black/30 px-2 text-[10px] font-medium tabular-nums text-white/75 backdrop-blur-md transition hover:border-white/30 hover:text-white"
        >
          <Timer className="h-2.5 w-2.5 text-sky-300/80" />
          <span>
            {sleepTimerMode === 'after-track'
              ? '本曲后'
              : formatCountdown(sleepRemainingSec ?? 0)}
          </span>
        </button>
      )}

      <button
        type="button"
        data-testid="ambient-sound-toggle"
        onClick={() => setOpen((v) => !v)}
        title="氛围伴音（竹雨 / 黑胶底噪）"
        className={`flex items-center justify-center rounded-full transition ${
          compact ? 'h-7 w-7' : 'h-7 w-7 hover:bg-white/[0.06]'
        } ${
          isAnyAmbientOn
            ? 'text-sky-200 drop-shadow-[0_0_8px_rgba(165,216,255,0.5)]'
            : 'text-white/55 hover:text-white/90'
        }`}
      >
        <CloudRain className="h-3.5 w-3.5" />
      </button>

      {open && (
        <div
          data-testid="ambient-popover"
          className="absolute bottom-9 right-0 z-50 w-60 rounded-2xl border border-white/[0.14] bg-[#0D1018]/92 p-3.5 shadow-[0_18px_48px_rgba(0,0,0,0.65)] backdrop-blur-2xl"
        >
          <div className="mb-2.5 flex items-center justify-between">
            <span className="text-[11px] font-medium tracking-wider text-white/75">氛围伴音</span>
            <span className="text-[10px] text-white/35">0 KB 合成</span>
          </div>

          {/* Bamboo Rain */}
          <div className="mb-3 space-y-1.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs text-white/85">
                <CloudRain className="h-3.5 w-3.5 text-sky-300/80" />
                <span>竹雨</span>
              </div>
              <button
                type="button"
                data-testid="ambient-rain-switch"
                onClick={() => updateAmbientSound({ rainEnabled: !ambientSound.rainEnabled })}
                className={`h-4 w-7 rounded-full p-0.5 transition ${
                  ambientSound.rainEnabled ? 'bg-sky-400/75' : 'bg-white/15'
                }`}
              >
                <span
                  className={`block h-3 w-3 rounded-full bg-white transition-transform ${
                    ambientSound.rainEnabled ? 'translate-x-3' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
            <input
              type="range"
              aria-label="竹雨音量"
              min={0}
              max={1}
              step={0.02}
              value={ambientSound.rainVolume}
              onChange={(e) => updateAmbientSound({ rainVolume: Number(e.target.value) })}
              className="h-1 w-full cursor-pointer appearance-none rounded-full bg-white/15 accent-white"
            />
          </div>

          {/* Vinyl Crackle */}
          <div className="mb-3 space-y-1.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs text-white/85">
                <Disc3 className="h-3.5 w-3.5 text-amber-200/75" />
                <span>黑胶</span>
              </div>
              <button
                type="button"
                data-testid="ambient-vinyl-switch"
                onClick={() => updateAmbientSound({ vinylEnabled: !ambientSound.vinylEnabled })}
                className={`h-4 w-7 rounded-full p-0.5 transition ${
                  ambientSound.vinylEnabled ? 'bg-amber-300/75' : 'bg-white/15'
                }`}
              >
                <span
                  className={`block h-3 w-3 rounded-full bg-white transition-transform ${
                    ambientSound.vinylEnabled ? 'translate-x-3' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
            <input
              type="range"
              aria-label="黑胶音量"
              min={0}
              max={1}
              step={0.02}
              value={ambientSound.vinylVolume}
              onChange={(e) => updateAmbientSound({ vinylVolume: Number(e.target.value) })}
              className="h-1 w-full cursor-pointer appearance-none rounded-full bg-white/15 accent-white"
            />
          </div>

          {/* Sync with Music Pause */}
          <button
            type="button"
            onClick={() => updateAmbientSound({ syncWithMusic: !ambientSound.syncWithMusic })}
            className="flex w-full items-center justify-between rounded-lg bg-white/[0.04] px-2.5 py-1.5 text-[11px] text-white/70 transition hover:bg-white/[0.08] hover:text-white"
          >
            <span>随音乐暂停而同步静默</span>
            <span className={ambientSound.syncWithMusic ? 'text-sky-300' : 'text-white/35'}>
              {ambientSound.syncWithMusic ? '开' : '关'}
            </span>
          </button>
        </div>
      )}
    </div>
  )
}
