// 0.6.0: the settings file on disk (src/main/settingsFile.ts) and the store
// on top of it — the real-file half of the persistence contract.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  SETTINGS_FILE_NAME,
  SETTINGS_MAX_BYTES,
  quarantineSettingsText,
  readSettingsFile,
  writeSettingsFile,
} from '../src/main/settingsFile'
import {
  SETTINGS_DEFAULTS,
  SETTINGS_VERSION,
  SettingsStore,
  bridgeBackend,
} from '../src/renderer/app/state/settingsStore'

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'assetviewer-settings-'))
}

/** The store wired to a real file the way the app wires it (minus the IPC hop). */
function openStore(file: string): SettingsStore {
  return new SettingsStore(
    bridgeBackend({
      read: () => readSettingsFile(file),
      write: (text) => writeSettingsFile(file, text),
      quarantine: (text) => quarantineSettingsText(file, text),
    })
  )
}

test('a missing file reads as "nothing stored", not as an error', () => {
  const dir = tempDir()
  assert.deepEqual(readSettingsFile(path.join(dir, SETTINGS_FILE_NAME)), { ok: true, text: null })
})

test('write creates the folder, replaces the file, and leaves no temp file', () => {
  const dir = tempDir()
  const file = path.join(dir, 'nested', 'deeper', SETTINGS_FILE_NAME)
  assert.deepEqual(writeSettingsFile(file, 'one'), { ok: true })
  assert.deepEqual(writeSettingsFile(file, 'two'), { ok: true })
  assert.equal(fs.readFileSync(file, 'utf8'), 'two')
  assert.deepEqual(fs.readdirSync(path.dirname(file)), [SETTINGS_FILE_NAME])
})

test('a write that cannot complete reports it and leaves the old file whole', () => {
  const dir = tempDir()
  const file = path.join(dir, SETTINGS_FILE_NAME)
  writeSettingsFile(file, 'good')
  // A directory where the temp file must go makes the write fail before the rename.
  fs.mkdirSync(`${file}.tmp`)
  const result = writeSettingsFile(file, 'new')
  assert.equal(result.ok, false)
  assert.ok(result.error)
  assert.equal(fs.readFileSync(file, 'utf8'), 'good')
})

test('oversized or non-text input is refused', () => {
  const dir = tempDir()
  const file = path.join(dir, SETTINGS_FILE_NAME)
  assert.equal(writeSettingsFile(file, 'x'.repeat(SETTINGS_MAX_BYTES + 1)).ok, false)
  assert.equal(writeSettingsFile(file, 42 as unknown as string).ok, false)
  assert.equal(fs.existsSync(file), false)
})

test('an unreadable path is an error, not "nothing stored"', () => {
  const dir = tempDir()
  // Reading a directory as a file fails with something other than ENOENT.
  const result = readSettingsFile(dir)
  assert.equal(result.ok, false)
  assert.equal(result.text, null)
})

test('store on a real file: change, reopen, read back', () => {
  const file = path.join(tempDir(), SETTINGS_FILE_NAME)
  const first = openStore(file)
  first.set('toneMapping', 'aces')
  first.set('gridCells', 64)
  first.set('panelsCollapsed', { ...first.get('panelsCollapsed'), rendering: false })

  const second = openStore(file)
  assert.equal(second.get('toneMapping'), 'aces')
  assert.equal(second.get('gridCells'), 64)
  assert.equal(second.get('panelsCollapsed').rendering, false)
  assert.equal(second.loadReport.rewritten, false)
})

test('a hand-corrupted file self-heals and the next change persists cleanly', () => {
  const file = path.join(tempDir(), SETTINGS_FILE_NAME)
  openStore(file).set('exposure', 2)

  fs.writeFileSync(file, '{"version": 2, "exposure": 2, "toneMap', 'utf8')
  const healed = openStore(file)
  assert.deepEqual(healed.all(), SETTINGS_DEFAULTS)
  assert.equal(healed.loadReport.corrupt, true)
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).version, SETTINGS_VERSION)
  assert.equal(fs.readFileSync(`${file}.corrupt`, 'utf8'), '{"version": 2, "exposure": 2, "toneMap')

  healed.set('bloomEnabled', true)
  const after = openStore(file)
  assert.equal(after.get('bloomEnabled'), true)
  assert.equal(after.loadReport.corrupt, false)
})

test('a v1 file on disk migrates with its values intact', () => {
  const file = path.join(tempDir(), SETTINGS_FILE_NAME)
  fs.writeFileSync(file, JSON.stringify({ version: 1, gamepadEnabled: true, invertLookY: true }), 'utf8')
  const store = openStore(file)
  assert.equal(store.get('gamepadEnabled'), true)
  assert.equal(store.get('invertLookY'), true)
  const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.equal(onDisk.version, SETTINGS_VERSION)
  assert.equal(onDisk.gamepadEnabled, true)
})
