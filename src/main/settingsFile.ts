// 0.6.0: the settings file on disk (settings.json in the app data folder).
//
// The renderer owns the schema (app/state/settingsStore.ts); this module only
// moves text. Reads and writes are synchronous on purpose: the renderer calls
// them over synchronous IPC, so a setting change has reached the disk by the
// time the setter returns, and the first frame is drawn with the stored
// values. The file is ~1 KB.
//
// No Electron import here, so the functions are unit-tested against a temp
// folder (tests/settingsFile.test.ts). index.ts supplies the path.

import * as fs from 'fs'
import * as path from 'path'

export const SETTINGS_FILE_NAME = 'settings.json'
/** A settings blob is ~1 KB; anything this large is not one. */
export const SETTINGS_MAX_BYTES = 256 * 1024

export interface SettingsReadResult {
  ok: boolean
  /** null: no file yet. */
  text: string | null
  error?: string
}

export interface SettingsWriteResult {
  ok: boolean
  error?: string
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export function readSettingsFile(file: string): SettingsReadResult {
  try {
    return { ok: true, text: fs.readFileSync(file, 'utf8') }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { ok: true, text: null }
    return { ok: false, text: null, error: errorText(err) }
  }
}

/**
 * Replace the file atomically: write a sibling temp file, flush it to disk,
 * rename it over the target. A crash at any point leaves either the old file
 * or the new one, never a partial one.
 */
export function writeSettingsFile(file: string, text: string): SettingsWriteResult {
  if (typeof text !== 'string') return { ok: false, error: 'Settings must be text.' }
  if (Buffer.byteLength(text, 'utf8') > SETTINGS_MAX_BYTES) {
    return { ok: false, error: 'Settings are too large to save.' }
  }
  const tmp = `${file}.tmp`
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const fd = fs.openSync(tmp, 'w')
    try {
      fs.writeSync(fd, text, null, 'utf8')
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
    fs.renameSync(tmp, file)
    return { ok: true }
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true })
    } catch {
      // Nothing more to do; the next write replaces it.
    }
    return { ok: false, error: errorText(err) }
  }
}

/** Keep the one most recent unreadable file beside the real one, for the owner. */
export function quarantineSettingsText(file: string, text: string): SettingsWriteResult {
  if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > SETTINGS_MAX_BYTES) {
    return { ok: false, error: 'Nothing to keep.' }
  }
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(`${file}.corrupt`, text, 'utf8')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: errorText(err) }
  }
}
