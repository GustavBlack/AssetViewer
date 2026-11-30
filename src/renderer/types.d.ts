// Shared renderer typings for window.electronAPI — single source of truth.
// The preload bridge (src/preload/index.ts) exposes exactly this API surface.
// Previously duplicated in main.ts and ViewerApp.ts with conflicting shapes.
import type { ExportFormat } from './viewer/export/format'

declare global {
  interface Window {
    electronAPI: {
      openFile: () => Promise<string | null>
      /** 0.5.0: multi-select open dialog; `add` titles it "Add to Scene". */
      openFiles: (add?: boolean) => Promise<string[]>
      readFile: (filePath: string) => Promise<ArrayBuffer | null>
      setModelRoot: (dirPath: string | null) => Promise<void>
      exportFile: (payload: {
        format: ExportFormat
        defaultBaseName: string
        data: ArrayBuffer | string
        notice?: string
      }) => Promise<{ savedPath: string | null; notice: string | null }>
      exportPackage: (payload: {
        folderName: string
        files: Array<{ relativePath: string; content: ArrayBuffer | string }>
        notice?: string
      }) => Promise<{ savedDir: string | null; notice: string | null }>
      listUsdSidecars: (payload: {
        dirPath: string
        rootFileName: string
        rootText?: string
      }) => Promise<Record<string, ArrayBuffer>>
      getDroppedFilePath: (file: File) => string | null
      onFileOpen: (cb: (filePath: string) => void) => () => void
      onFilesOpen: (cb: (paths: string[]) => void) => () => void
      onFilesAdd: (cb: (paths: string[]) => void) => () => void
      onCloseModel: (cb: () => void) => () => void
      onResetCamera: (cb: () => void) => () => void
      onShowHelp: (cb: () => void) => () => void
      onShowAbout: (cb: () => void) => () => void
      onExport: (cb: (format: ExportFormat, options?: { embedTextures?: boolean }) => void) => () => void
      minimize: () => void
      maximize: () => void
      close: () => void
      fullscreen: () => void
      registerDroppedPaths: (paths: string[]) => Promise<void>
      aboutInfo: () => Promise<{
        appName: string
        appVersion: string
        electron: string
        chrome: string
        node: string
        exePath: string
        portable: boolean
        platform: string
      }>
      applyAssociations: (familyIds: string[]) => Promise<{
        applied: number
        failed: Array<{ keyPath: string; stderr: string }>
        states: Record<string, string>
      }>
      removeAssociations: (familyIds: string[]) => Promise<{
        applied: number
        failed: Array<{ keyPath: string; stderr: string }>
        states: Record<string, string>
      }>
      listAssociations: (exts: string[]) => Promise<Record<string, string>>
      listAssociationFamilies: () => Promise<
        Array<{ id: string; label: string; extensions: string[] }>
      >
      /** 0.6.0: the SpaceMouse setting; main refuses HID access while it is off. */
      setSpaceMouseAllowed: (enabled: boolean) => Promise<void>
      /** 0.6.0: the app was started with --qa (scripts/qa). */
      qa: boolean
      /** 0.6.0: settings.json, read and written synchronously through main. */
      settings: {
        read: () => { ok: boolean; text: string | null; error?: string }
        write: (text: string) => { ok: boolean; error?: string }
        quarantine: (text: string) => { ok: boolean; error?: string }
      }
    }
  }
}

export {}
