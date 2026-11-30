import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { ExportFormat } from '../renderer/viewer/export/format'

// Securely expose a minimal API to the renderer
contextBridge.exposeInMainWorld('electronAPI', {
  // Open file dialog
  openFile: () => ipcRenderer.invoke('renderer:open-file') as Promise<string | null>,

  // 0.5.0: open dialog with multi-select; `add` titles it "Add to Scene"
  openFiles: (add?: boolean) =>
    ipcRenderer.invoke('renderer:open-files', Boolean(add)) as Promise<string[]>,

  // Read a file's bytes from disk
  readFile: (filePath: string) =>
    ipcRenderer.invoke('renderer:read-file', filePath) as Promise<ArrayBuffer | null>,

  // Set the folder used by model:// for sidecar resources (MTL, textures, etc.)
  setModelRoot: (dirPath: string | null) =>
    ipcRenderer.invoke('renderer:set-model-root', dirPath) as Promise<void>,

  // Save exported model data via a save dialog
  exportFile: (payload: {
    format: ExportFormat
    defaultBaseName: string
    data: ArrayBuffer | string
    notice?: string
  }) =>
    ipcRenderer.invoke('renderer:export-file', payload) as Promise<{
      savedPath: string | null
      notice: string | null
    }>,

  // Save a folder export package (USD/OBJ with sidecars)
  exportPackage: (payload: {
    folderName: string
    files: Array<{ relativePath: string; content: ArrayBuffer | string }>
    notice?: string
  }) =>
    ipcRenderer.invoke('renderer:export-package', payload) as Promise<{
      savedDir: string | null
      notice: string | null
    }>,

  // USD sidecars only (geometries/, textures/, referenced paths)
  listUsdSidecars: (payload: { dirPath: string; rootFileName: string; rootText?: string }) =>
    ipcRenderer.invoke('renderer:list-usd-sidecars', payload) as Promise<
      Record<string, ArrayBuffer>
    >,

  // Absolute path for a dropped file (Electron 33+)
  getDroppedFilePath: (file: File) => {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return (file as File & { path?: string }).path ?? null
    }
  },

  // Listen for main process events
  onFileOpen: (cb: (filePath: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, filePath: string) => cb(filePath)
    ipcRenderer.on('main:file-open', handler)
    return () => ipcRenderer.removeListener('main:file-open', handler)
  },

  // 0.5.0: File → Open Model… with several files (opens them as one scene)
  onFilesOpen: (cb: (paths: string[]) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, paths: string[]) => cb(paths)
    ipcRenderer.on('main:files-open', handler)
    return () => ipcRenderer.removeListener('main:files-open', handler)
  },

  // 0.5.0: File → Add to Scene…
  onFilesAdd: (cb: (paths: string[]) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, paths: string[]) => cb(paths)
    ipcRenderer.on('main:files-add', handler)
    return () => ipcRenderer.removeListener('main:files-add', handler)
  },

  onCloseModel: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('main:close-model', handler)
    return () => ipcRenderer.removeListener('main:close-model', handler)
  },

  onResetCamera: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('main:reset-camera', handler)
    return () => ipcRenderer.removeListener('main:reset-camera', handler)
  },

  onShowHelp: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('main:show-help', handler)
    return () => ipcRenderer.removeListener('main:show-help', handler)
  },

  onShowAbout: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('main:show-about', handler)
    return () => ipcRenderer.removeListener('main:show-about', handler)
  },

  onExport: (cb: (format: ExportFormat, options?: { embedTextures?: boolean }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, format: ExportFormat, options?: { embedTextures?: boolean }) =>
      cb(format, options)
    ipcRenderer.on('main:export', handler)
    return () => ipcRenderer.removeListener('main:export', handler)
  },

  // Window controls from the custom title bar. Explicit channels only — no
  // generic send() escape hatch.
  minimize: () => ipcRenderer.send('window:minimize'),
  maximize: () => ipcRenderer.send('window:maximize'),
  close: () => ipcRenderer.send('window:close'),
  fullscreen: () => ipcRenderer.send('window:fullscreen'),

  // Drag-and-drop: main checks the paths (existing file, supported extension)
  // before allowing renderer:read-file to read them.
  registerDroppedPaths: (paths: string[]) =>
    ipcRenderer.invoke('renderer:register-dropped', paths) as Promise<void>,

  // ===== About modal + file associations (0.3.3) =====
  aboutInfo: () => ipcRenderer.invoke('about:info') as Promise<{
    appName: string
    appVersion: string
    electron: string
    chrome: string
    node: string
    exePath: string
    portable: boolean
    platform: string
  }>,

  applyAssociations: (familyIds: string[]) =>
    ipcRenderer.invoke('associations:apply', familyIds) as Promise<{
      applied: number
      failed: Array<{ keyPath: string; stderr: string }>
      states: Record<string, string>
    }>,

  removeAssociations: (familyIds: string[]) =>
    ipcRenderer.invoke('associations:remove', familyIds) as Promise<{
      applied: number
      failed: Array<{ keyPath: string; stderr: string }>
      states: Record<string, string>
    }>,

  listAssociations: (exts: string[]) =>
    ipcRenderer.invoke('associations:list', exts) as Promise<Record<string, string>>,

  listAssociationFamilies: () =>
    ipcRenderer.invoke('associations:families') as Promise<
      Array<{ id: string; label: string; extensions: string[] }>
    >,

  // 0.6.0: the SpaceMouse setting — main refuses HID access while it is off.
  setSpaceMouseAllowed: (enabled: boolean) =>
    ipcRenderer.invoke('spacemouse:set-allowed', enabled) as Promise<void>,

  // 0.6.0: true only when the app was started with --qa (scripts/qa).
  qa: process.argv.includes('--assetviewer-qa'),

  // ===== Settings file (0.6.0) =====
  // Synchronous: a change is on disk when the setter returns, and the stored
  // values are in hand before the first frame (see src/main/settingsFile.ts).
  settings: {
    read: () =>
      ipcRenderer.sendSync('settings:read') as { ok: boolean; text: string | null; error?: string },
    write: (text: string) =>
      ipcRenderer.sendSync('settings:write', text) as { ok: boolean; error?: string },
    quarantine: (text: string) =>
      ipcRenderer.sendSync('settings:quarantine', text) as { ok: boolean; error?: string },
  },
})
