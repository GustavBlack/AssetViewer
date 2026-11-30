// Paths the renderer may read through `renderer:read-file`.
//
// The renderer never gets to name an arbitrary file: a path is added only when
// the user opened it (dialog, launch argument, second instance) or dropped it
// on the window (validated by the IPC handler). Paths are stored realpath'd so a
// symlink or junction cannot be used to reach a different file later.

import * as fs from 'fs'
import * as path from 'path'

const allowedFiles = new Set<string>()
const allowedRoots = new Set<string>()

function realpathOrNull(p: string): string | null {
  try {
    return fs.realpathSync(p)
  } catch {
    return null
  }
}

/** Allow one file, and the folder that holds it (for `model://` sidecars). */
export function allowReadPath(filePath: string): void {
  const real = realpathOrNull(filePath)
  if (!real) return
  allowedFiles.add(real)
  allowedRoots.add(path.dirname(real))
}

/** True only for a file the user opened or dropped in this session. */
export function isReadAllowed(filePath: string): boolean {
  const real = realpathOrNull(filePath)
  return real !== null && allowedFiles.has(real)
}

/** True only for a folder that holds an allowed file. */
export function isRootAllowed(dirPath: string): boolean {
  const real = realpathOrNull(dirPath)
  return real !== null && allowedRoots.has(real)
}

/** Test hook: forget every allowed path. */
export function clearReadAllowlist(): void {
  allowedFiles.clear()
  allowedRoots.clear()
}
