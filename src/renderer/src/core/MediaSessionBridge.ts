import type { ExternalPlayerCommand, TrackItem } from '@shared/types'

interface MediaSessionActions {
  onPlay: () => void
  onPause: () => void
  onTogglePlay: () => void
  onPrev: () => void
  onNext: () => void
  onSeekTo: (seconds: number) => void
}

let cachedFallbackArtworkUrl: string | null = null
let lastExternalActionAt = 0

/**
 * Generates a sleek dark minimalist fallback cover DataURL once so Windows SMTC
 * always renders a clean Aether cover card even when a local track lacks embedded art.
 */
function getFallbackMediaArtwork(): string {
  if (cachedFallbackArtworkUrl) return cachedFallbackArtworkUrl
  if (typeof document === 'undefined') return ''

  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 256
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''

  const grad = ctx.createLinearGradient(0, 0, 256, 256)
  grad.addColorStop(0, '#141B2D')
  grad.addColorStop(1, '#090B10')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, 256, 256)

  for (const r of [84, 54, 18]) {
    ctx.beginPath()
    ctx.arc(128, 128, r, 0, Math.PI * 2)
    ctx.strokeStyle = r === 18 ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.12)'
    ctx.lineWidth = r === 18 ? 3 : 1.5
    ctx.stroke()
  }

  cachedFallbackArtworkUrl = canvas.toDataURL('image/png')
  canvas.width = 0
  canvas.height = 0
  return cachedFallbackArtworkUrl
}

function extractMimeFromDataUrl(dataUrl: string): string {
  const match = /^data:(image\/[a-zA-Z0-9+.-]+);/i.exec(dataUrl)
  return match ? match[1] : 'image/png'
}

/**
 * Initializes Windows SMTC (`navigator.mediaSession`) action handlers and Main-process
 * Tray / globalShortcut external command IPC subscription with anti-double-trigger guard.
 */
export function bindSystemMediaControls(actions: MediaSessionActions): () => void {
  const runGuarded = (fn: () => void): void => {
    const now = performance.now()
    if (now - lastExternalActionAt < 110) return
    lastExternalActionAt = now
    fn()
  }

  if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
    const ms = navigator.mediaSession
    const safeSetHandler = (
      action: MediaSessionAction,
      handler: MediaSessionActionHandler | null
    ): void => {
      try {
        ms.setActionHandler(action, handler)
      } catch {
        // Ignore unsupported actions in older runtimes
      }
    }

    safeSetHandler('play', () => runGuarded(actions.onPlay))
    safeSetHandler('pause', () => runGuarded(actions.onPause))
    safeSetHandler('previoustrack', () => runGuarded(actions.onPrev))
    safeSetHandler('nexttrack', () => runGuarded(actions.onNext))
    safeSetHandler('seekto', (details) => {
      if (typeof details.seekTime === 'number' && Number.isFinite(details.seekTime)) {
        actions.onSeekTo(details.seekTime)
      }
    })
  }

  const unsubscribeIpc =
    window.aetherAPI?.systemMedia?.onExternalCommand((cmd: ExternalPlayerCommand) => {
      if (cmd === 'toggle-play') {
        runGuarded(actions.onTogglePlay)
      } else if (cmd === 'prev') {
        runGuarded(actions.onPrev)
      } else if (cmd === 'next') {
        runGuarded(actions.onNext)
      }
    }) ?? (() => {})

  return () => {
    unsubscribeIpc()
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      for (const action of ['play', 'pause', 'previoustrack', 'nexttrack', 'seekto'] as const) {
        try {
          navigator.mediaSession.setActionHandler(action, null)
        } catch {
          // ignore
        }
      }
    }
  }
}

/**
 * Updates both `navigator.mediaSession` (Windows SMTC card metadata & playback state)
 * and Electron Main process dynamic Tray menu state.
 */
export function syncSystemMediaMetadataAndState(params: {
  track: TrackItem | null
  coverDataUrl: string | null
  isPlaying: boolean
}): void {
  const { track, coverDataUrl, isPlaying } = params

  // 1. Sync Main-process System Tray header & Play/Pause label
  window.aetherAPI?.systemMedia?.syncPlaybackState({
    title: track?.title ?? null,
    artist: track?.artist ?? null,
    isPlaying
  })

  // 2. Sync Chromium / Windows SMTC MediaSession API
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return
  const ms = navigator.mediaSession

  ms.playbackState = track ? (isPlaying ? 'playing' : 'paused') : 'none'

  if (!track) {
    ms.metadata = null
    return
  }

  const artSrc = coverDataUrl || getFallbackMediaArtwork()
  const artMime = artSrc ? extractMimeFromDataUrl(artSrc) : 'image/png'

  try {
    ms.metadata = new MediaMetadata({
      title: track.title || '未知曲目',
      artist: track.artist || '未知歌手',
      album: track.album && track.album !== '未知专辑' ? track.album : 'Aether Player',
      artwork: artSrc
        ? [
            { src: artSrc, sizes: '256x256', type: artMime },
            { src: artSrc, sizes: '512x512', type: artMime }
          ]
        : []
    })
  } catch {
    // ignore malformed artwork edge cases
  }
}

export function syncSystemMediaPosition(currentTime: number, duration: number): void {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return
  if (!Number.isFinite(duration) || duration <= 0) return
  try {
    navigator.mediaSession.setPositionState({
      duration,
      playbackRate: 1,
      position: Math.max(0, Math.min(duration, Number.isFinite(currentTime) ? currentTime : 0))
    })
  } catch {
    // ignore transient NaN/range transitions
  }
}
