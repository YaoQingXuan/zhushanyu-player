import { create } from 'zustand'
import type {
  AmbianceMode,
  AmbientSoundConfig,
  LyricBookmark,
  LyricLine,
  LyricsDisplayMode,
  LyricsHitSource,
  LyricsStatus,
  PlayMode,
  ResolvedLyricsPayload,
  ScanProgressPayload,
  StageMode,
  TrackItem,
  WaveColorPreset,
  WaveLyricStyle,
  WaveLyricStyleMode
} from '@shared/types'
import { ambientSoundEngine } from '../core/AmbientSoundEngine'
import { audioEngine } from '../core/AudioEngine'
import {
  bindSystemMediaControls,
  syncSystemMediaMetadataAndState,
  syncSystemMediaPosition
} from '../core/MediaSessionBridge'
import { findActiveLyricIndex, parseLyricsDocument } from '../utils/lrcParser'
import { hasAnyCjk } from '../utils/kineticTokenizer'
import {
  resolveMoodFromMetadata,
  TransientBpmEstimator,
  type MoodRouteContext,
  type MoodRouteResult
} from '../utils/moodRouter'

interface PlayerState {
  // Hydration & scanning
  hydrated: boolean
  isScanning: boolean
  scanProgress: ScanProgressPayload | null
  folders: string[]
  playlist: TrackItem[]
  isPlaylistOpen: boolean

  // Current Track & 4-Tier Lyrics State
  currentTrack: TrackItem | null
  coverDataUrl: string | null
  lyrics: LyricLine[]
  plainLyrics: string[]
  lyricsStatus: LyricsStatus
  lyricsSource: LyricsHitSource
  lyricsOriginSource: LyricsHitSource
  lyricsOffset: number
  manualInstrumental: boolean
  swapBilingual: boolean
  lyricsDisplayMode: LyricsDisplayMode
  cleanedSearchDefaults: { title: string; artist: string }
  isManualSearchOpen: boolean
  activeLyricIndex: number
  bookmarksByTrack: Record<string, LyricBookmark[]>

  // Transport, Quiet Mode & Ambiance State
  isPlaying: boolean
  isBuffering: boolean
  currentTime: number
  duration: number
  playMode: PlayMode
  volume: number
  muted: boolean
  quietMode: boolean
  ambianceMode: AmbianceMode
  stageMode: StageMode
  waveColorPreset: WaveColorPreset
  waveLyricStyleMode: WaveLyricStyleMode
  waveLyricStyle: WaveLyricStyle
  detectedBpm: number | null
  autoRoutingNotice: { text: string; key: number } | null
  audioError: string | null

  // Ambient Soundscape & Sleep Timer
  ambientSound: AmbientSoundConfig
  sleepTimerMode: 'off' | 'countdown' | 'after-track'
  sleepRemainingSec: number | null

  // Actions
  initialize: () => Promise<void>
  importFolder: () => Promise<void>
  removeFolder: (folderPath: string) => Promise<void>
  rescanAllFolders: () => Promise<void>
  setPlaylistOpen: (open: boolean) => void
  togglePlaylistDrawer: () => void
  setManualSearchOpen: (open: boolean) => void

  selectTrack: (track: TrackItem, autoPlay?: boolean) => Promise<void>
  togglePlay: () => Promise<void>
  playNext: (fromEnded?: boolean) => Promise<void>
  playPrev: () => Promise<void>
  cyclePlayMode: () => void
  seekTo: (seconds: number) => void
  setVolume: (volume: number) => void
  toggleMute: () => void
  toggleQuietMode: () => void
  cycleAmbianceMode: () => AmbianceMode
  toggleStageMode: () => StageMode
  setStageMode: (mode: StageMode) => void
  setWaveColorPreset: (preset: WaveColorPreset) => void
  cycleWaveLyricStyle: () => WaveLyricStyleMode
  setWaveLyricStyle: (mode: WaveLyricStyleMode) => void
  toggleLyricBookmark: (line: LyricLine) => boolean

  // Manual Lyrics Correction & Offset Fine-Tuning
  applyManualCandidateLyrics: (rawLyrics: string) => Promise<void>
  importLocalLrcForCurrentTrack: () => Promise<boolean>
  bindDroppedLrcFile: (file: File) => Promise<boolean>
  setTrackManualInstrumental: (instrumental: boolean) => Promise<void>
  adjustLyricsOffset: (deltaSeconds: number) => Promise<number>
  resetLyricsOffset: () => Promise<void>
  toggleLyricsDisplayMode: () => LyricsDisplayMode
  toggleSwapBilingual: () => Promise<boolean>
  updateAmbientSound: (patch: Partial<AmbientSoundConfig>) => void
  startSleepTimer: (minutes: number) => void
  startSleepAfterTrack: () => void
  cancelSleepTimer: () => void
  importAndPlayAudioPaths: (filePaths: string[]) => Promise<TrackItem | null>
  replaceLocalCoverFromDialog: () => Promise<boolean>
  bindDroppedCoverImage: (file: File) => Promise<boolean>
  refetchCoverOnline: () => Promise<string | null>
}

const PLAY_MODE_ORDER: PlayMode[] = ['sequence', 'loop', 'shuffle']
const AMBIANCE_MODE_ORDER: AmbianceMode[] = ['fluid', 'midnight', 'stardust']
export const WAVE_LYRIC_STYLE_MODE_ORDER: WaveLyricStyleMode[] = [
  'auto',
  'kinetic-ripple',
  'editorial-cinema',
  'depth-horizon',
  'vertical-poetic',
  'swiss-editorial',
  'phantom-echo',
  'canvas-drift',
  'kinetic-focal'
]

const moodEstimator = new TransientBpmEstimator()
let moodSampleTimer: number | null = null
let lastResolvedMood: MoodRouteResult | null = null
let noticeCounter = 0

function stopMoodEstimatorTimer(): void {
  if (moodSampleTimer !== null) {
    window.clearInterval(moodSampleTimer)
    moodSampleTimer = null
  }
}

let engineBound = false
let initializePromise: Promise<void> | null = null
let scanUnsubscribe: (() => void) | null = null
let mediaSessionUnsubscribe: (() => void) | null = null
let lastPositionSyncAt = 0
let sleepTimerInterval: number | null = null

function clearSleepInterval(): void {
  if (sleepTimerInterval !== null) {
    window.clearInterval(sleepTimerInterval)
    sleepTimerInterval = null
  }
}

function encodeTrackIdFromPath(filePath: string): string {
  const bytes = new TextEncoder().encode(filePath.toLowerCase())
  let bin = ''
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i])
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

const SUPPORTED_AUDIO_EXT_RE = /\.(mp3|flac|wav|m4a|ogg)$/i
let metadataFetchToken = 0
let volumePersistTimer: number | null = null

export const usePlayerStore = create<PlayerState>((set, get) => {
  const applyResolvedLyricsToState = (resolved: ResolvedLyricsPayload): void => {
    if (resolved.manualInstrumental) {
      set({
        lyrics: [],
        plainLyrics: [],
        lyricsStatus: 'empty',
        lyricsSource: resolved.source,
        lyricsOriginSource: resolved.originSource,
        lyricsOffset: resolved.offsetSeconds,
        manualInstrumental: true,
        cleanedSearchDefaults: {
          title: resolved.cleanedTitle,
          artist: resolved.cleanedArtist
        },
        activeLyricIndex: -1
      })
      return
    }

    const parsed = parseLyricsDocument(resolved.rawLyrics)
    if (parsed.mode === 'synced') {
      const currentTime = get().currentTime
      const swap = Boolean(resolved.swapBilingual)
      const finalLines = swap
        ? parsed.syncedLines.map((line) =>
            line.translation
              ? { ...line, text: line.translation, translation: line.text }
              : line
          )
        : parsed.syncedLines
      set({
        lyrics: finalLines,
        plainLyrics: [],
        lyricsStatus: 'synced',
        lyricsSource: resolved.source,
        lyricsOriginSource: resolved.originSource,
        lyricsOffset: resolved.offsetSeconds,
        manualInstrumental: false,
        swapBilingual: swap,
        cleanedSearchDefaults: {
          title: resolved.cleanedTitle,
          artist: resolved.cleanedArtist
        },
        activeLyricIndex: findActiveLyricIndex(
          finalLines,
          currentTime,
          resolved.offsetSeconds
        )
      })
    } else if (parsed.mode === 'plain') {
      set({
        lyrics: [],
        plainLyrics: parsed.plainLines,
        lyricsStatus: 'plain',
        lyricsSource: resolved.source,
        lyricsOriginSource: resolved.originSource,
        lyricsOffset: resolved.offsetSeconds,
        manualInstrumental: false,
        swapBilingual: Boolean(resolved.swapBilingual),
        cleanedSearchDefaults: {
          title: resolved.cleanedTitle,
          artist: resolved.cleanedArtist
        },
        activeLyricIndex: -1
      })
    } else {
      set({
        lyrics: [],
        plainLyrics: [],
        lyricsStatus: 'empty',
        lyricsSource: 'none',
        lyricsOriginSource: 'none',
        lyricsOffset: resolved.offsetSeconds,
        manualInstrumental: false,
        cleanedSearchDefaults: {
          title: resolved.cleanedTitle,
          artist: resolved.cleanedArtist
        },
        activeLyricIndex: -1
      })
    }
  }

  if (!engineBound) {
    engineBound = true
    audioEngine.subscribe({
      onStateChange: (snap) => {
        set({
          isPlaying: snap.isPlaying,
          isBuffering: snap.isBuffering,
          volume: snap.volume,
          muted: snap.muted,
          audioError: snap.error,
          ...(snap.duration > 0 ? { duration: snap.duration } : {})
        })

        const { currentTrack, coverDataUrl } = get()
        ambientSoundEngine.setMusicPlaying(snap.isPlaying)
        syncSystemMediaMetadataAndState({
          track: currentTrack,
          coverDataUrl,
          isPlaying: snap.isPlaying
        })
      },
      onTimeUpdate: (currentTime, duration) => {
        const { lyrics, activeLyricIndex, lyricsOffset, currentTrack } = get()
        const nextIndex = findActiveLyricIndex(lyrics, currentTime, lyricsOffset)
        const resolvedDuration =
          duration > 0 ? duration : currentTrack?.duration ?? 0

        if (nextIndex !== activeLyricIndex) {
          set({
            currentTime,
            duration: resolvedDuration,
            activeLyricIndex: nextIndex
          })
        } else {
          set({
            currentTime,
            duration: resolvedDuration
          })
        }

        const now = performance.now()
        if (now - lastPositionSyncAt > 1000) {
          lastPositionSyncAt = now
          syncSystemMediaPosition(currentTime, resolvedDuration)
        }
      },
      onEnded: () => {
        if (get().sleepTimerMode === 'after-track') {
          get().cancelSleepTimer()
          audioEngine.pause()
          void window.aetherAPI.windowControls.minimize()
          return
        }
        void get().playNext(true)
      }
    })
  }

  return {
    hydrated: false,
    isScanning: false,
    scanProgress: null,
    folders: [],
    playlist: [],
    isPlaylistOpen: false,

    currentTrack: null,
    coverDataUrl: null,
    lyrics: [],
    plainLyrics: [],
    lyricsStatus: 'idle',
    lyricsSource: 'none',
    lyricsOriginSource: 'none',
    lyricsOffset: 0,
    manualInstrumental: false,
    cleanedSearchDefaults: { title: '', artist: '' },
    isManualSearchOpen: false,
    activeLyricIndex: -1,
    bookmarksByTrack: {},

    isPlaying: false,
    isBuffering: false,
    currentTime: 0,
    duration: 0,
    playMode: 'sequence',
    volume: 0.8,
    muted: false,
    quietMode: false,
    ambianceMode: 'fluid',
    stageMode: 'wave',
    waveColorPreset: 'mist-blue',
    waveLyricStyleMode: 'auto',
    waveLyricStyle: 'kinetic-ripple',
    swapBilingual: false,
    lyricsDisplayMode: 'bilingual',
    detectedBpm: null,
    autoRoutingNotice: null,
    audioError: null,
    ambientSound: {
      rainEnabled: false,
      rainVolume: 0.38,
      vinylEnabled: false,
      vinylVolume: 0.24,
      syncWithMusic: true
    },
    sleepTimerMode: 'off',
    sleepRemainingSec: null,

    initialize: async () => {
      if (get().hydrated) return
      if (initializePromise) return initializePromise

      initializePromise = (async () => {
        scanUnsubscribe?.()
        scanUnsubscribe = window.aetherAPI.library.onScanProgress((progress) => {
          set({ scanProgress: progress })
        })

        mediaSessionUnsubscribe?.()
        mediaSessionUnsubscribe = bindSystemMediaControls({
          onPlay: () => {
            if (!get().isPlaying) {
              void get().togglePlay()
            }
          },
          onPause: () => {
            if (get().isPlaying) {
              audioEngine.pause()
            }
          },
          onTogglePlay: () => {
            void get().togglePlay()
          },
          onPrev: () => {
            void get().playPrev()
          },
          onNext: () => {
            void get().playNext(false)
          },
          onSeekTo: (seconds) => {
            get().seekTo(seconds)
          }
        })

        const config = await window.aetherAPI.config.load()
        audioEngine.setVolume(config.volume)
        audioEngine.setMuted(config.muted)
        if (config.quietMode) {
          audioEngine.resetBandEnergies()
        }

        const loadedStyleMode: WaveLyricStyleMode = config.waveLyricStyle ?? 'auto'
        set({
          hydrated: true,
          folders: config.folders,
          playlist: config.playlist,
          playMode: config.playMode,
          volume: config.volume,
          muted: config.muted,
          quietMode: Boolean(config.quietMode),
          ambianceMode: config.ambianceMode ?? 'fluid',
          stageMode: config.stageMode ?? 'wave',
          waveColorPreset: config.waveColorPreset ?? 'mist-blue',
          waveLyricStyleMode: loadedStyleMode,
          waveLyricStyle: loadedStyleMode === 'auto' ? 'kinetic-ripple' : loadedStyleMode,
          bookmarksByTrack: config.bookmarksByTrack ?? {},
          lyricsDisplayMode: config.lyricsDisplayMode ?? 'bilingual',
          ambientSound: config.ambientSound ?? {
            rainEnabled: false,
            rainVolume: 0.38,
            vinylEnabled: false,
            vinylVolume: 0.24,
            syncWithMusic: true
          }
        })
        void ambientSoundEngine.applyConfig(get().ambientSound)

        if (config.playlist.length > 0) {
          const initialTrack =
            config.playlist.find((t) => t.filePath === config.currentTrackPath) ??
            config.playlist[0]
          if (initialTrack) {
            await get().selectTrack(initialTrack, false)
          }
        }

        if (config.folders.length > 0 && config.playlist.length === 0) {
          await get().rescanAllFolders()
        }
      })()

      return initializePromise
    },

    importFolder: async () => {
      if (get().isScanning) return
      set({ isScanning: true, scanProgress: null })

      try {
        const result = await window.aetherAPI.library.selectAndScanFolder()
        if (result.canceled || !result.folderPath) {
          set({ isScanning: false, scanProgress: null })
          return
        }

        const currentFolders = get().folders
        const folderExists = currentFolders.some(
          (f) => f.toLowerCase() === result.folderPath!.toLowerCase()
        )
        const nextFolders = folderExists
          ? currentFolders
          : [...currentFolders, result.folderPath]

        const trackMap = new Map<string, TrackItem>()
        for (const item of get().playlist) {
          trackMap.set(item.id, item)
        }
        for (const item of result.tracks) {
          trackMap.set(item.id, item)
        }
        const mergedPlaylist = Array.from(trackMap.values())

        set({
          folders: nextFolders,
          playlist: mergedPlaylist,
          isScanning: false,
          scanProgress: null,
          isPlaylistOpen: true
        })

        await window.aetherAPI.config.save({
          folders: nextFolders,
          playlist: mergedPlaylist
        })

        if (!get().currentTrack && mergedPlaylist.length > 0) {
          const firstNew = result.tracks[0] ?? mergedPlaylist[0]
          await get().selectTrack(firstNew, true)
        }
      } catch (err) {
        console.error('[PlayerStore] Failed to import folder:', err)
        set({ isScanning: false, scanProgress: null })
      }
    },

    removeFolder: async (folderPath: string) => {
      const nextFolders = get().folders.filter(
        (f) => f.toLowerCase() !== folderPath.toLowerCase()
      )
      set({ isScanning: true, scanProgress: null })
      try {
        const nextPlaylist =
          nextFolders.length > 0
            ? await window.aetherAPI.library.rescanFolders(nextFolders)
            : []
        set({
          folders: nextFolders,
          playlist: nextPlaylist,
          isScanning: false,
          scanProgress: null
        })
        await window.aetherAPI.config.save({
          folders: nextFolders,
          playlist: nextPlaylist
        })
      } catch {
        set({ isScanning: false, scanProgress: null })
      }
    },

    rescanAllFolders: async () => {
      const { folders, isScanning } = get()
      if (isScanning || folders.length === 0) return

      set({ isScanning: true, scanProgress: null })
      try {
        const refreshed = await window.aetherAPI.library.rescanFolders(folders)
        set({
          playlist: refreshed,
          isScanning: false,
          scanProgress: null
        })
        await window.aetherAPI.config.save({
          playlist: refreshed
        })

        if (!get().currentTrack && refreshed.length > 0) {
          await get().selectTrack(refreshed[0], false)
        }
      } catch {
        set({ isScanning: false, scanProgress: null })
      }
    },

    setPlaylistOpen: (open: boolean) => set({ isPlaylistOpen: open }),
    togglePlaylistDrawer: () => set((s) => ({ isPlaylistOpen: !s.isPlaylistOpen })),
    setManualSearchOpen: (open: boolean) => set({ isManualSearchOpen: open }),

    selectTrack: async (track: TrackItem, autoPlay = true) => {
      const token = ++metadataFetchToken
      stopMoodEstimatorTimer()
      moodEstimator.reset()
      lastResolvedMood = null

      set({
        currentTrack: track,
        currentTime: 0,
        duration: track.duration || 0,
        coverDataUrl: null,
        lyrics: [],
        plainLyrics: [],
        lyricsStatus: 'loading',
        lyricsSource: 'none',
        lyricsOriginSource: 'none',
        lyricsOffset: 0,
        manualInstrumental: false,
        cleanedSearchDefaults: { title: track.title, artist: track.artist },
        activeLyricIndex: -1,
        detectedBpm: null,
        autoRoutingNotice: null,
        audioError: null
      })

      syncSystemMediaMetadataAndState({
        track,
        coverDataUrl: null,
        isPlaying: autoPlay
      })

      void window.aetherAPI.config.save({
        currentTrackPath: track.filePath
      })

      const playPromise = audioEngine.loadTrack(track.filePath, autoPlay)

      try {
        const detail = await window.aetherAPI.library.parseTrackMetadata(track.filePath)
        if (token !== metadataFetchToken) return

        const updatedTrack: TrackItem = {
          ...track,
          title: detail.title || track.title,
          artist: detail.artist || track.artist,
          album: detail.album || track.album,
          duration: detail.duration > 0 ? detail.duration : track.duration
        }

        set((state) => ({
          currentTrack: updatedTrack,
          coverDataUrl: detail.coverDataUrl,
          duration: state.duration > 0 ? state.duration : updatedTrack.duration
        }))

        // Priority 1: Metadata BPM / Genre mood routing; Priority 2: 4-second AudioEngine transient estimation
        const moodCtx: MoodRouteContext = {
          trackSeed: updatedTrack.id,
          hasCjk: hasAnyCjk(`${updatedTrack.title} ${updatedTrack.artist}`)
        }
        const applyMoodResult = (mood: MoodRouteResult): void => {
          if (token !== metadataFetchToken) return
          lastResolvedMood = mood
          if (get().waveLyricStyleMode === 'auto') {
            set({
              waveLyricStyle: mood.style,
              detectedBpm: mood.bpm,
              autoRoutingNotice: { text: mood.label, key: ++noticeCounter }
            })
          } else {
            set({ detectedBpm: mood.bpm })
          }
        }

        const metaMood = resolveMoodFromMetadata(detail.bpm, detail.genre, moodCtx)
        if (metaMood) {
          applyMoodResult(metaMood)
        } else {
          moodSampleTimer = window.setInterval(() => {
            if (token !== metadataFetchToken) {
              stopMoodEstimatorTimer()
              return
            }
            const snap = audioEngine.getSnapshot()
            if (!snap.isPlaying) return
            const bands = audioEngine.sampleBandEnergies(performance.now())
            const estimated = moodEstimator.pushSample(
              performance.now(),
              bands.bass,
              bands.mid,
              bands.treble,
              moodCtx
            )
            if (estimated) {
              stopMoodEstimatorTimer()
              applyMoodResult(estimated)
            }
          }, 33)
        }

        syncSystemMediaMetadataAndState({
          track: updatedTrack,
          coverDataUrl: detail.coverDataUrl,
          isPlaying: get().isPlaying
        })

        // If fast local lookup (Tiers 1-3) had no cover, asynchronously run Tier 4 HD completion
        if (!detail.coverDataUrl) {
          void window.aetherAPI.library
            .resolveTrackCover({
              trackId: updatedTrack.id,
              filePath: updatedTrack.filePath,
              fileName: updatedTrack.fileName,
              title: updatedTrack.title,
              artist: updatedTrack.artist
            })
            .then((coverRes) => {
              if (token !== metadataFetchToken) return
              if (get().currentTrack?.id !== updatedTrack.id) return
              if (coverRes.coverUrl) {
                set({ coverDataUrl: coverRes.coverUrl })
                syncSystemMediaMetadataAndState({
                  track: updatedTrack,
                  coverDataUrl: coverRes.coverUrl,
                  isPlaying: get().isPlaying
                })
              }
            })
            .catch(() => {
              // keep fallback app icon silently
            })
        }

        // Execute 4-Tier Lyrics Engine in Main process
        const resolved = await window.aetherAPI.library.resolveTrackLyrics({
          trackId: updatedTrack.id,
          filePath: updatedTrack.filePath,
          fileName: updatedTrack.fileName,
          title: updatedTrack.title,
          artist: updatedTrack.artist,
          album: updatedTrack.album,
          duration: updatedTrack.duration || get().duration,
          localLrc: detail.localLrc,
          embeddedLyrics: detail.embeddedLyrics
        })

        if (token !== metadataFetchToken) return
        applyResolvedLyricsToState(resolved)
      } catch (err) {
        console.warn('[PlayerStore] Metadata/lyrics pipeline warning:', err)
        if (token === metadataFetchToken) {
          set({
            lyrics: [],
            plainLyrics: [],
            lyricsStatus: 'empty',
            activeLyricIndex: -1
          })
        }
      }

      await playPromise
    },

    togglePlay: async () => {
      const { currentTrack, playlist } = get()
      if (!currentTrack && playlist.length > 0) {
        await get().selectTrack(playlist[0], true)
        return
      }
      await audioEngine.togglePlay()
    },

    playNext: async (fromEnded = false) => {
      const { playlist, currentTrack, playMode } = get()
      if (playlist.length === 0) return

      if (fromEnded && playMode === 'loop' && currentTrack) {
        audioEngine.seek(0)
        await audioEngine.play()
        return
      }

      if (!currentTrack) {
        await get().selectTrack(playlist[0], true)
        return
      }

      const currentIndex = playlist.findIndex((t) => t.id === currentTrack.id)

      if (playMode === 'shuffle' && playlist.length > 1) {
        let randomIndex = Math.floor(Math.random() * playlist.length)
        if (randomIndex === currentIndex) {
          randomIndex = (currentIndex + 1) % playlist.length
        }
        await get().selectTrack(playlist[randomIndex], true)
        return
      }

      const nextIndex = currentIndex >= 0 ? (currentIndex + 1) % playlist.length : 0
      await get().selectTrack(playlist[nextIndex], true)
    },

    playPrev: async () => {
      const { playlist, currentTrack, currentTime, playMode } = get()
      if (playlist.length === 0) return

      if (currentTime > 3 && currentTrack) {
        audioEngine.seek(0)
        return
      }

      if (!currentTrack) {
        await get().selectTrack(playlist[0], true)
        return
      }

      const currentIndex = playlist.findIndex((t) => t.id === currentTrack.id)

      if (playMode === 'shuffle' && playlist.length > 1) {
        let randomIndex = Math.floor(Math.random() * playlist.length)
        if (randomIndex === currentIndex) {
          randomIndex = (currentIndex - 1 + playlist.length) % playlist.length
        }
        await get().selectTrack(playlist[randomIndex], true)
        return
      }

      const prevIndex =
        currentIndex > 0 ? currentIndex - 1 : playlist.length - 1
      await get().selectTrack(playlist[prevIndex], true)
    },

    cyclePlayMode: () => {
      const current = get().playMode
      const next =
        PLAY_MODE_ORDER[(PLAY_MODE_ORDER.indexOf(current) + 1) % PLAY_MODE_ORDER.length]
      set({ playMode: next })
      void window.aetherAPI.config.save({ playMode: next })
    },

    seekTo: (seconds: number) => {
      audioEngine.seek(seconds)
      const { lyrics, lyricsOffset, duration } = get()
      set({
        currentTime: seconds,
        activeLyricIndex: findActiveLyricIndex(lyrics, seconds, lyricsOffset)
      })
      syncSystemMediaPosition(seconds, duration)
    },

    setVolume: (volume: number) => {
      audioEngine.setVolume(volume)
      if (volumePersistTimer !== null) {
        window.clearTimeout(volumePersistTimer)
      }
      volumePersistTimer = window.setTimeout(() => {
        const snap = audioEngine.getSnapshot()
        void window.aetherAPI.config.save({
          volume: snap.volume,
          muted: snap.muted
        })
      }, 250)
    },

    toggleMute: () => {
      audioEngine.toggleMute()
      const snap = audioEngine.getSnapshot()
      void window.aetherAPI.config.save({
        volume: snap.volume,
        muted: snap.muted
      })
    },

    toggleQuietMode: () => {
      const nextQuiet = !get().quietMode
      if (nextQuiet) {
        audioEngine.resetBandEnergies()
      }
      set({ quietMode: nextQuiet })
      void window.aetherAPI.config.save({ quietMode: nextQuiet })
    },

    cycleAmbianceMode: () => {
      const current = get().ambianceMode
      const next =
        AMBIANCE_MODE_ORDER[
          (AMBIANCE_MODE_ORDER.indexOf(current) + 1) % AMBIANCE_MODE_ORDER.length
        ]
      set({ ambianceMode: next })
      void window.aetherAPI.config.save({ ambianceMode: next })
      return next
    },

    toggleStageMode: () => {
      const next: StageMode = get().stageMode === 'split' ? 'wave' : 'split'
      set({ stageMode: next })
      void window.aetherAPI.config.save({ stageMode: next })
      return next
    },

    setStageMode: (mode: StageMode) => {
      set({ stageMode: mode })
      void window.aetherAPI.config.save({ stageMode: mode })
    },

    setWaveColorPreset: (preset: WaveColorPreset) => {
      set({ waveColorPreset: preset })
      void window.aetherAPI.config.save({ waveColorPreset: preset })
    },

    cycleWaveLyricStyle: () => {
      const current = get().waveLyricStyleMode
      const next =
        WAVE_LYRIC_STYLE_MODE_ORDER[
          (WAVE_LYRIC_STYLE_MODE_ORDER.indexOf(current) + 1) % WAVE_LYRIC_STYLE_MODE_ORDER.length
        ]
      const resolvedStyle: WaveLyricStyle =
        next === 'auto' ? lastResolvedMood?.style ?? 'kinetic-ripple' : next
      set({
        waveLyricStyleMode: next,
        waveLyricStyle: resolvedStyle,
        autoRoutingNotice:
          next === 'auto' && lastResolvedMood
            ? { text: lastResolvedMood.label, key: ++noticeCounter }
            : null
      })
      void window.aetherAPI.config.save({ waveLyricStyle: next })
      return next
    },

    setWaveLyricStyle: (mode: WaveLyricStyleMode) => {
      const resolvedStyle: WaveLyricStyle =
        mode === 'auto' ? lastResolvedMood?.style ?? 'kinetic-ripple' : mode
      set({
        waveLyricStyleMode: mode,
        waveLyricStyle: resolvedStyle,
        autoRoutingNotice:
          mode === 'auto' && lastResolvedMood
            ? { text: lastResolvedMood.label, key: ++noticeCounter }
            : null
      })
      void window.aetherAPI.config.save({ waveLyricStyle: mode })
    },

    toggleLyricBookmark: (line: LyricLine) => {
      const track = get().currentTrack
      if (!track) return false

      const prevAll = get().bookmarksByTrack
      const currentList = prevAll[track.id] ?? []
      const existingIdx = currentList.findIndex(
        (b) => Math.abs(b.time - line.time) < 0.08
      )

      let nextList: LyricBookmark[]
      let added: boolean

      if (existingIdx >= 0) {
        nextList = currentList.filter((_, i) => i !== existingIdx)
        added = false
      } else {
        nextList = [
          ...currentList,
          {
            time: line.time,
            text: line.text,
            ...(line.translation ? { translation: line.translation } : {}),
            createdAt: Date.now()
          }
        ].sort((a, b) => a.time - b.time)
        added = true
      }

      const nextMap: Record<string, LyricBookmark[]> = { ...prevAll }
      if (nextList.length > 0) {
        nextMap[track.id] = nextList
      } else {
        delete nextMap[track.id]
      }

      set({ bookmarksByTrack: nextMap })
      void window.aetherAPI.config.save({ bookmarksByTrack: nextMap })
      return added
    },

    applyManualCandidateLyrics: async (rawLyrics: string) => {
      const track = get().currentTrack
      if (!track) return
      const resolved = await window.aetherAPI.library.applyManualLyrics({
        trackId: track.id,
        filePath: track.filePath,
        title: track.title,
        artist: track.artist,
        rawLyrics,
        source: 'manual-search',
        manualInstrumental: false,
        offsetSeconds: 0
      })
      if (get().currentTrack?.id === track.id) {
        applyResolvedLyricsToState(resolved)
        set({ isManualSearchOpen: false })
      }
    },

    importLocalLrcForCurrentTrack: async () => {
      const track = get().currentTrack
      if (!track) return false
      const res = await window.aetherAPI.library.importLocalLrcDialog({
        trackId: track.id,
        filePath: track.filePath,
        title: track.title,
        artist: track.artist
      })
      if (!res.canceled && res.resolved && get().currentTrack?.id === track.id) {
        applyResolvedLyricsToState(res.resolved)
        return true
      }
      return false
    },

    bindDroppedLrcFile: async (file: File) => {
      const track = get().currentTrack
      if (!track) return false
      const arrayBuf = await file.arrayBuffer()
      const resolved = await window.aetherAPI.library.bindDroppedLrcBytes({
        trackId: track.id,
        filePath: track.filePath,
        title: track.title,
        artist: track.artist,
        bytes: new Uint8Array(arrayBuf)
      })
      if (resolved && get().currentTrack?.id === track.id) {
        applyResolvedLyricsToState(resolved)
        return true
      }
      return false
    },

    setTrackManualInstrumental: async (instrumental: boolean) => {
      const track = get().currentTrack
      if (!track) return
      if (instrumental) {
        const resolved = await window.aetherAPI.library.applyManualLyrics({
          trackId: track.id,
          filePath: track.filePath,
          title: track.title,
          artist: track.artist,
          rawLyrics: null,
          source: 'manual-instrumental',
          manualInstrumental: true
        })
        if (get().currentTrack?.id === track.id) {
          applyResolvedLyricsToState(resolved)
        }
      } else {
        // Clear manual instrumental flag and re-run 4-tier resolution
        await window.aetherAPI.library.applyManualLyrics({
          trackId: track.id,
          filePath: track.filePath,
          title: track.title,
          artist: track.artist,
          rawLyrics: null,
          source: 'manual-bind',
          manualInstrumental: false,
          offsetSeconds: 0
        })
        await get().selectTrack(track, get().isPlaying)
      }
    },

    adjustLyricsOffset: async (deltaSeconds: number) => {
      const { currentTrack, lyricsOffset, lyrics, currentTime } = get()
      if (!currentTrack) return 0
      const nextOffset = Math.max(-60, Math.min(60, Number((lyricsOffset + deltaSeconds).toFixed(2))))
      set({
        lyricsOffset: nextOffset,
        activeLyricIndex: findActiveLyricIndex(lyrics, currentTime, nextOffset)
      })
      await window.aetherAPI.library.updateLyricsOffset({
        trackId: currentTrack.id,
        filePath: currentTrack.filePath,
        title: currentTrack.title,
        artist: currentTrack.artist,
        offsetSeconds: nextOffset
      })
      return nextOffset
    },

    resetLyricsOffset: async () => {
      const { currentTrack, lyrics, currentTime } = get()
      if (!currentTrack) return
      set({
        lyricsOffset: 0,
        activeLyricIndex: findActiveLyricIndex(lyrics, currentTime, 0)
      })
      await window.aetherAPI.library.updateLyricsOffset({
        trackId: currentTrack.id,
        filePath: currentTrack.filePath,
        title: currentTrack.title,
        artist: currentTrack.artist,
        offsetSeconds: 0
      })
    },

    toggleLyricsDisplayMode: () => {
      const nextMode: LyricsDisplayMode =
        get().lyricsDisplayMode === 'bilingual' ? 'original-only' : 'bilingual'
      set({ lyricsDisplayMode: nextMode })
      void window.aetherAPI.config.save({ lyricsDisplayMode: nextMode })
      return nextMode
    },

    toggleSwapBilingual: async () => {
      const { currentTrack, swapBilingual, lyrics, currentTime, lyricsOffset } = get()
      if (!currentTrack) return swapBilingual
      const nextSwap = !swapBilingual
      const swappedLines = lyrics.map((line) =>
        line.translation
          ? { ...line, text: line.translation, translation: line.text }
          : line
      )
      set({
        swapBilingual: nextSwap,
        lyrics: swappedLines,
        activeLyricIndex: findActiveLyricIndex(swappedLines, currentTime, lyricsOffset)
      })
      await window.aetherAPI.library.updateLyricsSwapBilingual({
        trackId: currentTrack.id,
        filePath: currentTrack.filePath,
        title: currentTrack.title,
        artist: currentTrack.artist,
        swapBilingual: nextSwap
      })
      return nextSwap
    },

    updateAmbientSound: (patch: Partial<AmbientSoundConfig>) => {
      const next: AmbientSoundConfig = {
        ...get().ambientSound,
        ...patch
      }
      set({ ambientSound: next })
      void ambientSoundEngine.applyConfig(next)
      void window.aetherAPI.config.save({ ambientSound: next })
    },

    startSleepTimer: (minutes: number) => {
      clearSleepInterval()
      const totalSec = Math.max(1, Math.round(minutes * 60))
      audioEngine.setSleepFadeMultiplier(1)
      ambientSoundEngine.setSleepFadeMultiplier(1)
      set({ sleepTimerMode: 'countdown', sleepRemainingSec: totalSec })

      sleepTimerInterval = window.setInterval(() => {
        const rem = get().sleepRemainingSec
        if (rem === null || get().sleepTimerMode !== 'countdown') {
          clearSleepInterval()
          return
        }
        const nextRem = rem - 1
        if (nextRem <= 0) {
          clearSleepInterval()
          audioEngine.setSleepFadeMultiplier(0)
          ambientSoundEngine.setSleepFadeMultiplier(0)
          audioEngine.pause()
          set({ sleepTimerMode: 'off', sleepRemainingSec: null })
          window.setTimeout(() => {
            audioEngine.setSleepFadeMultiplier(1)
            ambientSoundEngine.setSleepFadeMultiplier(1)
          }, 220)
          void window.aetherAPI.windowControls.minimize()
          return
        }

        if (nextRem <= 30) {
          const scale = nextRem / 30
          audioEngine.setSleepFadeMultiplier(scale)
          ambientSoundEngine.setSleepFadeMultiplier(scale)
        }
        set({ sleepRemainingSec: nextRem })
      }, 1000)
    },

    startSleepAfterTrack: () => {
      clearSleepInterval()
      audioEngine.setSleepFadeMultiplier(1)
      ambientSoundEngine.setSleepFadeMultiplier(1)
      set({ sleepTimerMode: 'after-track', sleepRemainingSec: null })
    },

    cancelSleepTimer: () => {
      clearSleepInterval()
      audioEngine.setSleepFadeMultiplier(1)
      ambientSoundEngine.setSleepFadeMultiplier(1)
      set({ sleepTimerMode: 'off', sleepRemainingSec: null })
    },

    importAndPlayAudioPaths: async (filePaths: string[]) => {
      const validPaths = filePaths.filter((p) => SUPPORTED_AUDIO_EXT_RE.test(p))
      if (validPaths.length === 0) return null

      const currentPlaylist = [...get().playlist]
      const byPathLower = new Map<string, TrackItem>()
      for (const item of currentPlaylist) {
        byPathLower.set(item.filePath.toLowerCase(), item)
      }

      let firstTrack: TrackItem | null = null
      let changed = false

      for (const fp of validPaths) {
        const key = fp.toLowerCase()
        const existing = byPathLower.get(key)
        if (existing) {
          if (!firstTrack) firstTrack = existing
          continue
        }

        const fileName = fp.split(/[\\/]/).pop() || fp
        const ext = fileName.includes('.') ? fileName.split('.').pop()?.toUpperCase() || 'AUDIO' : 'AUDIO'
        const baseName = fileName.replace(/\.[^.]+$/, '')

        let metaTitle = baseName
        let metaArtist = '未知歌手'
        let metaAlbum = '未知专辑'
        let metaDuration = 0
        try {
          const meta = await window.aetherAPI.library.parseTrackMetadata(fp)
          if (meta.title) metaTitle = meta.title
          if (meta.artist) metaArtist = meta.artist
          if (meta.album) metaAlbum = meta.album
          if (meta.duration) metaDuration = meta.duration
        } catch {
          // fallback to filename
        }

        const item: TrackItem = {
          id: encodeTrackIdFromPath(fp),
          filePath: fp,
          fileName,
          title: metaTitle,
          artist: metaArtist,
          album: metaAlbum,
          duration: metaDuration,
          format: ext
        }
        currentPlaylist.push(item)
        byPathLower.set(key, item)
        if (!firstTrack) firstTrack = item
        changed = true
      }

      if (changed) {
        set({ playlist: currentPlaylist })
        void window.aetherAPI.config.save({ playlist: currentPlaylist })
      }

      if (firstTrack) {
        await get().selectTrack(firstTrack, true)
      }
      return firstTrack
    },

    replaceLocalCoverFromDialog: async () => {
      const currentTrack = get().currentTrack
      if (!currentTrack) return false
      const res = await window.aetherAPI.library.replaceCoverDialog(currentTrack.filePath)
      if (res.canceled || !res.resolved?.coverUrl) return false
      if (get().currentTrack?.id !== currentTrack.id) return false
      set({ coverDataUrl: res.resolved.coverUrl })
      syncSystemMediaMetadataAndState({
        track: currentTrack,
        coverDataUrl: res.resolved.coverUrl,
        isPlaying: get().isPlaying
      })
      return true
    },

    bindDroppedCoverImage: async (file: File) => {
      const currentTrack = get().currentTrack
      if (!currentTrack) return false
      const buf = new Uint8Array(await file.arrayBuffer())
      const resolved = await window.aetherAPI.library.bindDroppedCoverBytes({
        filePath: currentTrack.filePath,
        bytes: buf
      })
      if (!resolved?.coverUrl) return false
      if (get().currentTrack?.id !== currentTrack.id) return false
      set({ coverDataUrl: resolved.coverUrl })
      syncSystemMediaMetadataAndState({
        track: currentTrack,
        coverDataUrl: resolved.coverUrl,
        isPlaying: get().isPlaying
      })
      return true
    },

    refetchCoverOnline: async () => {
      const currentTrack = get().currentTrack
      if (!currentTrack) return null
      const res = await window.aetherAPI.library.resolveTrackCover({
        trackId: currentTrack.id,
        filePath: currentTrack.filePath,
        fileName: currentTrack.fileName,
        title: currentTrack.title,
        artist: currentTrack.artist,
        forceRefresh: true
      })
      if (get().currentTrack?.id !== currentTrack.id) return null
      if (res.coverUrl) {
        set({ coverDataUrl: res.coverUrl })
        syncSystemMediaMetadataAndState({
          track: currentTrack,
          coverDataUrl: res.coverUrl,
          isPlaying: get().isPlaying
        })
      }
      return res.coverUrl
    }
  }
})
