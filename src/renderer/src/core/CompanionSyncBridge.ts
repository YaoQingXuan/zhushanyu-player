import type { CompanionPlaybackSnapshot } from '@shared/types'
import { usePlayerStore } from '../store/usePlayerStore'
import { findActiveLyricIndex } from '../utils/lrcParser'
import type { RgbTuple } from '../utils/paletteExtractor'
import { audioEngine } from './AudioEngine'

const DRIFT_CALIBRATION_INTERVAL_MS = 3200
const SEEK_DRIFT_THRESHOLD_SEC = 0.36
const THUMB_SIZE = 88

let cachedThumbSourceUrl: string | null = null
let cachedThumbDataUrl: string | null = null
let thumbGenerationToken = 0

async function buildCompactCoverThumbnail(coverDataUrl: string | null): Promise<string | null> {
  if (!coverDataUrl) return null
  if (coverDataUrl === cachedThumbSourceUrl && cachedThumbDataUrl) {
    return cachedThumbDataUrl
  }

  return new Promise((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.decoding = 'async'
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = THUMB_SIZE
        canvas.height = THUMB_SIZE
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          resolve(null)
          return
        }

        // Center-crop square cover into crisp 88x88 JPEG (~3-5KB vs multi-MB raw FLAC cover)
        const minSide = Math.min(img.naturalWidth || THUMB_SIZE, img.naturalHeight || THUMB_SIZE)
        const sx = ((img.naturalWidth || minSide) - minSide) * 0.5
        const sy = ((img.naturalHeight || minSide) - minSide) * 0.5
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, THUMB_SIZE, THUMB_SIZE)

        const thumb = canvas.toDataURL('image/jpeg', 0.82)
        cachedThumbSourceUrl = coverDataUrl
        cachedThumbDataUrl = thumb
        resolve(thumb)
      } catch {
        resolve(null)
      }
    }
    img.onerror = () => resolve(null)
    img.src = coverDataUrl
  })
}

/**
 * Starts the Main-Window-only low-frequency Companion Playback Broadcaster.
 * Emits compact snapshots ONLY on track/state/lyric-line/seek transitions + 3.2s drift calibration,
 * and schedules exact next-lyric-boundary wakeups while Main Window is hidden in Mini Mode.
 */
export function mountMainCompanionBroadcaster(getAccentColor: () => RgbTuple): () => void {
  let currentThumb: string | null = null
  let lastBroadcastEpochMs = 0
  let lastBroadcastMediaTime = 0
  let lastSignature = ''
  let boundaryTimerId: number | null = null

  const clearBoundaryTimer = (): void => {
    if (boundaryTimerId !== null) {
      window.clearTimeout(boundaryTimerId)
      boundaryTimerId = null
    }
  }

  const emitSnapshot = (force = false): void => {
    const st = usePlayerStore.getState()
    const liveSnap = audioEngine.getSnapshot()
    const mediaTime = st.currentTrack ? liveSnap.currentTime || st.currentTime : 0
    const duration = st.duration || liveSnap.duration || st.currentTrack?.duration || 0
    const nowEpoch = Date.now()
    const accent = getAccentColor()

    let currentText: string | null = null
    let currentTranslation: string | null = null
    let currentStartSec: number | null = null
    let nextText: string | null = null
    let nextStartSec: number | null = null

    if (st.lyricsStatus === 'synced' && st.lyrics.length > 0) {
      const idx = findActiveLyricIndex(st.lyrics, mediaTime, st.lyricsOffset)
      if (idx !== st.activeLyricIndex) {
        usePlayerStore.setState({ activeLyricIndex: idx, currentTime: mediaTime })
      }

      if (idx >= 0 && idx < st.lyrics.length) {
        const curr = st.lyrics[idx]
        currentText = curr.text
        currentTranslation =
          st.lyricsDisplayMode === 'bilingual' ? (curr.translation ?? null) : null
        currentStartSec = Math.max(0, curr.time + st.lyricsOffset)

        const nxt = st.lyrics[idx + 1]
        if (nxt) {
          nextText = nxt.text
          nextStartSec = Math.max(0, nxt.time + st.lyricsOffset)
        }
      } else {
        // Intro before first lyric line: preview first line as nextLyricText
        const first = st.lyrics[0]
        nextText = first.text
        nextStartSec = Math.max(0, first.time + st.lyricsOffset)
      }
    } else if (st.lyricsStatus === 'plain' && st.plainLyrics.length > 0) {
      currentText = st.plainLyrics[0] ?? null
      nextText = st.plainLyrics[1] ?? null
    }

    const signature = [
      st.currentTrack?.id ?? '',
      st.currentTrack?.title ?? '',
      st.currentTrack?.artist ?? '',
      currentThumb ? currentThumb.length : 0,
      accent.join(','),
      st.isPlaying ? '1' : '0',
      st.lyricsStatus,
      st.lyricsDisplayMode,
      currentText ?? '',
      currentTranslation ?? '',
      currentStartSec ?? '',
      nextText ?? ''
    ].join('|')

    const elapsedSec = Math.max(0, (nowEpoch - lastBroadcastEpochMs) / 1000)
    const predictedTime = st.isPlaying
      ? lastBroadcastMediaTime + elapsedSec
      : lastBroadcastMediaTime
    const timeDrift = Math.abs(mediaTime - predictedTime)
    const needsPeriodicCalibration =
      st.isPlaying && nowEpoch - lastBroadcastEpochMs >= DRIFT_CALIBRATION_INTERVAL_MS

    if (
      !force &&
      signature === lastSignature &&
      timeDrift < SEEK_DRIFT_THRESHOLD_SEC &&
      !needsPeriodicCalibration
    ) {
      return
    }

    lastSignature = signature
    lastBroadcastEpochMs = nowEpoch
    lastBroadcastMediaTime = mediaTime

    const payload: CompanionPlaybackSnapshot = {
      trackId: st.currentTrack?.id ?? null,
      title: st.currentTrack?.title ?? null,
      artist: st.currentTrack?.artist ?? null,
      coverThumbDataUrl: currentThumb,
      accentColor: [accent[0], accent[1], accent[2]],
      isPlaying: st.isPlaying,
      duration,
      syncedCurrentTime: mediaTime,
      syncedAtEpochMs: nowEpoch,
      lyricsStatus: st.lyricsStatus,
      currentLyricText: currentText,
      currentLyricTranslation: currentTranslation,
      currentLyricStartSec: currentStartSec,
      nextLyricText: nextText,
      nextLyricStartSec: nextStartSec
    }

    window.aetherAPI.companion.pushPlaybackSnapshot(payload)
    scheduleNextLyricBoundary(mediaTime)
  }

  const scheduleNextLyricBoundary = (mediaTime: number): void => {
    clearBoundaryTimer()
    const st = usePlayerStore.getState()
    if (!st.isPlaying || st.lyricsStatus !== 'synced' || st.lyrics.length === 0) return

    const idx = findActiveLyricIndex(st.lyrics, mediaTime, st.lyricsOffset)
    const nextLine = st.lyrics[idx + 1]
    if (!nextLine) return

    // findActiveLyricIndex uses +0.08s lead; wake up right at that exact threshold
    const targetSec = nextLine.time + st.lyricsOffset - 0.075
    const delayMs = Math.max(25, Math.round((targetSec - mediaTime) * 1000))
    if (delayMs > 60000) return

    boundaryTimerId = window.setTimeout(() => {
      boundaryTimerId = null
      emitSnapshot(false)
    }, delayMs)
  }

  const refreshCoverThumbnail = (coverUrl: string | null): void => {
    const token = ++thumbGenerationToken
    if (!coverUrl) {
      currentThumb = null
      emitSnapshot(true)
      return
    }
    void buildCompactCoverThumbnail(coverUrl).then((thumb) => {
      if (token !== thumbGenerationToken) return
      currentThumb = thumb
      emitSnapshot(true)
    })
  }

  // Initial sync
  refreshCoverThumbnail(usePlayerStore.getState().coverDataUrl)

  const unsubscribeStore = usePlayerStore.subscribe((state, prev) => {
    if (state.coverDataUrl !== prev.coverDataUrl) {
      refreshCoverThumbnail(state.coverDataUrl)
      return
    }
    emitSnapshot(false)
  })

  return () => {
    clearBoundaryTimer()
    unsubscribeStore()
  }
}
