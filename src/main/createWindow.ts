import { BrowserWindow, screen, nativeTheme, app } from 'electron'
import * as path from 'path'
import { getSessionDataPath } from './portablePaths'
import { isAppUrl } from './appOrigin'

const DEFAULT_WIDTH = 1400
const DEFAULT_HEIGHT = 939
const MIN_WIDTH = 900
const MIN_HEIGHT = 600

function getBounds(): Electron.Rectangle {
  const primary = screen.getPrimaryDisplay()
  const workArea = primary.workAreaSize
  // Honor the preferred size, only shrinking when the display is too small.
  const width = Math.min(DEFAULT_WIDTH, workArea.width)
  const height = Math.min(DEFAULT_HEIGHT, workArea.height)
  return {
    x: Math.floor((workArea.width - width) / 2),
    y: Math.floor((workArea.height - height) / 2),
    width,
    height,
  }
}

export function createMainWindow(): BrowserWindow {
  const bounds = getBounds()

  const win = new BrowserWindow({
    ...bounds,
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    frame: false,
    backgroundColor: '#141414',
    // Dev-mode taskbar/window icon; packaged builds get theirs from the exe
    // resource (electron-builder win.icon).
    icon: path.join(__dirname, '..', '..', 'build', 'icon.ico'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      preload: path.join(__dirname, '..', 'preload', 'index.js'),
      // 0.6.0: `--qa` on the command line lets scripts/qa reach the viewer
      // (see the hook at the end of renderer/main.ts). Off in normal use, and
      // in a packaged build it needs the explicit ASSETVIEWER_QA=1 opt-in.
      additionalArguments: qaEnabled() ? ['--assetviewer-qa'] : [],
    },
  })

  // Redirect session data for portable mode
  const sessionData = getSessionDataPath()
  if (sessionData) {
    // In Electron 33+, use commandLine override instead of session.setPath
    app.commandLine.appendSwitch('user-data-dir', path.join(sessionData, 'session'))
  }

  // In dev, vite-plugin-electron serves the renderer from a local dev server.
  // In production, load the bundled shell from the custom protocol.
  const devServerUrl = process.env.VITE_DEV_SERVER_URL

  // The renderer is our own page and nothing else. Model content is data, not
  // navigation: deny window.open and any navigation away from the app origin.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  const blockForeignNavigation = (event: Electron.Event, url: string): void => {
    if (!isAppUrl(url, devServerUrl)) event.preventDefault()
  }
  win.webContents.on('will-navigate', blockForeignNavigation)
  win.webContents.on('will-redirect', blockForeignNavigation)

  if (devServerUrl) {
    win.loadURL(devServerUrl)
    if (!app.isPackaged) win.webContents.openDevTools({ mode: 'detach' })
  } else {
    win.loadURL('assetviewer://app/index.html')
  }

  // Set app user model ID for Windows taskbar grouping
  if (process.platform === 'win32') {
    app.setAppUserModelId('com.assetviewer.app')
  }

  win.on('closed', () => {
    // Window closed
  })

  return win
}

/**
 * The QA hook is a development tool. A packaged build only exposes it when the
 * owner explicitly sets ASSETVIEWER_QA=1; `--qa` alone is not enough.
 */
function qaEnabled(): boolean {
  if (!process.argv.includes('--qa')) return false
  return !app.isPackaged || process.env.ASSETVIEWER_QA === '1'
}
