import type React from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { CompanionPlaybackSnapshot, CompanionWindowsState } from '@shared/types'

const INITIAL_SNAPSHOT: CompanionPlaybackSnapshot = {
  trackId: null,
  title: null,
  artist: null,
  coverThumbDataUrl: null,
  accentColor: [48, 86, 175],
  isPlaying: false,
  duration: 0,
  syncedCurrentTime: 0,
  syncedAtEpochMs: Date.now(),
  lyricsStatus: 'idle',
  currentLyricText: null,
  currentLyricTranslation: null,
  currentLyricStartSec: null,
  nextLyricText: null,
  nextLyricStartSec: null
}

const INITIAL_WINDOWS_STATE: CompanionWindowsState = {
  miniModeActive: false,
  desktopLyricsOpen: false,
  desktopLyricsLocked: false,
  desktopLyricsFontSize: 30,
  desktopLyricsBilingual: true
}

/**
 * Pure lightweight IPC subscriber for companion windows (#/mini & #/desktop-lyrics).
 * Strictly isolated from AudioEngine, Zustand PlayerStore, and WebGL FluidBackground.
 */
export function useCompanionData(): {
  snapshot: CompanionPlaybackSnapshot
  windowsState: CompanionWindowsState
} {
  const [snapshot, setSnapshot] = useState<CompanionPlaybackSnapshot>(INITIAL_SNAPSHOT)
  const [windowsState, setWindowsState] = useState<CompanionWindowsState>(INITIAL_WINDOWS_STATE)

  useEffect(() => {
    void window.aetherAPI.companion.getPlaybackSnapshot().then(setSnapshot)
    void window.aetherAPI.companion.getWindowsState().then(setWindowsState)

    const unsubSnap = window.aetherAPI.companion.onPlaybackSnapshot((next) => {
      setSnapshot(next)
    })
    const unsubWin = window.aetherAPI.companion.onWindowsStateChange((next) => {
      setWindowsState(next)
    })

    return () => {
      unsubSnap()
      unsubWin()
    }
  }, [])

  return { snapshot, windowsState }
}

/**
 * Multi-DPI-safe custom pointer drag hook for transparent frameless companion windows.
 * Avoids Chromium Windows -webkit-app-region: drag HTCAPTION hover dead-zones while
 * allowing smooth dragging from any non-button surface.
 */
export function useCompanionWindowDrag(disabled = false): {
  onPointerDown: (e: React.PointerEvent<HTMLElement>) => void
  onPointerMove: (e: React.PointerEvent<HTMLElement>) => void
  onPointerUp: (e: React.PointerEvent<HTMLElement>) => void
  onPointerCancel: (e: React.PointerEvent<HTMLElement>) => void
} {
  const draggingPointerIdRef = useRef<number | null>(null)

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (disabled || e.button !== 0) return
      const target = e.target as Element | null
      if (target?.closest('button, input, a, [data-no-drag="true"]')) {
        return
      }
      draggingPointerIdRef.current = e.pointerId
      try {
        e.currentTarget.setPointerCapture(e.pointerId)
      } catch {}
      window.aetherAPI.companion.beginWindowDrag()
    },
    [disabled]
  )

  const onPointerMove = useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (draggingPointerIdRef.current !== e.pointerId) return
    window.aetherAPI.companion.updateWindowDrag()
  }, [])

  const finishDrag = useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (draggingPointerIdRef.current !== e.pointerId) return
    draggingPointerIdRef.current = null
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId)
      }
    } catch {}
    window.aetherAPI.companion.endWindowDrag()
  }, [])

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp: finishDrag,
    onPointerCancel: finishDrag
  }
}
