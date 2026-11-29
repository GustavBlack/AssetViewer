import { app, safeStorage } from 'electron'
import * as path from 'path'
import * as os from 'os'

/**
 * Determine portable vs installed paths.
 * When running as a portable EXE, store app data in a sibling "data" folder.
 */
export function getPortableAppData(): string | null {
  const exePath = app.getPath('exe')
  if (!exePath) return null

  // Check if running as portable (electron-builder sets PORTABLE_EXECUTABLE_DIR)
  const portableDir = process.env.PORTABLE_EXECUTABLE_DIR
  if (portableDir) {
    const dataDir = path.join(portableDir, 'data')
    return dataDir
  }

  // Fallback: check if EXE is in a portable-style directory
  const exeDir = path.dirname(exePath)
  const siblingData = path.join(exeDir, 'data')
  return siblingData
}

export function getAppDataPath(): string {
  const portable = getPortableAppData()
  if (portable) {
    return portable
  }
  return app.getPath('appData')
}

export function getSessionDataPath(): string {
  const portable = getPortableAppData()
  if (portable) {
    return path.join(portable, 'session-data')
  }
  return app.getPath('sessionData')
}
