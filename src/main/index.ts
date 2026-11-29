import { app, ipcMain, BrowserWindow, session } from 'electron'
import { createMainWindow } from './createWindow'
import { createMenu } from './menu'
import { setupSingleInstance } from './singleInstance'
import { registerProtocol, registerPrivilegedScheme } from './protocol'
import { registerModelAssetProtocol, setModelAssetRoot } from './modelAssets'
import { pickModelPathFromArgv } from './launchArgs'
import {
  FILE_FAMILIES,
  registryOpsFor,
  registryOpsForRemoval,
  applyRegistryOps,
  queryAssociationStates,
} from './fileAssociations'
import {
  SETTINGS_FILE_NAME,
  quarantineSettingsText,
  readSettingsFile,
  writeSettingsFile,
} from './settingsFile'
import { appOrigins, hidDeviceAllowed, type HidPermissionDetails } from './hidAccess'
import * as fs from 'fs'
import * as path from 'path'

// Must run before app `ready`: makes custom schemes secure, standard origins
// that the Fetch API can use. IMPORTANT: registerSchemesAsPrivileged is NOT
// additive — every scheme must be listed in this single call or the others
// are dropped (which breaks fetch() on this scheme).
registerPrivilegedScheme()

// Ensure portable paths are set before ready
const portableData = process.env.PORTABLE_EXECUTABLE_DIR
if (portableData) {
  app.setPath('appData', path.join(portableData, 'data'))
  app.setPath('sessionData', path.join(portableData, 'session-data'))
}

let mainWindow: Electron.BrowserWindow | null = null

/**
 * 0.6.0: the SpaceMouse setting, as the renderer last reported it. HID access
 * is refused until the renderer says the feature is on (see hidAccess.ts).
 */
let spaceMouseAllowed = false

/**
 * A model path Windows handed us at launch (double-click / "Open with").
 * Queued here if the renderer has not finished loading yet, then delivered on
 * did-finish-load. Consumed by openFileFromLaunch().
 */
let pendingLaunchFile: string | null = null

function openFileFromLaunch(win: BrowserWindow, filePath: string): void {
  if (win.webContents.isLoading()) {
    // Renderer not ready to subscribe yet — buffer and flush on load.
    pendingLaunchFile = filePath
    win.webContents.once('did-finish-load', () => {
      if (pendingLaunchFile && !win.isDestroyed()) {
        win.webContents.send('main:file-open', pendingLaunchFile)
        pendingLaunchFile = null
      }
    })
  } else {
    win.webContents.send('main:file-open', filePath)
  }
}

app.whenReady().then(() => {
  // Register custom protocols for app shell and on-disk model sidecars
  registerProtocol()
  registerModelAssetProtocol()

  // 0.6.0: the renderer reads a SpaceMouse through WebHID; this decides which
  // HID devices it may see (3Dconnexion only, this app's page only, and only
  // while the setting is on).
  const hidOrigins = appOrigins(process.env.VITE_DEV_SERVER_URL)
  session.defaultSession.setDevicePermissionHandler((details) =>
    hidDeviceAllowed(details as unknown as HidPermissionDetails, spaceMouseAllowed, hidOrigins)
  )

  // Create main window
  mainWindow = createMainWindow()
  createMenu(mainWindow)
  setupSingleInstance(mainWindow)

  // First launch with a model path (double-click in Explorer, "Open with…").
  // Second launches go through singleInstance's second-instance handler — but
  // Windows may still route the very first association launch here, so both
  // paths resolve argv.
  const launchPath = pickModelPathFromArgv(process.argv, (p) => {
    try {
      return fs.existsSync(p)
    } catch {
      return false
    }
  })
  if (launchPath && mainWindow) {
    openFileFromLaunch(mainWindow, launchPath)
  }

  // IPC handlers
  setupIpcHandlers()

  app.on('activate', () => {
    if (mainWindow === null) {
      mainWindow = createMainWindow()
      createMenu(mainWindow)
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

function setupIpcHandlers(): void {
  // ===== SpaceMouse (0.6.0) =====
  ipcMain.handle('spacemouse:set-allowed', (_event, enabled: boolean) => {
    spaceMouseAllowed = enabled === true
  })

  // ===== Settings file (0.6.0) =====
  // Synchronous on purpose: see settingsFile.ts. `userData` follows the
  // portable `appData` override above, so the file sits in `data/asset-viewer`
  // beside a portable exe and in %APPDATA%/asset-viewer otherwise (the folder is
  // named after package.json `name`, not the product name).
  const settingsFile = (): string => path.join(app.getPath('userData'), SETTINGS_FILE_NAME)
  ipcMain.on('settings:read', (event) => {
    event.returnValue = readSettingsFile(settingsFile())
  })
  ipcMain.on('settings:write', (event, text: string) => {
    event.returnValue = writeSettingsFile(settingsFile(), text)
  })
  ipcMain.on('settings:quarantine', (event, text: string) => {
    event.returnValue = quarantineSettingsText(settingsFile(), text)
  })

  // Renderer asks to open a file dialog
  ipcMain.handle('renderer:open-file', async () => {
    if (!mainWindow) return null
    const { openFileWindow } = await import('./fileOpen')
    return openFileWindow(mainWindow)
  })

  // 0.5.0: multi-select variant (Open / Add to Scene from the renderer)
  ipcMain.handle('renderer:open-files', async (_event, add?: boolean) => {
    if (!mainWindow) return []
    const { openFilesWindow } = await import('./fileOpen')
    return openFilesWindow(mainWindow, { add: Boolean(add) })
  })

  // Renderer asks to read a file's bytes
  ipcMain.handle('renderer:read-file', async (_event, filePath: string) => {
    try {
      const fs = await import('fs/promises')
      const buf = await fs.readFile(filePath)
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
    } catch (err) {
      console.error('Failed to read file:', filePath, err)
      return null
    }
  })

  // Point the model:// protocol at the folder containing the opened asset
  ipcMain.handle('renderer:set-model-root', async (_event, dirPath: string | null) => {
    setModelAssetRoot(dirPath)
  })

  // Save exported bytes/text to a user-chosen path
  ipcMain.handle(
    'renderer:export-file',
    async (
      _event,
      payload: {
        format: import('./exportFile').ExportFormat
        defaultBaseName: string
        data: ArrayBuffer | string
        notice?: string
      }
    ) => {
      if (!mainWindow) return { savedPath: null, notice: payload.notice ?? null }
      const { saveExportFile } = await import('./exportFile')
      const data =
        typeof payload.data === 'string'
          ? payload.data
          : Buffer.from(payload.data)
      const savedPath = await saveExportFile(
        mainWindow,
        payload.format,
        payload.defaultBaseName,
        data
      )
      return { savedPath, notice: payload.notice ?? null }
    }
  )

  // Save a multi-file export package (USD folder, OBJ+MTL+textures, etc.)
  ipcMain.handle(
    'renderer:export-package',
    async (
      _event,
      payload: {
        folderName: string
        files: Array<{ relativePath: string; content: ArrayBuffer | string }>
        notice?: string
      }
    ) => {
      if (!mainWindow) return { savedDir: null, notice: payload.notice ?? null }
      const { saveExportPackage } = await import('./exportFile')
      const files = payload.files.map((file) => ({
        relativePath: file.relativePath,
        content:
          typeof file.content === 'string' ? file.content : Buffer.from(file.content),
      }))
      const savedDir = await saveExportPackage(mainWindow, payload.folderName, files)
      return { savedDir, notice: payload.notice ?? null }
    }
  )

  // List USD sidecar files only (geometries/, textures/, references — not whole disk tree)
  ipcMain.handle(
    'renderer:list-usd-sidecars',
    async (
      _event,
      payload: { dirPath: string; rootFileName: string; rootText?: string }
    ) => {
      const { listUsdSidecarFiles } = await import('./modelDirectory')
      return listUsdSidecarFiles(payload.dirPath, payload.rootFileName, payload.rootText)
    }
  )

  // Window controls from the custom title bar
  ipcMain.on('window:minimize', () => mainWindow?.minimize())
  ipcMain.on('window:maximize', () => {
    if (!mainWindow) return
    if (mainWindow.isMaximized()) mainWindow.unmaximize()
    else mainWindow.maximize()
  })
  ipcMain.on('window:close', () => mainWindow?.close())
  ipcMain.on('window:fullscreen', () => {
    if (!mainWindow) return
    mainWindow.setFullScreen(!mainWindow.isFullScreen())
  })

  // ===== About modal + file associations (0.3.3) =====
  ipcMain.handle('about:info', async () => {
    return {
      appName: 'AssetViewer',
      appVersion: app.getVersion(),
      electron: process.versions.electron ?? '—',
      chrome: process.versions.chrome ?? '—',
      node: process.versions.node ?? '—',
      exePath: process.execPath,
      portable: Boolean(process.env.PORTABLE_EXECUTABLE_DIR),
      platform: process.platform,
    }
  })

  const associationExtByFamily = (familyIds: string[]): string[] =>
    familyIds.flatMap(
      (id) => FILE_FAMILIES.find((f) => f.id === id)?.extensions ?? []
    )

  ipcMain.handle(
    'associations:apply',
    async (_event, familyIds: string[]) => {
      const ops = registryOpsFor(familyIds, process.execPath)
      const report = await applyRegistryOps(ops)
      const states = await queryAssociationStates(associationExtByFamily(familyIds))
      return { ...report, states }
    }
  )

  ipcMain.handle(
    'associations:remove',
    async (_event, familyIds: string[]) => {
      const exts = associationExtByFamily(familyIds)
      const statesBefore = await queryAssociationStates(exts)
      const currentProgidByExt: Record<string, string | null> = {}
      for (const [ext, state] of Object.entries(statesBefore)) {
        currentProgidByExt[ext] = state === 'none' ? null : state
      }
      const ops = registryOpsForRemoval(familyIds, currentProgidByExt)
      const report = await applyRegistryOps(ops)
      const states = await queryAssociationStates(exts)
      return { ...report, states }
    }
  )

  ipcMain.handle('associations:list', async (_event, exts: string[]) => {
    return queryAssociationStates(exts)
  })

  ipcMain.handle('associations:families', () => FILE_FAMILIES)
}
