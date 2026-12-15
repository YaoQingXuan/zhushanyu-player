import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  shell,
  Tray
} from 'electron'
import type {
  ApplyManualLyricsPayload,
  CompanionPlaybackSnapshot,
  CompanionWindowsState,
  ExternalPlayerCommand,
  ManualLyricsSearchQuery,
  PersistedAppConfig,
  ResolveCoverRequest,
  ResolveLyricsRequest,
  SaveLyricCardPayload,
  SaveLyricCardResult,
  ScanFolderResult,
  TrayPlaybackSyncPayload,
  UpdateLyricsOffsetPayload,
  UpdateLyricsSwapPayload,
  WindowPoint
} from '../shared/types'
import { loadAppConfig, saveAppConfig } from './configStore'
import {
  decodeLrcBufferWithFallback,
  resolveTrackLyrics4Tier,
  saveManualLyricsOverride,
  saveTrackLyricsOffset,
  saveTrackLyricsSwapBilingual,
  searchManualLyricsCandidates
} from './lyricsEngine'
import { parseAudioTrackDetail, scanFoldersForTracks } from './metadata'
import {
  resolveTrackCover4Tier,
  saveManualCoverBytes
} from './coverEngine'
import { registerLocalAudioScheme, setupLocalAudioProtocolHandler, setupLocalCoverProtocolHandler } from './protocol'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const MINI_WINDOW_WIDTH = 360
const MINI_WINDOW_HEIGHT = 64
const DESKTOP_LYRICS_WIDTH = 760
const DESKTOP_LYRICS_HEIGHT = 135

// 1. Must register custom scheme privileges BEFORE app.whenReady()
registerLocalAudioScheme()

if (process.platform === 'win32') {
  app.setAppUserModelId('com.zhushanyu.player')
}

let mainWindow: BrowserWindow | null = null
let miniWindow: BrowserWindow | null = null
let desktopLyricsWindow: BrowserWindow | null = null
let appTray: Tray | null = null
let isQuitting = false

let companionState: CompanionWindowsState = {
  miniModeActive: false,
  desktopLyricsOpen: false,
  desktopLyricsLocked: false,
  desktopLyricsFontSize: 30,
  desktopLyricsBilingual: true
}

let latestPlaybackSnapshot: CompanionPlaybackSnapshot = {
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

let trayPlaybackState: TrayPlaybackSyncPayload = {
  title: null,
  artist: null,
  isPlaying: false
}

const activeWindowDrags = new Map<
  number,
  {
    startCursor: Electron.Point
    startBounds: Electron.Rectangle
  }
>()

let miniMoveSaveTimer: NodeJS.Timeout | null = null
let lyricsMoveSaveTimer: NodeJS.Timeout | null = null

function resolveBuildAssetPath(fileName: string): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, fileName)
  }
  return path.join(app.getAppPath(), 'build', fileName)
}

function getPreloadScriptPath(): string {
  return path.join(__dirname, '../preload/index.cjs')
}

/**
 * Hash-routed multi-view loader:
 * Compatible with BOTH dev server (http://localhost:5173/#/xxx)
 * and packaged production build (file://.../index.html#/xxx) with zero 404.
 */
function loadRendererHashRoute(
  win: BrowserWindow,
  hashRoute: '/' | '/mini' | '/desktop-lyrics'
): void {
  const rendererUrl = process.env['ELECTRON_RENDERER_URL']
  if (rendererUrl) {
    const normalizedBase = rendererUrl.replace(/\/$/, '')
    void win.loadURL(`${normalizedBase}/#${hashRoute}`)
  } else {
    void win.loadFile(path.join(__dirname, '../renderer/index.html'), {
      hash: hashRoute
    })
  }
}

/**
 * Multi-Display Coordinate Safety Guard:
 * Checks whether a saved window rectangle still lies meaningfully inside at least one
 * currently connected display's workArea (preventing off-screen ghost windows after unplugging an external monitor).
 */
function resolveSafeWindowPosition(
  saved: WindowPoint | null,
  width: number,
  height: number,
  fallbackBuilder: (primaryWorkArea: Electron.Rectangle) => WindowPoint
): WindowPoint {
  const displays = screen.getAllDisplays()
  const primaryWorkArea = screen.getPrimaryDisplay().workArea

  if (!saved || displays.length === 0) {
    return fallbackBuilder(primaryWorkArea)
  }

  const minVisibleW = Math.min(width, Math.max(80, Math.round(width * 0.45)))
  const minVisibleH = Math.min(height, Math.max(36, Math.round(height * 0.6)))

  for (const d of displays) {
    const wa = d.workArea
    const overlapLeft = Math.max(saved.x, wa.x)
    const overlapTop = Math.max(saved.y, wa.y)
    const overlapRight = Math.min(saved.x + width, wa.x + wa.width)
    const overlapBottom = Math.min(saved.y + height, wa.y + wa.height)

    const overlapW = overlapRight - overlapLeft
    const overlapH = overlapBottom - overlapTop

    if (overlapW >= minVisibleW && overlapH >= minVisibleH) {
      // Clamp cleanly so the companion window doesn't straddle off the display edge
      return {
        x: Math.min(wa.x + wa.width - width, Math.max(wa.x, saved.x)),
        y: Math.min(wa.y + wa.height - height, Math.max(wa.y, saved.y))
      }
    }
  }

  return fallbackBuilder(primaryWorkArea)
}

function defaultMiniWindowPosition(wa: Electron.Rectangle): WindowPoint {
  return {
    x: wa.x + wa.width - MINI_WINDOW_WIDTH - 28,
    y: wa.y + 36
  }
}

function defaultDesktopLyricsPosition(wa: Electron.Rectangle): WindowPoint {
  return {
    x: wa.x + Math.round((wa.width - DESKTOP_LYRICS_WIDTH) / 2),
    y: wa.y + wa.height - DESKTOP_LYRICS_HEIGHT - 36
  }
}

function emitRenderActiveState(win: BrowserWindow | null, active: boolean): void {
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
    win.webContents.send('window:render-active-changed', active)
  }
}

function broadcastCompanionWindowsState(): void {
  const snapshot: CompanionWindowsState = { ...companionState }
  for (const win of [mainWindow, miniWindow, desktopLyricsWindow]) {
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send('companion:windows-state-changed', snapshot)
    }
  }
  rebuildTrayContextMenu()
}

function broadcastPlaybackSnapshotToCompanions(): void {
  for (const win of [miniWindow, desktopLyricsWindow]) {
    if (win && !win.isDestroyed() && win.isVisible() && !win.webContents.isDestroyed()) {
      win.webContents.send('companion:snapshot-updated', latestPlaybackSnapshot)
    }
  }
}

function dispatchExternalPlayerCommand(command: ExternalPlayerCommand): void {
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send('player:external-command', command)
  }
}

export function restoreAndFocusMainWindow(): CompanionWindowsState {
  // Seamlessly exit Mini Capsule mode when restoring Main Window
  if (companionState.miniModeActive) {
    companionState.miniModeActive = false
    if (miniWindow && !miniWindow.isDestroyed() && miniWindow.isVisible()) {
      miniWindow.hide()
    }
  }

  if (mainWindow && !mainWindow.isDestroyed()) {
    if (!mainWindow.isVisible()) {
      mainWindow.show()
    }
    if (mainWindow.isMinimized()) {
      mainWindow.restore()
    }
    mainWindow.setAlwaysOnTop(true)
    mainWindow.focus()
    mainWindow.setAlwaysOnTop(false)
    emitRenderActiveState(mainWindow, true)
  }

  broadcastCompanionWindowsState()
  return { ...companionState }
}

function persistWindowPositionDebounced(kind: 'mini' | 'lyrics', win: BrowserWindow): void {
  if (win.isDestroyed()) return
  const bounds = win.getBounds()
  const pos: WindowPoint = { x: Math.round(bounds.x), y: Math.round(bounds.y) }

  if (kind === 'mini') {
    if (miniMoveSaveTimer) clearTimeout(miniMoveSaveTimer)
    miniMoveSaveTimer = setTimeout(() => {
      void saveAppConfig({ miniWindowPos: pos })
    }, 260)
  } else {
    if (lyricsMoveSaveTimer) clearTimeout(lyricsMoveSaveTimer)
    lyricsMoveSaveTimer = setTimeout(() => {
      void saveAppConfig({ desktopLyricsPos: pos })
    }, 260)
  }
}

function ensureMiniWindow(savedPos: WindowPoint | null): BrowserWindow {
  const safePos = resolveSafeWindowPosition(
    savedPos,
    MINI_WINDOW_WIDTH,
    MINI_WINDOW_HEIGHT,
    defaultMiniWindowPosition
  )

  if (miniWindow && !miniWindow.isDestroyed()) {
    miniWindow.setBounds({
      x: safePos.x,
      y: safePos.y,
      width: MINI_WINDOW_WIDTH,
      height: MINI_WINDOW_HEIGHT
    })
    return miniWindow
  }

  const win = new BrowserWindow({
    x: safePos.x,
    y: safePos.y,
    width: MINI_WINDOW_WIDTH,
    height: MINI_WINDOW_HEIGHT,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    hasShadow: false,
    show: false,
    title: '竹山雨 · 迷你胶囊',
    webPreferences: {
      preload: getPreloadScriptPath(),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true
    }
  })

  win.setAlwaysOnTop(true, 'floating')

  win.on('moved', () => {
    persistWindowPositionDebounced('mini', win)
  })

  win.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault()
      companionState.miniModeActive = false
      win.hide()
      broadcastCompanionWindowsState()
    }
  })

  win.on('closed', () => {
    miniWindow = null
  })

  loadRendererHashRoute(win, '/mini')
  miniWindow = win
  return win
}

function applyDesktopLyricsMouseThrough(win: BrowserWindow, locked: boolean): void {
  if (win.isDestroyed()) return
  if (locked) {
    // Pure OS-level click & wheel pass-through (zero underlying software interference)
    win.setIgnoreMouseEvents(true)
  } else {
    win.setIgnoreMouseEvents(false)
  }
  win.setAlwaysOnTop(true, 'screen-saver')
}

function ensureDesktopLyricsWindow(savedPos: WindowPoint | null): BrowserWindow {
  const safePos = resolveSafeWindowPosition(
    savedPos,
    DESKTOP_LYRICS_WIDTH,
    DESKTOP_LYRICS_HEIGHT,
    defaultDesktopLyricsPosition
  )

  if (desktopLyricsWindow && !desktopLyricsWindow.isDestroyed()) {
    desktopLyricsWindow.setBounds({
      x: safePos.x,
      y: safePos.y,
      width: DESKTOP_LYRICS_WIDTH,
      height: DESKTOP_LYRICS_HEIGHT
    })
    applyDesktopLyricsMouseThrough(desktopLyricsWindow, companionState.desktopLyricsLocked)
    return desktopLyricsWindow
  }

  const win = new BrowserWindow({
    x: safePos.x,
    y: safePos.y,
    width: DESKTOP_LYRICS_WIDTH,
    height: DESKTOP_LYRICS_HEIGHT,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    hasShadow: false,
    show: false,
    title: '竹山雨 · 桌面歌词',
    webPreferences: {
      preload: getPreloadScriptPath(),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true
    }
  })

  win.setAlwaysOnTop(true, 'screen-saver')
  applyDesktopLyricsMouseThrough(win, companionState.desktopLyricsLocked)

  win.on('moved', () => {
    persistWindowPositionDebounced('lyrics', win)
  })

  win.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault()
      companionState.desktopLyricsOpen = false
      win.hide()
      void saveAppConfig({ desktopLyricsOpen: false })
      broadcastCompanionWindowsState()
    }
  })

  win.on('closed', () => {
    desktopLyricsWindow = null
  })

  loadRendererHashRoute(win, '/desktop-lyrics')
  desktopLyricsWindow = win
  return win
}

async function enterMiniCapsuleMode(): Promise<CompanionWindowsState> {
  const cfg = await loadAppConfig()
  const mini = ensureMiniWindow(cfg.miniWindowPos)

  // Hide Main Window first and immediately trigger RenderGate zero-GPU WebGL hibernation
  if (mainWindow && !mainWindow.isDestroyed()) {
    emitRenderActiveState(mainWindow, false)
    mainWindow.hide()
  }

  companionState.miniModeActive = true

  const showMini = (): void => {
    if (mini.isDestroyed()) return
    mini.show()
    mini.setAlwaysOnTop(true, 'floating')
    mini.focus()
    if (!mini.webContents.isDestroyed()) {
      mini.webContents.send('companion:snapshot-updated', latestPlaybackSnapshot)
      mini.webContents.send('companion:windows-state-changed', { ...companionState })
    }
  }

  if (mini.webContents.isLoading()) {
    mini.once('ready-to-show', showMini)
  } else {
    showMini()
  }

  broadcastCompanionWindowsState()
  return { ...companionState }
}

function closeMiniCapsuleOnly(): CompanionWindowsState {
  companionState.miniModeActive = false
  if (miniWindow && !miniWindow.isDestroyed() && miniWindow.isVisible()) {
    miniWindow.hide()
  }
  broadcastCompanionWindowsState()
  return { ...companionState }
}

async function toggleMiniCapsuleMode(): Promise<CompanionWindowsState> {
  if (companionState.miniModeActive) {
    return restoreAndFocusMainWindow()
  }
  return enterMiniCapsuleMode()
}

async function setDesktopLyricsVisibility(open: boolean): Promise<CompanionWindowsState> {
  companionState.desktopLyricsOpen = open
  await saveAppConfig({ desktopLyricsOpen: open })

  if (open) {
    const cfg = await loadAppConfig()
    const win = ensureDesktopLyricsWindow(cfg.desktopLyricsPos)
    const showLyrics = (): void => {
      if (win.isDestroyed()) return
      win.showInactive()
      applyDesktopLyricsMouseThrough(win, companionState.desktopLyricsLocked)
      if (!win.webContents.isDestroyed()) {
        win.webContents.send('companion:snapshot-updated', latestPlaybackSnapshot)
        win.webContents.send('companion:windows-state-changed', { ...companionState })
      }
    }
    if (win.webContents.isLoading()) {
      win.once('ready-to-show', showLyrics)
    } else {
      showLyrics()
    }
  } else if (desktopLyricsWindow && !desktopLyricsWindow.isDestroyed()) {
    desktopLyricsWindow.hide()
  }

  broadcastCompanionWindowsState()
  return { ...companionState }
}

async function setDesktopLyricsLockState(locked: boolean): Promise<CompanionWindowsState> {
  companionState.desktopLyricsLocked = locked
  await saveAppConfig({ desktopLyricsLocked: locked })

  if (desktopLyricsWindow && !desktopLyricsWindow.isDestroyed()) {
    applyDesktopLyricsMouseThrough(desktopLyricsWindow, locked)
  }

  broadcastCompanionWindowsState()
  return { ...companionState }
}

function truncateLabel(text: string, maxChars = 28): string {
  if (text.length <= maxChars) return text
  return `${text.slice(0, maxChars - 1)}…`
}

function formatTrayTrackHeader(state: TrayPlaybackSyncPayload): {
  menuLabel: string
  tooltip: string
} {
  if (!state.title) {
    return {
      menuLabel: '未播放曲目',
      tooltip: '竹山雨'
    }
  }
  const full = `${state.title} - ${state.artist || '未知歌手'}`
  return {
    menuLabel: truncateLabel(full, 28),
    tooltip: `竹山雨 · ${truncateLabel(full, 60)}`
  }
}

/**
 * Complete Zero-Residual Application Teardown:
 * Unregisters all global shortcuts and explicitly destroys Main, Mini Capsule,
 * Desktop Lyrics windows and System Tray so zero orphan processes remain in Task Manager.
 */
function quitApplicationCompletely(): void {
  isQuitting = true
  if (miniMoveSaveTimer) {
    clearTimeout(miniMoveSaveTimer)
    miniMoveSaveTimer = null
  }
  if (lyricsMoveSaveTimer) {
    clearTimeout(lyricsMoveSaveTimer)
    lyricsMoveSaveTimer = null
  }

  try {
    globalShortcut.unregisterAll()
  } catch {}

  for (const win of [miniWindow, desktopLyricsWindow, mainWindow]) {
    if (win && !win.isDestroyed()) {
      try {
        win.removeAllListeners('close')
        win.destroy()
      } catch {}
    }
  }
  miniWindow = null
  desktopLyricsWindow = null
  mainWindow = null

  if (appTray && !appTray.isDestroyed()) {
    try {
      appTray.destroy()
    } catch {}
    appTray = null
  }

  app.quit()
}

function rebuildTrayContextMenu(): void {
  if (!appTray || appTray.isDestroyed()) return

  const { menuLabel, tooltip } = formatTrayTrackHeader(trayPlaybackState)
  appTray.setToolTip(tooltip)

  const contextMenu = Menu.buildFromTemplate([
    {
      label: menuLabel,
      enabled: false
    },
    { type: 'separator' },
    {
      label: trayPlaybackState.isPlaying ? '暂停' : '播放',
      click: () => dispatchExternalPlayerCommand('toggle-play')
    },
    {
      label: '上一首',
      click: () => dispatchExternalPlayerCommand('prev')
    },
    {
      label: '下一首',
      click: () => dispatchExternalPlayerCommand('next')
    },
    { type: 'separator' },
    {
      label: companionState.miniModeActive ? '退出迷你胶囊模式' : '切换迷你胶囊模式',
      click: () => {
        void toggleMiniCapsuleMode()
      }
    },
    {
      label: companionState.desktopLyricsOpen ? '隐藏桌面歌词' : '显示桌面歌词',
      accelerator: 'CommandOrControl+Alt+D',
      click: () => {
        void setDesktopLyricsVisibility(!companionState.desktopLyricsOpen)
      }
    },
    {
      label: companionState.desktopLyricsLocked ? '解锁桌面歌词穿透' : '锁定桌面歌词穿透',
      accelerator: 'CommandOrControl+Alt+L',
      click: () => {
        void setDesktopLyricsLockState(!companionState.desktopLyricsLocked)
      }
    },
    { type: 'separator' },
    {
      label: '显示竹山雨',
      click: () => {
        restoreAndFocusMainWindow()
      }
    },
    {
      label: '彻底退出竹山雨',
      click: () => {
        quitApplicationCompletely()
      }
    }
  ])

  appTray.setContextMenu(contextMenu)
}

function createSystemTray(): void {
  if (appTray && !appTray.isDestroyed()) return

  const trayIconPath = resolveBuildAssetPath('tray.png')
  let icon = nativeImage.createFromPath(trayIconPath)
  if (icon.isEmpty()) {
    const fallbackIco = resolveBuildAssetPath('icon.ico')
    icon = nativeImage.createFromPath(fallbackIco)
  }

  appTray = new Tray(icon)
  appTray.on('click', () => {
    restoreAndFocusMainWindow()
  })
  appTray.on('double-click', () => {
    restoreAndFocusMainWindow()
  })

  rebuildTrayContextMenu()
}

function registerGlobalShortcuts(): void {
  const mediaBindings: [string, ExternalPlayerCommand][] = [
    ['MediaPlayPause', 'toggle-play'],
    ['MediaNextTrack', 'next'],
    ['MediaPreviousTrack', 'prev']
  ]

  for (const [accelerator, command] of mediaBindings) {
    try {
      globalShortcut.register(accelerator, () => {
        dispatchExternalPlayerCommand(command)
      })
    } catch (err) {
      console.warn(`[GlobalShortcut] Failed to register ${accelerator}:`, err)
    }
  }

  // Global Desktop Lyrics Toggle (Ctrl+Alt+D) & Click-Through Unlock/Lock (Ctrl+Alt+L)
  try {
    globalShortcut.register('CommandOrControl+Alt+D', () => {
      void setDesktopLyricsVisibility(!companionState.desktopLyricsOpen)
    })
  } catch (err) {
    console.warn('[GlobalShortcut] Failed to register CommandOrControl+Alt+D:', err)
  }

  try {
    globalShortcut.register('CommandOrControl+Alt+L', () => {
      void setDesktopLyricsLockState(!companionState.desktopLyricsLocked)
    })
  } catch (err) {
    console.warn('[GlobalShortcut] Failed to register CommandOrControl+Alt+L:', err)
  }
}

function createMainWindow(): BrowserWindow {
  const pngIconPath = resolveBuildAssetPath('icon.png')
  const icoIconPath = resolveBuildAssetPath('icon.ico')
  const windowIconPath = fs.existsSync(pngIconPath) ? pngIconPath : icoIconPath

  const win = new BrowserWindow({
    width: 1180,
    height: 740,
    minWidth: 960,
    minHeight: 620,
    frame: false,
    backgroundColor: '#0B0C10',
    show: false,
    autoHideMenuBar: true,
    title: '竹山雨',
    icon: fs.existsSync(windowIconPath) ? windowIconPath : undefined,
    webPreferences: {
      preload: getPreloadScriptPath(),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      // RenderGate deterministically halts 100% of WebGL/Canvas rAF loops when hidden;
      // disabling Chromium timer throttling keeps background audio & companion lyric cues exact.
      backgroundThrottling: false
    }
  })

  win.once('ready-to-show', () => {
    if (!companionState.miniModeActive) {
      win.show()
      emitRenderActiveState(win, true)
    }
  })

  win.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault()
      emitRenderActiveState(win, false)
      win.hide()
    }
  })

  win.on('maximize', () => {
    win.webContents.send('window:maximized-changed', true)
  })

  win.on('unmaximize', () => {
    win.webContents.send('window:maximized-changed', false)
  })

  win.on('enter-full-screen', () => {
    win.webContents.send('window:fullscreen-changed', true)
  })

  win.on('leave-full-screen', () => {
    win.webContents.send('window:fullscreen-changed', false)
  })

  win.on('minimize', () => {
    emitRenderActiveState(win, false)
  })

  win.on('restore', () => {
    emitRenderActiveState(win, true)
  })

  win.on('hide', () => {
    emitRenderActiveState(win, false)
  })

  win.on('show', () => {
    emitRenderActiveState(win, !win.isMinimized())
  })

  win.on('closed', () => {
    mainWindow = null
  })

  win.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  loadRendererHashRoute(win, '/')

  return win
}

function sanitizeFileName(raw: string): string {
  const cleaned = raw.replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_').trim()
  return cleaned || '竹山雨_歌词卡片.png'
}

function registerIpcHandlers(): void {
  // Window Controls & Visibility Gate
  ipcMain.handle('window:minimize', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (win) {
      emitRenderActiveState(win, false)
      win.minimize()
    }
  })

  ipcMain.handle('window:toggleMaximize', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) return false
    if (win.isMaximized()) {
      win.unmaximize()
      return false
    }
    win.maximize()
    return true
  })

  ipcMain.handle('window:close', (event) => {
    BrowserWindow.fromWebContents(event.sender)?.close()
  })

  ipcMain.handle('window:isMaximized', (event) => {
    return BrowserWindow.fromWebContents(event.sender)?.isMaximized() ?? false
  })

  ipcMain.handle('window:toggleFullScreen', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win || win.isDestroyed()) return false
    const next = !win.isFullScreen()
    win.setFullScreen(next)
    return next
  })

  ipcMain.handle('window:isFullScreen', (event) => {
    return BrowserWindow.fromWebContents(event.sender)?.isFullScreen() ?? false
  })

  ipcMain.handle('window:isRenderActive', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win || win.isDestroyed()) return false
    return win.isVisible() && !win.isMinimized()
  })

  ipcMain.on('player:sync-state', (_event, payload: TrayPlaybackSyncPayload) => {
    if (!payload || typeof payload !== 'object') return
    trayPlaybackState = {
      title: payload.title ?? null,
      artist: payload.artist ?? null,
      isPlaying: Boolean(payload.isPlaying)
    }
    rebuildTrayContextMenu()
  })

  // Companion Windows: Low-frequency Snapshot Broadcast & Lifecycle
  ipcMain.on('companion:push-snapshot', (_event, snapshot: CompanionPlaybackSnapshot) => {
    if (!snapshot || typeof snapshot !== 'object') return
    latestPlaybackSnapshot = snapshot
    broadcastPlaybackSnapshotToCompanions()
  })

  ipcMain.handle('companion:get-snapshot', () => {
    return latestPlaybackSnapshot
  })

  ipcMain.on('companion:player-command', (_event, command: ExternalPlayerCommand) => {
    if (command === 'toggle-play' || command === 'prev' || command === 'next') {
      dispatchExternalPlayerCommand(command)
    }
  })

  ipcMain.handle('companion:get-windows-state', () => {
    return { ...companionState }
  })

  ipcMain.handle('companion:enter-mini', () => {
    return enterMiniCapsuleMode()
  })

  ipcMain.handle('companion:restore-main', () => {
    return restoreAndFocusMainWindow()
  })

  ipcMain.handle('companion:close-mini', () => {
    return closeMiniCapsuleOnly()
  })

  ipcMain.handle('companion:toggle-mini', () => {
    return toggleMiniCapsuleMode()
  })

  ipcMain.handle('companion:toggle-desktop-lyrics', () => {
    return setDesktopLyricsVisibility(!companionState.desktopLyricsOpen)
  })

  ipcMain.handle('companion:set-desktop-lyrics-open', (_event, open: boolean) => {
    return setDesktopLyricsVisibility(Boolean(open))
  })

  ipcMain.handle('companion:set-desktop-lyrics-locked', (_event, locked: boolean) => {
    return setDesktopLyricsLockState(Boolean(locked))
  })

  ipcMain.handle('companion:toggle-desktop-lyrics-locked', () => {
    return setDesktopLyricsLockState(!companionState.desktopLyricsLocked)
  })

  ipcMain.handle(
    'companion:update-desktop-lyrics-style',
    async (_event, patch: { fontSize?: number; bilingual?: boolean }) => {
      if (typeof patch?.fontSize === 'number' && Number.isFinite(patch.fontSize)) {
        companionState.desktopLyricsFontSize = Math.min(44, Math.max(22, Math.round(patch.fontSize)))
      }
      if (typeof patch?.bilingual === 'boolean') {
        companionState.desktopLyricsBilingual = patch.bilingual
      }
      await saveAppConfig({
        desktopLyricsFontSize: companionState.desktopLyricsFontSize,
        desktopLyricsBilingual: companionState.desktopLyricsBilingual
      })
      broadcastCompanionWindowsState()
      return { ...companionState }
    }
  )

  // Multi-DPI-Safe Frameless Companion Dragging
  ipcMain.on('companion:drag-begin', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win || win.isDestroyed()) return
    if (win === desktopLyricsWindow && companionState.desktopLyricsLocked) return
    activeWindowDrags.set(win.id, {
      startCursor: screen.getCursorScreenPoint(),
      startBounds: win.getBounds()
    })
  })

  ipcMain.on('companion:drag-update', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win || win.isDestroyed()) return
    const drag = activeWindowDrags.get(win.id)
    if (!drag) return

    const cursor = screen.getCursorScreenPoint()
    const nextX = Math.round(drag.startBounds.x + (cursor.x - drag.startCursor.x))
    const nextY = Math.round(drag.startBounds.y + (cursor.y - drag.startCursor.y))
    win.setBounds({
      x: nextX,
      y: nextY,
      width: drag.startBounds.width,
      height: drag.startBounds.height
    })
  })

  ipcMain.on('companion:drag-end', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win || win.isDestroyed()) return
    activeWindowDrags.delete(win.id)
    if (win === miniWindow) {
      persistWindowPositionDebounced('mini', win)
    } else if (win === desktopLyricsWindow) {
      persistWindowPositionDebounced('lyrics', win)
    }
  })

  // Library & Metadata
  ipcMain.handle('library:selectAndScanFolder', async (event): Promise<ScanFolderResult> => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const result = win
      ? await dialog.showOpenDialog(win, {
          title: '选择本地音乐文件夹',
          properties: ['openDirectory']
        })
      : await dialog.showOpenDialog({
          title: '选择本地音乐文件夹',
          properties: ['openDirectory']
        })

    if (result.canceled || result.filePaths.length === 0) {
      return {
        canceled: true,
        folderPath: null,
        tracks: []
      }
    }

    const folderPath = path.normalize(result.filePaths[0])
    const tracks = await scanFoldersForTracks([folderPath], (progress) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send('library:scan-progress', progress)
      }
    })

    return {
      canceled: false,
      folderPath,
      tracks
    }
  })

  ipcMain.handle('library:rescanFolders', async (event, folders: string[]) => {
    if (!Array.isArray(folders) || folders.length === 0) return []
    return scanFoldersForTracks(folders, (progress) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send('library:scan-progress', progress)
      }
    })
  })

  ipcMain.handle('library:parseTrackMetadata', async (_event, filePath: string) => {
    return parseAudioTrackDetail(filePath)
  })

  // 4-Tier Lyrics Engine & Manual Overrides
  ipcMain.handle('library:resolveTrackLyrics', async (_event, req: ResolveLyricsRequest) => {
    return resolveTrackLyrics4Tier(req)
  })

  ipcMain.handle(
    'library:searchLyricsCandidates',
    async (_event, query: ManualLyricsSearchQuery) => {
      return searchManualLyricsCandidates(query)
    }
  )

  ipcMain.handle('library:applyManualLyrics', async (_event, payload: ApplyManualLyricsPayload) => {
    return saveManualLyricsOverride(payload)
  })

  ipcMain.handle(
    'library:importLocalLrcDialog',
    async (
      event,
      trackInfo: { trackId: string; filePath: string; title: string; artist: string }
    ) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      const dialogOpts: Electron.OpenDialogOptions = {
        title: '导入本地 .lrc 歌词文件',
        defaultPath: trackInfo.filePath ? path.dirname(trackInfo.filePath) : undefined,
        properties: ['openFile'],
        filters: [{ name: 'LRC 歌词文件', extensions: ['lrc', 'txt'] }]
      }

      const openRes = win
        ? await dialog.showOpenDialog(win, dialogOpts)
        : await dialog.showOpenDialog(dialogOpts)

      if (openRes.canceled || openRes.filePaths.length === 0) {
        return { canceled: true, resolved: null }
      }

      const buf = await fs.promises.readFile(openRes.filePaths[0])
      const decoded = decodeLrcBufferWithFallback(buf).trim()
      if (!decoded) {
        return { canceled: false, resolved: null }
      }

      const resolved = await saveManualLyricsOverride({
        trackId: trackInfo.trackId,
        filePath: trackInfo.filePath,
        title: trackInfo.title,
        artist: trackInfo.artist,
        rawLyrics: decoded,
        source: 'manual-bind',
        manualInstrumental: false,
        offsetSeconds: 0
      })

      return { canceled: false, resolved }
    }
  )

  ipcMain.handle(
    'library:bindDroppedLrcBytes',
    async (
      _event,
      payload: {
        trackId: string
        filePath: string
        title: string
        artist: string
        bytes: Uint8Array
      }
    ) => {
      if (!payload?.bytes || payload.bytes.byteLength === 0) return null
      const decoded = decodeLrcBufferWithFallback(payload.bytes).trim()
      if (!decoded) return null

      return saveManualLyricsOverride({
        trackId: payload.trackId,
        filePath: payload.filePath,
        title: payload.title,
        artist: payload.artist,
        rawLyrics: decoded,
        source: 'manual-bind',
        manualInstrumental: false,
        offsetSeconds: 0
      })
    }
  )

  ipcMain.handle(
    'library:updateLyricsOffset',
    async (_event, payload: UpdateLyricsOffsetPayload) => {
      return saveTrackLyricsOffset(payload)
    }
  )

  ipcMain.handle(
    'library:updateLyricsSwapBilingual',
    async (_event, payload: UpdateLyricsSwapPayload) => {
      return saveTrackLyricsSwapBilingual(payload)
    }
  )

  ipcMain.handle(
    'library:saveLyricCardPng',
    async (event, payload: SaveLyricCardPayload): Promise<SaveLyricCardResult> => {
      if (!payload?.dataUrl?.startsWith('data:image/png;base64,')) {
        return { saved: false, filePath: null }
      }

      const win = BrowserWindow.fromWebContents(event.sender)
      const safeName = sanitizeFileName(payload.defaultFileName)
      const defaultPath = path.join(app.getPath('pictures'), safeName)

      const dialogOptions: Electron.SaveDialogOptions = {
        title: '导出极简歌词卡片',
        defaultPath,
        filters: [{ name: 'PNG 高清图片', extensions: ['png'] }]
      }

      const saveRes = win
        ? await dialog.showSaveDialog(win, dialogOptions)
        : await dialog.showSaveDialog(dialogOptions)

      if (saveRes.canceled || !saveRes.filePath) {
        return { saved: false, filePath: null }
      }

      const base64Data = payload.dataUrl.slice('data:image/png;base64,'.length)
      const buffer = Buffer.from(base64Data, 'base64')
      await fs.promises.writeFile(saveRes.filePath, buffer)

      return {
        saved: true,
        filePath: saveRes.filePath
      }
    }
  )

  ipcMain.handle(
    'library:resolveTrackCover',
    async (_event, req: ResolveCoverRequest) => {
      return resolveTrackCover4Tier(req)
    }
  )

  ipcMain.handle('library:replaceCoverDialog', async (event, filePath: string) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const dialogOpts: Electron.OpenDialogOptions = {
      title: '选择本地专辑封面图片',
      properties: ['openFile'],
      filters: [{ name: '图片文件', extensions: ['jpg', 'jpeg', 'png', 'webp'] }]
    }
    const res = win
      ? await dialog.showOpenDialog(win, dialogOpts)
      : await dialog.showOpenDialog(dialogOpts)

    if (res.canceled || res.filePaths.length === 0) {
      return { canceled: true, resolved: null }
    }

    const bytes = await fs.promises.readFile(res.filePaths[0])
    const resolved = await saveManualCoverBytes(filePath, bytes)
    return { canceled: false, resolved }
  })

  ipcMain.handle(
    'library:bindDroppedCoverBytes',
    async (_event, payload: { filePath: string; bytes: Uint8Array }) => {
      if (!payload?.filePath || !payload?.bytes) return null
      return saveManualCoverBytes(payload.filePath, payload.bytes)
    }
  )

  ipcMain.handle('library:consumeLaunchAudioFiles', () => {
    const files = [...pendingLaunchAudioFiles]
    pendingLaunchAudioFiles = []
    return files
  })

  // Persistent Config
  ipcMain.handle('config:load', async () => {
    return loadAppConfig()
  })

  ipcMain.handle('config:save', async (_event, partial: Partial<PersistedAppConfig>) => {
    return saveAppConfig(partial)
  })
}

const LAUNCH_AUDIO_EXT_RE = /\.(mp3|flac|wav|m4a|ogg)$/i

function extractAudioPathsFromArgv(argv: string[]): string[] {
  const results: string[] = []
  for (const rawArg of argv) {
    if (!rawArg || rawArg.startsWith('-')) continue
    const candidate = rawArg.replace(/^["']|["']$/g, '').trim()
    if (!candidate || !LAUNCH_AUDIO_EXT_RE.test(candidate)) continue
    try {
      const resolved = path.resolve(candidate)
      if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
        results.push(resolved)
      }
    } catch {
      // ignore invalid path arguments
    }
  }
  return results
}

let pendingLaunchAudioFiles: string[] = extractAudioPathsFromArgv(process.argv.slice(1))

const gotSingleInstanceLock = app.requestSingleInstanceLock()

if (!gotSingleInstanceLock) {
  isQuitting = true
  app.quit()
} else {
  app.on('second-instance', (_event, commandLine) => {
    restoreAndFocusMainWindow()
    const audioFiles = extractAudioPathsFromArgv(commandLine.slice(1))
    if (audioFiles.length > 0) {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('library:launch-audio-files', audioFiles)
      } else {
        pendingLaunchAudioFiles.push(...audioFiles)
      }
    }
  })

  app.on('before-quit', () => {
    isQuitting = true
  })

  app.on('will-quit', () => {
    try {
      globalShortcut.unregisterAll()
    } catch {}
    if (appTray && !appTray.isDestroyed()) {
      appTray.destroy()
      appTray = null
    }
  })

  app.whenReady().then(async () => {
    setupLocalAudioProtocolHandler()
    setupLocalCoverProtocolHandler()
    registerIpcHandlers()

    const persisted = await loadAppConfig()
    companionState = {
      miniModeActive: false,
      desktopLyricsOpen: Boolean(persisted.desktopLyricsOpen),
      desktopLyricsLocked: Boolean(persisted.desktopLyricsLocked),
      desktopLyricsFontSize: persisted.desktopLyricsFontSize ?? 30,
      desktopLyricsBilingual:
        typeof persisted.desktopLyricsBilingual === 'boolean'
          ? persisted.desktopLyricsBilingual
          : true
    }

    mainWindow = createMainWindow()
    createSystemTray()
    registerGlobalShortcuts()

    // Auto-restore Desktop Lyrics on launch if it was previously open
    if (companionState.desktopLyricsOpen) {
      await setDesktopLyricsVisibility(true)
    }

    app.on('activate', () => {
      if (!mainWindow || mainWindow.isDestroyed()) {
        mainWindow = createMainWindow()
      } else {
        restoreAndFocusMainWindow()
      }
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && isQuitting) {
      app.quit()
    }
  })
}
