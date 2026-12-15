import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type {
  AetherAPI,
  ApplyManualLyricsPayload,
  CompanionPlaybackSnapshot,
  CompanionWindowsState,
  ExternalPlayerCommand,
  ManualLyricsSearchQuery,
  PersistedAppConfig,
  ResolveCoverRequest,
  ResolveLyricsRequest,
  SaveLyricCardPayload,
  ScanProgressPayload,
  TrayPlaybackSyncPayload,
  UpdateLyricsOffsetPayload,
  UpdateLyricsSwapPayload
} from '../shared/types'

const aetherAPI: AetherAPI = {
  windowControls: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('window:toggleMaximize'),
    close: () => ipcRenderer.invoke('window:close'),
    isMaximized: () => ipcRenderer.invoke('window:isMaximized'),
    onMaximizedChange: (callback: (isMaximized: boolean) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, maximized: boolean): void => {
        callback(maximized)
      }
      ipcRenderer.on('window:maximized-changed', listener)
      return () => {
        ipcRenderer.removeListener('window:maximized-changed', listener)
      }
    },
    toggleFullScreen: () => ipcRenderer.invoke('window:toggleFullScreen'),
    isFullScreen: () => ipcRenderer.invoke('window:isFullScreen'),
    onFullScreenChange: (callback: (isFullScreen: boolean) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, fullScreen: boolean): void => {
        callback(fullScreen)
      }
      ipcRenderer.on('window:fullscreen-changed', listener)
      return () => {
        ipcRenderer.removeListener('window:fullscreen-changed', listener)
      }
    },
    isRenderActive: () => ipcRenderer.invoke('window:isRenderActive'),
    onRenderActiveChange: (callback: (active: boolean) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, active: boolean): void => {
        callback(active)
      }
      ipcRenderer.on('window:render-active-changed', listener)
      return () => {
        ipcRenderer.removeListener('window:render-active-changed', listener)
      }
    }
  },
  systemMedia: {
    syncPlaybackState: (payload: TrayPlaybackSyncPayload) => {
      ipcRenderer.send('player:sync-state', payload)
    },
    onExternalCommand: (callback: (command: ExternalPlayerCommand) => void) => {
      const listener = (
        _event: Electron.IpcRendererEvent,
        command: ExternalPlayerCommand
      ): void => {
        callback(command)
      }
      ipcRenderer.on('player:external-command', listener)
      return () => {
        ipcRenderer.removeListener('player:external-command', listener)
      }
    }
  },
  companion: {
    pushPlaybackSnapshot: (snapshot: CompanionPlaybackSnapshot) => {
      ipcRenderer.send('companion:push-snapshot', snapshot)
    },
    getPlaybackSnapshot: () => ipcRenderer.invoke('companion:get-snapshot'),
    onPlaybackSnapshot: (callback: (snapshot: CompanionPlaybackSnapshot) => void) => {
      const listener = (
        _event: Electron.IpcRendererEvent,
        snapshot: CompanionPlaybackSnapshot
      ): void => {
        callback(snapshot)
      }
      ipcRenderer.on('companion:snapshot-updated', listener)
      return () => {
        ipcRenderer.removeListener('companion:snapshot-updated', listener)
      }
    },
    sendPlayerCommand: (command: ExternalPlayerCommand) => {
      ipcRenderer.send('companion:player-command', command)
    },
    getWindowsState: () => ipcRenderer.invoke('companion:get-windows-state'),
    onWindowsStateChange: (callback: (state: CompanionWindowsState) => void) => {
      const listener = (
        _event: Electron.IpcRendererEvent,
        state: CompanionWindowsState
      ): void => {
        callback(state)
      }
      ipcRenderer.on('companion:windows-state-changed', listener)
      return () => {
        ipcRenderer.removeListener('companion:windows-state-changed', listener)
      }
    },
    enterMiniMode: () => ipcRenderer.invoke('companion:enter-mini'),
    restoreMainFromMini: () => ipcRenderer.invoke('companion:restore-main'),
    closeMiniMode: () => ipcRenderer.invoke('companion:close-mini'),
    toggleMiniMode: () => ipcRenderer.invoke('companion:toggle-mini'),
    toggleDesktopLyrics: () => ipcRenderer.invoke('companion:toggle-desktop-lyrics'),
    setDesktopLyricsOpen: (open: boolean) =>
      ipcRenderer.invoke('companion:set-desktop-lyrics-open', open),
    setDesktopLyricsLocked: (locked: boolean) =>
      ipcRenderer.invoke('companion:set-desktop-lyrics-locked', locked),
    toggleDesktopLyricsLocked: () =>
      ipcRenderer.invoke('companion:toggle-desktop-lyrics-locked'),
    updateDesktopLyricsStyle: (patch) =>
      ipcRenderer.invoke('companion:update-desktop-lyrics-style', patch),
    beginWindowDrag: () => {
      ipcRenderer.send('companion:drag-begin')
    },
    updateWindowDrag: () => {
      ipcRenderer.send('companion:drag-update')
    },
    endWindowDrag: () => {
      ipcRenderer.send('companion:drag-end')
    }
  },
  library: {
    selectAndScanFolder: () => ipcRenderer.invoke('library:selectAndScanFolder'),
    rescanFolders: (folders: string[]) => ipcRenderer.invoke('library:rescanFolders', folders),
    parseTrackMetadata: (filePath: string) =>
      ipcRenderer.invoke('library:parseTrackMetadata', filePath),
    resolveTrackLyrics: (req: ResolveLyricsRequest) =>
      ipcRenderer.invoke('library:resolveTrackLyrics', req),
    searchLyricsCandidates: (query: ManualLyricsSearchQuery) =>
      ipcRenderer.invoke('library:searchLyricsCandidates', query),
    applyManualLyrics: (payload: ApplyManualLyricsPayload) =>
      ipcRenderer.invoke('library:applyManualLyrics', payload),
    importLocalLrcDialog: (trackInfo) =>
      ipcRenderer.invoke('library:importLocalLrcDialog', trackInfo),
    bindDroppedLrcBytes: (payload) =>
      ipcRenderer.invoke('library:bindDroppedLrcBytes', payload),
    updateLyricsOffset: (payload: UpdateLyricsOffsetPayload) =>
      ipcRenderer.invoke('library:updateLyricsOffset', payload),
    updateLyricsSwapBilingual: (payload: UpdateLyricsSwapPayload) =>
      ipcRenderer.invoke('library:updateLyricsSwapBilingual', payload),
    saveLyricCardPng: (payload: SaveLyricCardPayload) =>
      ipcRenderer.invoke('library:saveLyricCardPng', payload),
    resolveTrackCover: (req: ResolveCoverRequest) =>
      ipcRenderer.invoke('library:resolveTrackCover', req),
    replaceCoverDialog: (filePath: string) =>
      ipcRenderer.invoke('library:replaceCoverDialog', filePath),
    bindDroppedCoverBytes: (payload: { filePath: string; bytes: Uint8Array }) =>
      ipcRenderer.invoke('library:bindDroppedCoverBytes', payload),
    getFilePath: (file: File) => {
      try {
        return webUtils.getPathForFile(file)
      } catch {
        return ''
      }
    },
    consumeLaunchAudioFiles: () => ipcRenderer.invoke('library:consumeLaunchAudioFiles'),
    onLaunchAudioFiles: (callback: (filePaths: string[]) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, filePaths: string[]): void => {
        callback(filePaths)
      }
      ipcRenderer.on('library:launch-audio-files', listener)
      return () => {
        ipcRenderer.removeListener('library:launch-audio-files', listener)
      }
    },
    onScanProgress: (callback: (progress: ScanProgressPayload) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, progress: ScanProgressPayload): void => {
        callback(progress)
      }
      ipcRenderer.on('library:scan-progress', listener)
      return () => {
        ipcRenderer.removeListener('library:scan-progress', listener)
      }
    }
  },
  config: {
    load: () => ipcRenderer.invoke('config:load'),
    save: (partial: Partial<PersistedAppConfig>) => ipcRenderer.invoke('config:save', partial)
  }
}

contextBridge.exposeInMainWorld('aetherAPI', aetherAPI)
