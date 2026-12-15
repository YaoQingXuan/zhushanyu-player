export const SUPPORTED_AUDIO_EXTENSIONS = [
  '.mp3',
  '.flac',
  '.wav',
  '.m4a',
  '.ogg'
] as const

export type SupportedAudioExt = (typeof SUPPORTED_AUDIO_EXTENSIONS)[number]

export type PlayMode = 'sequence' | 'loop' | 'shuffle'

export type LyricsStatus = 'idle' | 'loading' | 'synced' | 'plain' | 'empty'

export type LyricsDisplayMode = 'bilingual' | 'original-only'

export type LyricsHitSource =
  | 'cache'
  | 'manual-bind'
  | 'manual-search'
  | 'manual-instrumental'
  | 'local-lrc'
  | 'embedded'
  | 'lrclib-get'
  | 'lrclib-search'
  | 'netease'
  | 'none'

export type CoverHitSource =
  | 'cache'
  | 'manual'
  | 'embedded'
  | 'local-file'
  | 'itunes'
  | 'netease'
  | 'none'

export interface ResolveCoverRequest {
  trackId: string
  filePath: string
  fileName: string
  title: string
  artist: string
  forceRefresh?: boolean
}

export interface ResolvedCoverPayload {
  coverUrl: string | null
  source: CoverHitSource
}

export type AmbianceMode = 'fluid' | 'midnight' | 'stardust'

/**
 * Plan C Dual-Morphing Stage Modes:
 * - 'split': Mode A — Cinematic Fluid Split Stage (40% Cover / 60% Staggered Large Lyrics)
 * - 'wave':  Mode B — Full-Screen Minimalist Concentric Ripple Stage (Morandi Ripples + Center 2-Line Lyrics)
 */
export type StageMode = 'split' | 'wave'

/**
 * Curated Morandi & Deep-Sea monochrome presets for Mode B ('wave') stage:
 * - 'mist-blue':     雾霾浅蓝 #8FB0C9 (default)
 * - 'quiet-teal':    静谧青灰 #7D999E
 * - 'twilight-rose': 暮光藕粉 #B89CA3
 * - 'deep-ocean':    深海墨蓝 #1E3246
 * - 'cover-morandi': 跟随封面单色 (auto-mapped into S 22%-42%, L 45%-72%)
 */
export type WaveColorPreset =
  | 'mist-blue'
  | 'quiet-teal'
  | 'twilight-rose'
  | 'deep-ocean'
  | 'cover-morandi'

/**
 * Mode B Kinetic Typography Styles (8 curated visual styles + 'auto'):
 * - 'kinetic-ripple':   流派一：涟漪逐字
 * - 'editorial-cinema': 流派二：电影诗行
 * - 'depth-horizon':    流派三：时空纵深
 * - 'vertical-poetic':  流派四：东方竖排
 * - 'swiss-editorial':  流派五：瑞士海报
 * - 'phantom-echo':     流派六：巨字水印
 * - 'canvas-drift':     流派七：留白漫游
 * - 'kinetic-focal':    流派八：焦点重音
 */
export type WaveLyricStyle =
  | 'kinetic-ripple'
  | 'editorial-cinema'
  | 'depth-horizon'
  | 'vertical-poetic'
  | 'swiss-editorial'
  | 'phantom-echo'
  | 'canvas-drift'
  | 'kinetic-focal'
export type WaveLyricStyleMode = 'auto' | WaveLyricStyle

export type ExternalPlayerCommand = 'toggle-play' | 'prev' | 'next'

export interface TrayPlaybackSyncPayload {
  title: string | null
  artist: string | null
  isPlaying: boolean
}

export interface WindowPoint {
  x: number
  y: number
}

export interface AmbientSoundConfig {
  rainEnabled: boolean
  rainVolume: number
  vinylEnabled: boolean
  vinylVolume: number
  syncWithMusic: boolean
}

/**
 * Live state of Desktop Companion Windows managed by Main Process
 */
export interface CompanionWindowsState {
  miniModeActive: boolean
  desktopLyricsOpen: boolean
  desktopLyricsLocked: boolean
  desktopLyricsFontSize: number
  desktopLyricsBilingual: boolean
}

/**
 * Lightweight low-frequency playback & lyrics snapshot broadcast from Main Window
 * to Mini Capsule (#/mini) and Desktop Lyrics (#/desktop-lyrics)
 */
export interface CompanionPlaybackSnapshot {
  trackId: string | null
  title: string | null
  artist: string | null
  /** Downscaled ~96x96 JPEG DataURL (~4KB) to avoid multi-MB IPC transfers */
  coverThumbDataUrl: string | null
  /** Calibrated cover primary color [r, g, b] for subtle capsule ambient glow */
  accentColor: [number, number, number]
  isPlaying: boolean
  duration: number
  /** Playback position (seconds) at the moment snapshot was emitted */
  syncedCurrentTime: number
  /** Epoch timestamp (Date.now()) for local companion time interpolation */
  syncedAtEpochMs: number
  lyricsStatus: LyricsStatus
  /** Current active lyric line text (adjusted with offset) */
  currentLyricText: string | null
  /** Optional bilingual translation for current active lyric line */
  currentLyricTranslation: string | null
  /** Effective start time (seconds, offset-applied) of current lyric line */
  currentLyricStartSec: number | null
  /** Next lyric line text for preview / dual-line fallback */
  nextLyricText: string | null
  /** Effective start time (seconds, offset-applied) of next lyric line */
  nextLyricStartSec: number | null
}

export interface LyricLine {
  /** Timestamp in seconds */
  time: number
  /** Primary lyric text (original language) */
  text: string
  /** Optional bilingual translation line */
  translation?: string
  /** Optional romanization / romaji line (hidden by default) */
  romaji?: string
}

export interface LyricBookmark {
  /** Timestamp in seconds */
  time: number
  /** Primary lyric line text */
  text: string
  /** Optional bilingual translation */
  translation?: string
  /** Created unix timestamp (ms) */
  createdAt: number
}

export interface SaveLyricCardPayload {
  defaultFileName: string
  dataUrl: string
}

export interface SaveLyricCardResult {
  saved: boolean
  filePath: string | null
}

export interface TrackItem {
  /** Stable unique ID derived from normalized file path */
  id: string
  /** Absolute file path on disk */
  filePath: string
  /** File name with extension */
  fileName: string
  /** Parsed title (fallback to file basename) */
  title: string
  /** Parsed artist (fallback to '未知歌手') */
  artist: string
  /** Parsed album (fallback to '未知专辑') */
  album: string
  /** Duration in seconds */
  duration: number
  /** Uppercase audio container/codec label, e.g. FLAC / MP3 */
  format: string
}

export interface TrackMetadataDetail {
  title: string
  artist: string
  album: string
  duration: number
  /** ID3/Vorbis BPM tag if present */
  bpm: number | null
  /** ID3/Vorbis genre tags if present */
  genre: string[]
  /** Embedded cover art DataURL (e.g. data:image/jpeg;base64,...) */
  coverDataUrl: string | null
  /** Sibling .lrc raw content if present */
  localLrc: string | null
  /** Embedded audio tag lyrics (ID3 USLT/SYLT, Vorbis LYRICS, MP4 ©lyr) if present */
  embeddedLyrics: string | null
}

export interface ResolveLyricsRequest {
  trackId: string
  filePath: string
  fileName: string
  title: string
  artist: string
  album: string
  duration: number
  localLrc?: string | null
  embeddedLyrics?: string | null
}

export interface ResolvedLyricsPayload {
  source: LyricsHitSource
  originSource: LyricsHitSource
  rawLyrics: string | null
  offsetSeconds: number
  manualInstrumental: boolean
  /** Per-track persisted swap preference between primary text and translation */
  swapBilingual: boolean
  cleanedTitle: string
  cleanedArtist: string
}

export interface LyricsSearchCandidate {
  id: string
  provider: 'lrclib' | 'netease'
  title: string
  artist: string
  album: string
  duration: number
  hasSyncedLyrics: boolean
  hasTranslation: boolean
  rawLyrics: string
  previewSnippet: string
}

export interface ManualLyricsSearchQuery {
  title: string
  artist: string
  duration: number
}

export interface ApplyManualLyricsPayload {
  trackId: string
  filePath: string
  title: string
  artist: string
  rawLyrics: string | null
  source: 'manual-bind' | 'manual-search' | 'manual-instrumental'
  manualInstrumental: boolean
  offsetSeconds?: number
}

export interface UpdateLyricsOffsetPayload {
  trackId: string
  filePath: string
  title: string
  artist: string
  offsetSeconds: number
}

export interface UpdateLyricsSwapPayload {
  trackId: string
  filePath: string
  title: string
  artist: string
  swapBilingual: boolean
}

export interface ScanFolderResult {
  canceled: boolean
  folderPath: string | null
  tracks: TrackItem[]
}

export interface ScanProgressPayload {
  scanned: number
  total: number
  currentFile: string
}

export interface PersistedAppConfig {
  version: 1
  folders: string[]
  playlist: TrackItem[]
  currentTrackPath: string | null
  playMode: PlayMode
  volume: number
  muted: boolean
  quietMode: boolean
  ambianceMode: AmbianceMode
  stageMode: StageMode
  waveColorPreset: WaveColorPreset
  waveLyricStyle: WaveLyricStyleMode
  bookmarksByTrack: Record<string, LyricBookmark[]>
  /** Saved screen coordinates for Mini Floating Capsule */
  miniWindowPos: WindowPoint | null
  /** Saved screen coordinates for Desktop Lyrics Window */
  desktopLyricsPos: WindowPoint | null
  /** Whether Desktop Lyrics was enabled */
  desktopLyricsOpen: boolean
  /** Whether Desktop Lyrics mouse click-through lock is enabled */
  desktopLyricsLocked: boolean
  /** Desktop Lyrics primary font size in px (22 - 44) */
  desktopLyricsFontSize: number
  /** Desktop Lyrics single-line vs dual-line (bilingual) toggle */
  desktopLyricsBilingual: boolean
  /** Global lyrics language display mode: 'bilingual' (default) | 'original-only' */
  lyricsDisplayMode: LyricsDisplayMode
  /** Procedural ambient soundscape preferences (Bamboo Rain / Vinyl Crackle) */
  ambientSound: AmbientSoundConfig
}

export interface AetherAPI {
  windowControls: {
    minimize: () => Promise<void>
    toggleMaximize: () => Promise<boolean>
    close: () => Promise<void>
    isMaximized: () => Promise<boolean>
    onMaximizedChange: (callback: (isMaximized: boolean) => void) => () => void
    toggleFullScreen: () => Promise<boolean>
    isFullScreen: () => Promise<boolean>
    onFullScreenChange: (callback: (isFullScreen: boolean) => void) => () => void
    isRenderActive: () => Promise<boolean>
    onRenderActiveChange: (callback: (active: boolean) => void) => () => void
  }
  systemMedia: {
    syncPlaybackState: (payload: TrayPlaybackSyncPayload) => void
    onExternalCommand: (callback: (command: ExternalPlayerCommand) => void) => () => void
  }
  companion: {
    /** Main window -> Main process -> Open companion windows */
    pushPlaybackSnapshot: (snapshot: CompanionPlaybackSnapshot) => void
    /** Companion windows pull latest cached snapshot immediately on mount */
    getPlaybackSnapshot: () => Promise<CompanionPlaybackSnapshot>
    /** Companion windows subscribe to live low-frequency playback snapshots */
    onPlaybackSnapshot: (callback: (snapshot: CompanionPlaybackSnapshot) => void) => () => void
    /** Companion windows send transport commands ('toggle-play' | 'prev' | 'next') to Main Window */
    sendPlayerCommand: (command: ExternalPlayerCommand) => void
    /** Query current companion windows visibility & lock state */
    getWindowsState: () => Promise<CompanionWindowsState>
    /** Subscribe to companion windows visibility & lock state changes */
    onWindowsStateChange: (callback: (state: CompanionWindowsState) => void) => () => void
    /** Switch from Main Window into Mini Capsule (hides Main Window -> hibernates WebGL) or exit Mini Mode */
    enterMiniMode: () => Promise<CompanionWindowsState>
    restoreMainFromMini: () => Promise<CompanionWindowsState>
    closeMiniMode: () => Promise<CompanionWindowsState>
    toggleMiniMode: () => Promise<CompanionWindowsState>
    /** Show / Hide Desktop Lyrics window */
    toggleDesktopLyrics: () => Promise<CompanionWindowsState>
    setDesktopLyricsOpen: (open: boolean) => Promise<CompanionWindowsState>
    /** Lock / Unlock Desktop Lyrics click-through (setIgnoreMouseEvents) */
    setDesktopLyricsLocked: (locked: boolean) => Promise<CompanionWindowsState>
    toggleDesktopLyricsLocked: () => Promise<CompanionWindowsState>
    /** Update Desktop Lyrics typography preferences (A-/A+ fontSize, single/dual line) */
    updateDesktopLyricsStyle: (patch: {
      fontSize?: number
      bilingual?: boolean
    }) => Promise<CompanionWindowsState>
    /** Smooth multi-DPI-safe custom pointer drag for transparent frameless companion windows */
    beginWindowDrag: () => void
    updateWindowDrag: () => void
    endWindowDrag: () => void
  }
  library: {
    selectAndScanFolder: () => Promise<ScanFolderResult>
    rescanFolders: (folders: string[]) => Promise<TrackItem[]>
    parseTrackMetadata: (filePath: string) => Promise<TrackMetadataDetail>
    resolveTrackLyrics: (req: ResolveLyricsRequest) => Promise<ResolvedLyricsPayload>
    searchLyricsCandidates: (query: ManualLyricsSearchQuery) => Promise<LyricsSearchCandidate[]>
    applyManualLyrics: (payload: ApplyManualLyricsPayload) => Promise<ResolvedLyricsPayload>
    importLocalLrcDialog: (trackInfo: {
      trackId: string
      filePath: string
      title: string
      artist: string
    }) => Promise<{ canceled: boolean; resolved: ResolvedLyricsPayload | null }>
    bindDroppedLrcBytes: (payload: {
      trackId: string
      filePath: string
      title: string
      artist: string
      bytes: Uint8Array
    }) => Promise<ResolvedLyricsPayload | null>
    updateLyricsOffset: (payload: UpdateLyricsOffsetPayload) => Promise<number>
    updateLyricsSwapBilingual: (payload: UpdateLyricsSwapPayload) => Promise<boolean>
    saveLyricCardPng: (payload: SaveLyricCardPayload) => Promise<SaveLyricCardResult>
    resolveTrackCover: (req: ResolveCoverRequest) => Promise<ResolvedCoverPayload>
    replaceCoverDialog: (
      filePath: string
    ) => Promise<{ canceled: boolean; resolved: ResolvedCoverPayload | null }>
    bindDroppedCoverBytes: (payload: {
      filePath: string
      bytes: Uint8Array
    }) => Promise<ResolvedCoverPayload | null>
    getFilePath: (file: File) => string
    consumeLaunchAudioFiles: () => Promise<string[]>
    onLaunchAudioFiles: (callback: (filePaths: string[]) => void) => () => void
    onScanProgress: (callback: (progress: ScanProgressPayload) => void) => () => void
  }
  config: {
    load: () => Promise<PersistedAppConfig>
    save: (partial: Partial<PersistedAppConfig>) => Promise<PersistedAppConfig>
  }
}
