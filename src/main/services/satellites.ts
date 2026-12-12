import { BrowserWindow, ipcMain, screen } from 'electron'
import { join } from 'path'
import { is } from '@electron-toolkit/utils'
import { IPC } from '@shared/ipc'
import type { SatelliteSpec } from '@shared/types'
import { mainWindow } from './windows'
import { startupTheme } from './themes'
import { getKv, setKv } from './db'

/**
 * Windows beside the main one: a task (or its Preview, or a browser tab) popped out onto another
 * screen, and the small always-on-top agents window. They're the same page, showing just that; the
 * main window keeps the state - it sends them what it has, and does what they ask (their actions
 * come back to it). Closing the main window closes them.
 */

const open = new Map<string, BrowserWindow>()
/** The last state the main window sent: a window that opens gets it at once. */
let lastState: unknown = null

const keyOf = (s: SatelliteSpec): string => (s.kind === 'mini' ? 'mini' : s.kind === 'task' ? `task:${s.taskId}` : `${s.kind}:${s.taskId}:${s.tabId ?? ''}`)

export function satellites(): BrowserWindow[] {
  return [...open.values()].filter((w) => !w.isDestroyed())
}

/** The mini window doesn't show terminals: their output isn't sent to it. */
export function showsTerminals(w: BrowserWindow): boolean {
  return open.get('mini') !== w
}

interface Bounds {
  x: number
  y: number
  width: number
  height: number
}

function savedBounds(key: string): Bounds | null {
  try {
    const b = getKv<Bounds>(`sat.bounds.${key.split(':')[0]}`) ?? null
    // (Only where a screen still is.)
    if (b && screen.getAllDisplays().some((d) => b.x < d.bounds.x + d.bounds.width && b.x + b.width > d.bounds.x && b.y < d.bounds.y + d.bounds.height && b.y + b.height > d.bounds.y)) return b
  } catch {
    // (Placed afresh.)
  }
  return null
}

export function openSatellite(spec: SatelliteSpec): void {
  const key = keyOf(spec)
  const had = open.get(key)
  if (had && !had.isDestroyed()) {
    had.show()
    had.focus()
    return
  }
  const theme = startupTheme()
  const mini = spec.kind === 'mini'
  const b = savedBounds(key)
  const w = new BrowserWindow({
    width: b?.width ?? (mini ? 320 : 1100),
    height: b?.height ?? (mini ? 420 : 760),
    ...(b ? { x: b.x, y: b.y } : {}),
    minWidth: mini ? 240 : 480,
    minHeight: mini ? 160 : 320,
    show: false,
    autoHideMenuBar: true,
    title: spec.title ?? 'Switchyard',
    frame: !mini,
    alwaysOnTop: mini,
    skipTaskbar: mini,
    minimizable: !mini,
    maximizable: !mini,
    fullscreenable: !mini,
    backgroundColor: theme.colors['bg-app'],
    webPreferences: { preload: join(__dirname, '../preload/index.js'), sandbox: false, webviewTag: !mini }
  })
  if (mini) {
    w.setAlwaysOnTop(true, 'floating')
    w.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true })
  }
  open.set(key, w)
  w.on('ready-to-show', () => w.show())
  let saveTimer: NodeJS.Timeout | null = null
  const save = (): void => {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => !w.isDestroyed() && !w.isMinimized() && setKv(`sat.bounds.${key.split(':')[0]}`, w.getNormalBounds()), 400)
  }
  w.on('resize', save)
  w.on('move', save)
  w.on('closed', () => {
    if (open.get(key) === w) open.delete(key)
    mainWindow()?.webContents.send(IPC.satClosed, spec)
  })
  // The page never navigates away (a dropped file).
  w.webContents.on('will-navigate', (e, url) => {
    if (url !== w.webContents.getURL()) e.preventDefault()
  })
  const hash = `sat=${encodeURIComponent(JSON.stringify(spec))}`
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) w.loadURL(`${process.env['ELECTRON_RENDERER_URL']}#${hash}`)
  else w.loadFile(join(__dirname, '../renderer/index.html'), { hash })
}

export function closeSatellite(spec: SatelliteSpec): void {
  const w = open.get(keyOf(spec))
  if (w && !w.isDestroyed()) w.close()
}

/** Closes them all (the main window closed). */
export function closeSatellites(): void {
  for (const w of satellites()) w.close()
}

export function registerSatelliteIpc(): void {
  ipcMain.on(IPC.satOpen, (_e, spec: SatelliteSpec) => openSatellite(spec))
  ipcMain.on(IPC.satClose, (_e, spec: SatelliteSpec) => closeSatellite(spec))
  // The main window's state, for them.
  ipcMain.on(IPC.satState, (_e, state: unknown) => {
    lastState = state
    for (const w of satellites()) w.webContents.send(IPC.satState, state)
  })
  ipcMain.handle(IPC.satHello, () => lastState)
  // Theirs to the main window: an action to dispatch (and the main window to the front, when asked).
  ipcMain.on(IPC.satDispatch, (_e, action: unknown, focus?: boolean) => {
    const m = mainWindow()
    if (!m) return
    m.webContents.send(IPC.satDispatch, action)
    if (focus) {
      if (m.isMinimized()) m.restore()
      m.show()
      m.focus()
    }
  })
  ipcMain.on(IPC.satDock, (e, spec: SatelliteSpec) => {
    const m = mainWindow()
    m?.webContents.send(IPC.satDock, spec)
    if (m) {
      if (m.isMinimized()) m.restore()
      m.show()
      m.focus()
    }
    BrowserWindow.fromWebContents(e.sender)?.close()
  })
}
