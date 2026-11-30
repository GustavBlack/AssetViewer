import { app } from 'electron'
import * as fs from 'fs'
import { pickModelPathFromArgv } from './launchArgs'
import { allowReadPath } from './readAllowlist'

/**
 * Ensure only one instance of the app runs.
 * When a second instance is launched, forward the file path to the first instance.
 */
export function setupSingleInstance(win: Electron.BrowserWindow): void {
  const gotLock = app.requestSingleInstanceLock()

  if (!gotLock) {
    app.quit()
    return
  }

  app.on('second-instance', (_event, commandLine) => {
    // Someone tried to run a second instance
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()

      // Forward file path from command line (e.g., double-click from Explorer).
      // Same resolution as first launch: registry-derived extension set,
      // existence-checked — not a hardcoded list.
      const filePath = pickModelPathFromArgv(commandLine, (p) => {
        try {
          return fs.existsSync(p)
        } catch {
          return false
        }
      })
      if (filePath) {
        allowReadPath(filePath)
        win.webContents.send('main:file-open', filePath)
      }
    }
  })
}
