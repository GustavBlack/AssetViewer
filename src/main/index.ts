import { app, ipcMain, BrowserWindow, session } from 'electron'
import { createMainWindow } from './createWindow'
import { createMenu } from './menu'
import { setupSingleInstance } from './singleInstance'
import { registerProtocol, registerPrivilegedScheme } from './protocol'
import { registerModelAssetProtocol, setModelAssetRoot } from './modelAssets'
import { pickModelPathFromArgv } from './launchArgs'
import { isAppUrl } from './appOrigin'
import { allowReadPath, isReadAllowed, isRootAllowed } from './readAllowlist'
import {
  isAllowedExtension,
  isAllowedFamilyId,
  isSafeName,
  MAX_EXPORT_PACKAGE_FILES,
  MAX_USD_ROOT_TEXT_BYTES,
} from './ipcValidation'
import { EXPORT_FILTERS } from './exportFilters'
import { supportedExtensions } from '../renderer/app/formats/formatRegistry'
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
  allowReadPath(filePath)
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

// ===== IPC trust boundary =====

/** True only for the app's own renderer frame. */
function isTrustedSender(
  event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent
): boolean {
  if (!mainWindow || event.sender !== mainWindow.webContents) return false
  let frameUrl = ''
  try {
    frameUrl = event.senderFrame?.url ?? ''
  } catch {
    return false
  }
  return isAppUrl(frameUrl, process.env.VITE_DEV_SERVER_URL)
}

function handleTrusted(
  channel: string,
  listener: (event: Electron.IpcMainInvokeEvent, ...args: any[]) => unknown
): void {
  ipcMain.handle(channel, (event, ...args) => {
    if (!isTrustedSender(event)) {
      throw new Error(`Unauthorized IPC sender: ${channel}`)
    }
    return listener(event, ...args)
  })
}

function onTrusted(
  channel: string,
  listener: (event: Electron.IpcMainEvent, ...args: any[]) => void
): void {
  ipcMain.on(channel, (event, ...args) => {
    if (!isTrustedSender(event)) return
    listener(event, ...args)
  })
}

const ASSOCIATION_EXTENSIONS = new Set(
  FILE_FAMILIES.flatMap((family) => family.extensions)
)
const ASSOCIATION_FAMILY_IDS = FILE_FAMILIES.map((family) => family.id)
const SUPPORTED_EXTENSIONS = new Set(supportedExtensions())

function setupIpcHandlers(): void {
  // ===== SpaceMouse (0.6.0) =====
  handleTrusted('spacemouse:set-allowed', (_event, enabled: unknown) => {
    spaceMouseAllowed = enabled === true
  })

  // ===== Settings file (0.6.0) =====
  // Synchronous on purpose: see settingsFile.ts. `userData` follows the
  // portable `appData` override above, so the file sits in `data/asset-viewer`
  // beside a portable exe and in %APPDATA%/asset-viewer otherwise (the folder is
  // named after package.json `name`, not the product name).
  const settingsFile = (): string => path.join(app.getPath('userData'), SETTINGS_FILE_NAME)
  onTrusted('settings:read', (event) => {
    event.returnValue = readSettingsFile(settingsFile())
  })
  onTrusted('settings:write', (event, text: unknown) => {
    event.returnValue = writeSettingsFile(settingsFile(), typeof text === 'string' ? text : '')
  })
  onTrusted('settings:quarantine', (event, text: unknown) => {
    event.returnValue = quarantineSettingsText(settingsFile(), typeof text === 'string' ? text : '')
  })

  // Renderer asks to open a file dialog
  handleTrusted('renderer:open-file', async () => {
    if (!mainWindow) return null
    const { openFileWindow } = await import('./fileOpen')
    const filePath = await openFileWindow(mainWindow)
    if (filePath) allowReadPath(filePath)
    return filePath
  })

  // 0.5.0: multi-select variant (Open / Add to Scene from the renderer)
  handleTrusted('renderer:open-files', async (_event, add: unknown) => {
    if (!mainWindow) return []
    const { openFilesWindow } = await import('./fileOpen')
    const paths = await openFilesWindow(mainWindow, { add: Boolean(add) })
    for (const filePath of paths) allowReadPath(filePath)
    return paths
  })

  // Renderer asks to read a file's bytes — only files the user opened/dropped.
  handleTrusted('renderer:read-file', async (_event, filePath: unknown) => {
    if (typeof filePath !== 'string' || !isReadAllowed(filePath)) {
      console.error('Refused to read a path that was not opened:', filePath)
      return null
    }
    try {
      const fsPromises = await import('fs/promises')
      const buf = await fsPromises.readFile(filePath)
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
    } catch (err) {
      console.error('Failed to read file:', filePath, err)
      return null
    }
  })

  // Drag-and-drop: the renderer names the dropped paths, main checks them
  // (existing file, supported model extension) before allowing a read.
  handleTrusted('renderer:register-dropped', (_event, paths: unknown) => {
    if (!Array.isArray(paths) || paths.length > 64) return
    for (const filePath of paths) {
      if (typeof filePath !== 'string') continue
      const ext = path.extname(filePath).slice(1).toLowerCase()
      if (!SUPPORTED_EXTENSIONS.has(ext)) continue
      try {
        if (!fs.statSync(filePath).isFile()) continue
      } catch {
        continue
      }
      allowReadPath(filePath)
    }
  })

  // Point the model:// protocol at the folder containing the opened asset
  handleTrusted('renderer:set-model-root', (_event, dirPath: unknown) => {
    if (dirPath === null) {
      setModelAssetRoot(null)
      return
    }
    if (typeof dirPath !== 'string' || !isRootAllowed(dirPath)) {
      console.error('Refused to set a model root that was not opened:', dirPath)
      setModelAssetRoot(null)
      return
    }
    setModelAssetRoot(dirPath)
  })

  // Save exported bytes/text to a user-chosen path
  handleTrusted(
    'renderer:export-file',
    async (
      _event,
      payload: {
        format?: unknown
        defaultBaseName?: unknown
        data?: unknown
        notice?: unknown
      }
    ) => {
      if (!mainWindow) return { savedPath: null, notice: null }
      if (
        typeof payload?.format !== 'string' ||
        !Object.prototype.hasOwnProperty.call(EXPORT_FILTERS, payload.format)
      ) {
        throw new Error('Invalid export format.')
      }
      if (typeof payload.defaultBaseName !== 'string' || !isSafeName(payload.defaultBaseName)) {
        throw new Error('Invalid export file name.')
      }
      if (typeof payload.data !== 'string' && !(payload.data instanceof ArrayBuffer)) {
        throw new Error('Invalid export data.')
      }
      const { saveExportFile } = await import('./exportFile')
      const data =
        typeof payload.data === 'string'
          ? payload.data
          : Buffer.from(payload.data)
      const savedPath = await saveExportFile(
        mainWindow,
        payload.format as import('./exportFile').ExportFormat,
        payload.defaultBaseName,
        data
      )
      return { savedPath, notice: typeof payload.notice === 'string' ? payload.notice : null }
    }
  )

  // Save a multi-file export package (USD folder, OBJ+MTL+textures, etc.)
  handleTrusted(
    'renderer:export-package',
    async (
      _event,
      payload: {
        folderName?: unknown
        files?: unknown
        notice?: unknown
      }
    ) => {
      if (!mainWindow) return { savedDir: null, notice: null }
      if (typeof payload?.folderName !== 'string' || !isSafeName(payload.folderName)) {
        throw new Error('Invalid export folder name.')
      }
      if (!Array.isArray(payload.files) || payload.files.length > MAX_EXPORT_PACKAGE_FILES) {
        throw new Error('Invalid export package.')
      }
      const files = payload.files.map((file: unknown) => {
        const entry = file as { relativePath?: unknown; content?: unknown }
        if (typeof entry?.relativePath !== 'string') {
          throw new Error('Invalid export path.')
        }
        if (typeof entry.content !== 'string' && !(entry.content instanceof ArrayBuffer)) {
          throw new Error('Invalid export data.')
        }
        return {
          relativePath: entry.relativePath,
          content:
            typeof entry.content === 'string' ? entry.content : Buffer.from(entry.content),
        }
      })
      const { saveExportPackage } = await import('./exportFile')
      const savedDir = await saveExportPackage(mainWindow, payload.folderName, files)
      return { savedDir, notice: typeof payload.notice === 'string' ? payload.notice : null }
    }
  )

  // List USD sidecar files only (geometries/, textures/, references — not whole disk tree)
  handleTrusted(
    'renderer:list-usd-sidecars',
    async (
      _event,
      payload: { dirPath?: unknown; rootFileName?: unknown; rootText?: unknown }
    ) => {
      if (typeof payload?.dirPath !== 'string' || !isRootAllowed(payload.dirPath)) {
        throw new Error('Invalid USD folder.')
      }
      if (typeof payload.rootFileName !== 'string' || !isSafeName(payload.rootFileName)) {
        throw new Error('Invalid USD root file name.')
      }
      if (
        payload.rootText !== undefined &&
        (typeof payload.rootText !== 'string' ||
          Buffer.byteLength(payload.rootText, 'utf8') > MAX_USD_ROOT_TEXT_BYTES)
      ) {
        throw new Error('Invalid USD root text.')
      }
      const { listUsdSidecarFiles } = await import('./modelDirectory')
      return listUsdSidecarFiles(payload.dirPath, payload.rootFileName, payload.rootText)
    }
  )

  // Window controls from the custom title bar
  onTrusted('window:minimize', () => mainWindow?.minimize())
  onTrusted('window:maximize', () => {
    if (!mainWindow) return
    if (mainWindow.isMaximized()) mainWindow.unmaximize()
    else mainWindow.maximize()
  })
  onTrusted('window:close', () => mainWindow?.close())
  onTrusted('window:fullscreen', () => {
    if (!mainWindow) return
    mainWindow.setFullScreen(!mainWindow.isFullScreen())
  })

  // ===== About modal + file associations (0.3.3) =====
  handleTrusted('about:info', async () => {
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

  const validateFamilyIds = (familyIds: unknown): string[] => {
    if (!Array.isArray(familyIds)) throw new Error('Invalid association families.')
    for (const id of familyIds) {
      if (!isAllowedFamilyId(id, ASSOCIATION_FAMILY_IDS)) {
        throw new Error('Invalid association family.')
      }
    }
    return familyIds
  }

  handleTrusted(
    'associations:apply',
    async (_event, familyIds: unknown) => {
      const ids = validateFamilyIds(familyIds)
      const ops = registryOpsFor(ids, process.execPath)
      const report = await applyRegistryOps(ops)
      const states = await queryAssociationStates(associationExtByFamily(ids))
      return { ...report, states }
    }
  )

  handleTrusted(
    'associations:remove',
    async (_event, familyIds: unknown) => {
      const ids = validateFamilyIds(familyIds)
      const exts = associationExtByFamily(ids)
      const statesBefore = await queryAssociationStates(exts)
      const currentProgidByExt: Record<string, string | null> = {}
      for (const [ext, state] of Object.entries(statesBefore)) {
        currentProgidByExt[ext] = state === 'none' ? null : state
      }
      const ops = registryOpsForRemoval(ids, currentProgidByExt)
      const report = await applyRegistryOps(ops)
      const states = await queryAssociationStates(exts)
      return { ...report, states }
    }
  )

  handleTrusted('associations:list', async (_event, exts: unknown) => {
    if (!Array.isArray(exts)) throw new Error('Invalid association extensions.')
    for (const ext of exts) {
      if (!isAllowedExtension(ext, [...ASSOCIATION_EXTENSIONS])) {
        throw new Error('Invalid association extension.')
      }
    }
    return queryAssociationStates(exts)
  })

  handleTrusted('associations:families', () => FILE_FAMILIES)
}
