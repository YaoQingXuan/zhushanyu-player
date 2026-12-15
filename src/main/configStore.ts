import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import type {
  AmbianceMode,
  AmbientSoundConfig,
  LyricBookmark,
  LyricsDisplayMode,
  PersistedAppConfig,
  StageMode,
  WaveColorPreset,
  WaveLyricStyleMode,
  WindowPoint
} from '../shared/types'

const DEFAULT_CONFIG: PersistedAppConfig = {
  version: 1,
  folders: [],
  playlist: [],
  currentTrackPath: null,
  playMode: 'sequence',
  volume: 0.8,
  muted: false,
  quietMode: false,
  ambianceMode: 'fluid',
  stageMode: 'wave',
  waveColorPreset: 'mist-blue',
  waveLyricStyle: 'auto',
  bookmarksByTrack: {},
  miniWindowPos: null,
  desktopLyricsPos: null,
  desktopLyricsOpen: false,
  desktopLyricsLocked: false,
  desktopLyricsFontSize: 30,
  desktopLyricsBilingual: true,
  lyricsDisplayMode: 'bilingual',
  ambientSound: {
    rainEnabled: false,
    rainVolume: 0.38,
    vinylEnabled: false,
    vinylVolume: 0.24,
    syncWithMusic: true
  }
}

let cachedConfig: PersistedAppConfig | null = null
let writeChain: Promise<void> = Promise.resolve()

function getConfigFilePath(): string {
  return path.join(app.getPath('userData'), 'aether-player-config.json')
}

let legacyMigrationChecked = false

/**
 * Losslessly migrates legacy Aether Player config, playlist, lyric bookmarks,
 * and lyrics-cache from previous userData directories (`aether-player`, `Aether Player`)
 * when the current 竹山雨 userData directory has no config or empty playlist yet.
 */
export async function migrateLegacyUserDataIfNeeded(): Promise<void> {
  if (legacyMigrationChecked) return
  legacyMigrationChecked = true

  try {
    const currentUserData = app.getPath('userData')
    const appDataRoot = path.dirname(currentUserData)
    const currentConfigPath = getConfigFilePath()

    let currentHasPlaylist = false
    if (fs.existsSync(currentConfigPath)) {
      try {
        const rawCurr = await fs.promises.readFile(currentConfigPath, 'utf-8')
        const parsedCurr = JSON.parse(rawCurr) as Partial<PersistedAppConfig>
        if (
          (Array.isArray(parsedCurr.playlist) && parsedCurr.playlist.length > 0) ||
          (Array.isArray(parsedCurr.folders) && parsedCurr.folders.length > 0)
        ) {
          currentHasPlaylist = true
        }
      } catch {
        // treat unreadable config as empty
      }
    }

    const legacyDirNames = ['aether-player', 'Aether Player']
    for (const dirName of legacyDirNames) {
      const legacyDir = path.join(appDataRoot, dirName)
      if (path.resolve(legacyDir) === path.resolve(currentUserData)) continue
      if (!fs.existsSync(legacyDir)) continue

      const legacyConfigPath = path.join(legacyDir, 'aether-player-config.json')
      if (!currentHasPlaylist && fs.existsSync(legacyConfigPath)) {
        await fs.promises.mkdir(currentUserData, { recursive: true })
        await fs.promises.copyFile(legacyConfigPath, currentConfigPath)
        currentHasPlaylist = true
        console.log(`[Migration] Migrated config & playlist from ${legacyDir} -> ${currentUserData}`)
      }

      const legacyCacheDir = path.join(legacyDir, 'lyrics-cache')
      const currentCacheDir = path.join(currentUserData, 'lyrics-cache')
      if (fs.existsSync(legacyCacheDir)) {
        await fs.promises.mkdir(currentCacheDir, { recursive: true })
        const files = await fs.promises.readdir(legacyCacheDir)
        let copiedCount = 0
        for (const file of files) {
          if (!file.endsWith('.json')) continue
          const srcFile = path.join(legacyCacheDir, file)
          const dstFile = path.join(currentCacheDir, file)
          if (!fs.existsSync(dstFile)) {
            await fs.promises.copyFile(srcFile, dstFile)
            copiedCount++
          }
        }
        if (copiedCount > 0) {
          console.log(`[Migration] Migrated ${copiedCount} lyrics-cache files from ${legacyDir}`)
        }
      }
    }
  } catch (err) {
    console.warn('[Migration] Legacy userData migration skipped due to error:', err)
  }
}

function sanitizeAmbianceMode(val: unknown): AmbianceMode {
  if (val === 'midnight' || val === 'stardust' || val === 'fluid') {
    return val
  }
  return 'fluid'
}

function sanitizeStageMode(val: unknown): StageMode {
  if (val === 'wave' || val === 'split') {
    return val
  }
  return 'wave'
}

function sanitizeWaveColorPreset(val: unknown): WaveColorPreset {
  if (
    val === 'mist-blue' ||
    val === 'quiet-teal' ||
    val === 'twilight-rose' ||
    val === 'deep-ocean' ||
    val === 'cover-morandi'
  ) {
    return val
  }
  return 'mist-blue'
}

function sanitizeWaveLyricStyle(val: unknown): WaveLyricStyleMode {
  if (
    val === 'auto' ||
    val === 'kinetic-ripple' ||
    val === 'editorial-cinema' ||
    val === 'depth-horizon' ||
    val === 'vertical-poetic' ||
    val === 'swiss-editorial' ||
    val === 'phantom-echo' ||
    val === 'canvas-drift' ||
    val === 'kinetic-focal'
  ) {
    return val
  }
  return 'auto'
}

function sanitizeWindowPoint(raw: unknown): WindowPoint | null {
  if (!raw || typeof raw !== 'object') return null
  const candidate = raw as { x?: unknown; y?: unknown }
  if (
    typeof candidate.x === 'number' &&
    Number.isFinite(candidate.x) &&
    typeof candidate.y === 'number' &&
    Number.isFinite(candidate.y)
  ) {
    return {
      x: Math.round(candidate.x),
      y: Math.round(candidate.y)
    }
  }
  return null
}

function sanitizeAmbientSound(raw: unknown): AmbientSoundConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Partial<AmbientSoundConfig>) : {}
  return {
    rainEnabled: Boolean(obj.rainEnabled),
    rainVolume:
      typeof obj.rainVolume === 'number' && Number.isFinite(obj.rainVolume)
        ? Math.min(1, Math.max(0, obj.rainVolume))
        : 0.38,
    vinylEnabled: Boolean(obj.vinylEnabled),
    vinylVolume:
      typeof obj.vinylVolume === 'number' && Number.isFinite(obj.vinylVolume)
        ? Math.min(1, Math.max(0, obj.vinylVolume))
        : 0.24,
    syncWithMusic: typeof obj.syncWithMusic === 'boolean' ? obj.syncWithMusic : true
  }
}

function sanitizeDesktopLyricsFontSize(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.min(44, Math.max(22, Math.round(raw)))
  }
  return 30
}

function sanitizeBookmarks(raw: unknown): Record<string, LyricBookmark[]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const result: Record<string, LyricBookmark[]> = {}
  for (const [trackId, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue
    const valid = list
      .filter(
        (b): b is LyricBookmark =>
          Boolean(
            b &&
              typeof b === 'object' &&
              typeof (b as LyricBookmark).time === 'number' &&
              Number.isFinite((b as LyricBookmark).time) &&
              typeof (b as LyricBookmark).text === 'string'
          )
      )
      .map((b) => ({
        time: b.time,
        text: b.text,
        ...(b.translation ? { translation: b.translation } : {}),
        createdAt: typeof b.createdAt === 'number' ? b.createdAt : Date.now()
      }))
    if (valid.length > 0) {
      result[trackId] = valid
    }
  }
  return result
}

export async function loadAppConfig(): Promise<PersistedAppConfig> {
  if (cachedConfig) {
    return cachedConfig
  }

  await migrateLegacyUserDataIfNeeded()

  const configPath = getConfigFilePath()
  try {
    const raw = await fs.promises.readFile(configPath, 'utf-8')
    const parsed = JSON.parse(raw) as Partial<PersistedAppConfig>

    const existingPlaylist = Array.isArray(parsed.playlist)
      ? parsed.playlist.filter((item) => {
          try {
            return Boolean(item?.filePath && fs.existsSync(item.filePath))
          } catch {
            return false
          }
        })
      : []

    const validFolders = Array.isArray(parsed.folders)
      ? parsed.folders.filter((dir) => {
          try {
            return Boolean(dir && fs.existsSync(dir))
          } catch {
            return false
          }
        })
      : []

    cachedConfig = {
      version: 1,
      folders: validFolders,
      playlist: existingPlaylist,
      currentTrackPath:
        typeof parsed.currentTrackPath === 'string' && fs.existsSync(parsed.currentTrackPath)
          ? parsed.currentTrackPath
          : existingPlaylist[0]?.filePath ?? null,
      playMode:
        parsed.playMode === 'loop' || parsed.playMode === 'shuffle' || parsed.playMode === 'sequence'
          ? parsed.playMode
          : 'sequence',
      volume:
        typeof parsed.volume === 'number' && Number.isFinite(parsed.volume)
          ? Math.min(1, Math.max(0, parsed.volume))
          : 0.8,
      muted: Boolean(parsed.muted),
      quietMode: Boolean(parsed.quietMode),
      ambianceMode: sanitizeAmbianceMode(parsed.ambianceMode),
      stageMode: sanitizeStageMode(parsed.stageMode),
      waveColorPreset: sanitizeWaveColorPreset(parsed.waveColorPreset),
      waveLyricStyle: sanitizeWaveLyricStyle(parsed.waveLyricStyle),
      bookmarksByTrack: sanitizeBookmarks(parsed.bookmarksByTrack),
      miniWindowPos: sanitizeWindowPoint(parsed.miniWindowPos),
      desktopLyricsPos: sanitizeWindowPoint(parsed.desktopLyricsPos),
      desktopLyricsOpen: Boolean(parsed.desktopLyricsOpen),
      desktopLyricsLocked: Boolean(parsed.desktopLyricsLocked),
      desktopLyricsFontSize: sanitizeDesktopLyricsFontSize(parsed.desktopLyricsFontSize),
      desktopLyricsBilingual:
        typeof parsed.desktopLyricsBilingual === 'boolean' ? parsed.desktopLyricsBilingual : true,
      lyricsDisplayMode:
        parsed.lyricsDisplayMode === 'original-only' ? 'original-only' : 'bilingual',
      ambientSound: sanitizeAmbientSound(parsed.ambientSound)
    }

    return cachedConfig
  } catch {
    cachedConfig = { ...DEFAULT_CONFIG }
    return cachedConfig
  }
}

export async function saveAppConfig(
  partial: Partial<PersistedAppConfig>
): Promise<PersistedAppConfig> {
  const current = await loadAppConfig()
  const updated: PersistedAppConfig = {
    ...current,
    ...partial,
    version: 1
  }
  cachedConfig = updated

  const configPath = getConfigFilePath()
  const tempPath = `${configPath}.tmp`
  const serialized = JSON.stringify(updated, null, 2)

  writeChain = writeChain
    .then(async () => {
      await fs.promises.mkdir(path.dirname(configPath), { recursive: true })
      await fs.promises.writeFile(tempPath, serialized, 'utf-8')
      await fs.promises.rename(tempPath, configPath)
    })
    .catch((err) => {
      console.error('[ConfigStore] Failed to persist config:', err)
    })

  await writeChain
  return updated
}
