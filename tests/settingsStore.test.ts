// 0.6.0: settingsStore — schema v2 (src/renderer/app/state/settingsStore.ts).
// Pure, with an injected backend and timer. Persistence is proven by round
// trip: write through one store, read back through a fresh one.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as path from 'node:path'
import {
  ENVIRONMENT_KEYS,
  LEGACY_SETTINGS_KEY,
  LIVE_WRITE_INTERVAL_MS,
  NAVIGATION_KEYS,
  SETTINGS_DEFAULTS,
  SETTINGS_VERSION,
  TONE_MAPPING_KEYS,
  VIEWER_KEYS,
  WRITE_RETRY_MS,
  SettingsStore,
  bridgeBackend,
  type SettingKey,
  type Settings,
  type SettingsBackend,
} from '../src/renderer/app/state/settingsStore'
import { TONE_MAPPING_OPTIONS } from '../src/renderer/viewer/toneMapping'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

class FakeFile implements SettingsBackend {
  text: string | null = null
  writes = 0
  quarantined: string[] = []
  failWrites = false
  failReads = false

  read(): string | null {
    if (this.failReads) throw new Error('read blocked')
    return this.text
  }

  write(text: string): void {
    if (this.failWrites) throw new Error('disk full')
    this.text = text
    this.writes++
  }

  quarantine(text: string): void {
    this.quarantined.push(text)
  }

  json(): Record<string, unknown> {
    return JSON.parse(this.text ?? 'null')
  }
}

/** Manual timer: nothing fires until the test says so. */
class FakeTimers {
  private next = 1
  private readonly pending = new Map<number, { fn: () => void; ms: number }>()
  set = (fn: () => void, ms: number): unknown => {
    const id = this.next++
    this.pending.set(id, { fn, ms })
    return id
  }
  clear = (handle: unknown): void => {
    this.pending.delete(handle as number)
  }
  delays(): number[] {
    return [...this.pending.values()].map((t) => t.ms)
  }
  fire(): void {
    const due = [...this.pending.entries()]
    this.pending.clear()
    for (const [, t] of due) t.fn()
  }
}

function open(file: FakeFile, extra: { legacy?: () => string | null; timers?: FakeTimers } = {}): SettingsStore {
  const timers = extra.timers ?? new FakeTimers()
  return new SettingsStore(file, { legacy: extra.legacy, setTimer: timers.set, clearTimer: timers.clear })
}

/** A value that differs from the default, for every key. */
const CHANGED: Settings = {
  gamepadEnabled: true,
  invertLookY: true,
  spaceMouseEnabled: false,
  spaceMouseSpeed: 2.4,
  spaceMouseCurve: 2.2,
  spaceMouseSpeedRight: 0.5,
  spaceMouseSpeedUp: 3.1,
  spaceMouseSpeedForward: 1.6,
  spaceMouseSpeedTurn: 0.7,
  spaceMouseSpeedTilt: 1.9,
  environment: 'neon_photostudio_1k',
  environmentAsBackground: true,
  backgroundBlur: true,
  exposure: 1.75,
  intensity: 0.4,
  rotation: 210,
  shaded: false,
  normals: true,
  wireframe: true,
  gridVisible: false,
  axesVisible: true,
  pointSize: 7.5,
  background: 'greige',
  gridCells: 12,
  gridCellScale: 2.5,
  toneMapping: 'cineon',
  shadows: 'hard',
  aoEnabled: true,
  aoIntensity: 0.33,
  bloomEnabled: true,
  bloomIntensity: 0.6,
  orientation: [Math.SQRT1_2, 0, 0, Math.SQRT1_2],
  panelsCollapsed: {
    outliner: true,
    lighting: false,
    visualization: false,
    rendering: false,
    orientation: false,
    export: false,
  },
}

// ---- defaults ---------------------------------------------------------------

test('a first run yields the shipped defaults and writes a clean file', () => {
  const file = new FakeFile()
  const store = open(file)
  assert.deepEqual(store.all(), SETTINGS_DEFAULTS)
  assert.equal(store.loadReport.source, 'defaults')
  assert.equal(file.json().version, SETTINGS_VERSION)
  assert.equal(file.writes, 1)
})

test('shipped defaults: AO off, bloom off, PBR Neutral, SpaceMouse on, gamepad off', () => {
  assert.equal(SETTINGS_DEFAULTS.aoEnabled, false)
  assert.equal(SETTINGS_DEFAULTS.bloomEnabled, false)
  assert.equal(SETTINGS_DEFAULTS.toneMapping, 'pbr-neutral')
  assert.equal(SETTINGS_DEFAULTS.spaceMouseEnabled, true)
  assert.equal(SETTINGS_DEFAULTS.gamepadEnabled, false)
  assert.equal(SETTINGS_DEFAULTS.gridCells, 40)
  assert.equal(SETTINGS_DEFAULTS.gridCellScale, 1)
})

test('the option lists match the controls they validate', () => {
  const html = readFileSync(path.join(ROOT, 'src', 'renderer', 'index.html'), 'utf8')
  const options = (id: string): string[] => {
    const select = html.match(new RegExp(`<select id="${id}"[^>]*>([\\s\\S]*?)</select>`))
    assert.ok(select, `#${id} is in index.html`)
    return [...select![1].matchAll(/<option value="([^"]+)"/g)].map((m) => m[1])
  }
  assert.deepEqual(options('light-env'), [...ENVIRONMENT_KEYS])
  assert.deepEqual(
    TONE_MAPPING_OPTIONS.map((o) => o.key),
    [...TONE_MAPPING_KEYS]
  )
})

test('viewer keys and navigation keys partition the schema', () => {
  const all = Object.keys(SETTINGS_DEFAULTS).sort()
  assert.deepEqual([...VIEWER_KEYS, ...NAVIGATION_KEYS].sort(), all)
})

// ---- write-through, proven by round trip ------------------------------------

test('every setter writes through and survives a fresh store', () => {
  for (const key of Object.keys(CHANGED) as SettingKey[]) {
    const file = new FakeFile()
    const first = open(file)
    const before = file.writes
    first.set(key, CHANGED[key] as never)
    assert.equal(file.writes, before + 1, `${key}: one write per set`)

    const second = open(file)
    assert.deepEqual(second.get(key), CHANGED[key], `${key}: read back`)
    assert.equal(second.loadReport.source, 'file')
    assert.equal(second.loadReport.rewritten, false, `${key}: a clean file is not rewritten on load`)
    for (const other of Object.keys(CHANGED) as SettingKey[]) {
      if (other !== key) assert.deepEqual(second.get(other), SETTINGS_DEFAULTS[other], `${key} left ${other} alone`)
    }
  }
})

test('all keys together round-trip', () => {
  const file = new FakeFile()
  const first = open(file)
  for (const key of Object.keys(CHANGED) as SettingKey[]) first.set(key, CHANGED[key] as never)
  assert.deepEqual(open(file).all(), CHANGED)
})

test('get() hands out copies, not the stored objects', () => {
  const store = open(new FakeFile())
  const panels = store.get('panelsCollapsed')
  panels.lighting = false
  assert.equal(store.get('panelsCollapsed').lighting, true)
  const q = store.get('orientation')
  q[0] = 9
  assert.deepEqual(store.get('orientation'), [0, 0, 0, 1])
})

test('reset restores the named keys only, and writes', () => {
  const file = new FakeFile()
  const store = open(file)
  for (const key of Object.keys(CHANGED) as SettingKey[]) store.set(key, CHANGED[key] as never)
  store.reset(VIEWER_KEYS)
  const again = open(file)
  for (const key of VIEWER_KEYS) assert.deepEqual(again.get(key), SETTINGS_DEFAULTS[key], key)
  for (const key of NAVIGATION_KEYS) assert.deepEqual(again.get(key), CHANGED[key], key)
})

test('an out-of-range number is clamped, an invalid value keeps the last good one', () => {
  const store = open(new FakeFile())
  assert.equal(store.set('exposure', 99), 3)
  assert.equal(store.set('gridCells', 7.6), 8)
  store.set('toneMapping', 'cineon')
  assert.equal(store.set('toneMapping', 'no-such-mapping'), 'cineon')
  assert.equal(store.set('exposure', Number.NaN), 3)
})

// ---- live (slider) writes ---------------------------------------------------

test('setLive keeps the value at once and writes on the interval, commit flushes', () => {
  const file = new FakeFile()
  const timers = new FakeTimers()
  const store = open(file, { timers })
  const before = file.writes

  store.setLive('exposure', 1.1)
  store.setLive('exposure', 1.2)
  store.setLive('exposure', 1.3)
  assert.equal(store.get('exposure'), 1.3)
  assert.equal(file.writes, before, 'nothing written inside the interval')
  assert.deepEqual(timers.delays(), [LIVE_WRITE_INTERVAL_MS])

  timers.fire()
  assert.equal(file.writes, before + 1)
  assert.equal(open(file).get('exposure'), 1.3)

  store.setLive('exposure', 2)
  assert.equal(store.commit(), true)
  assert.equal(file.writes, before + 2)
  assert.deepEqual(timers.delays(), [], 'commit cancels the pending live write')
  assert.equal(open(file).get('exposure'), 2)
})

// ---- migration --------------------------------------------------------------

test('a v1 file migrates with its values intact; new keys take the defaults', () => {
  const file = new FakeFile()
  file.text = JSON.stringify({ version: 1, gamepadEnabled: true, invertLookY: true })
  const store = open(file)
  assert.equal(store.get('gamepadEnabled'), true)
  assert.equal(store.get('invertLookY'), true)
  assert.equal(store.get('toneMapping'), 'pbr-neutral')
  assert.equal(store.loadReport.storedVersion, 1)
  assert.equal(store.loadReport.rewritten, true)
  assert.equal(file.json().version, SETTINGS_VERSION)
  assert.equal(file.json().gamepadEnabled, true)
})

test('the pre-0.6.0 localStorage value is imported once when no file exists', () => {
  const file = new FakeFile()
  let reads = 0
  const legacy = (): string | null => {
    reads++
    return JSON.stringify({ version: 1, gamepadEnabled: true, invertLookY: false })
  }
  const first = open(file, { legacy })
  assert.equal(first.loadReport.source, 'legacy')
  assert.equal(first.get('gamepadEnabled'), true)
  assert.equal(file.json().gamepadEnabled, true)

  // The file exists now: the legacy value is not consulted again, so a later
  // change is not overwritten by the old key.
  first.set('gamepadEnabled', false)
  const second = open(file, { legacy })
  assert.equal(reads, 1)
  assert.equal(second.get('gamepadEnabled'), false)
  assert.equal(LEGACY_SETTINGS_KEY, 'assetviewer.settings.v1')
})

test('a corrupt legacy value is ignored', () => {
  const file = new FakeFile()
  const store = open(file, { legacy: () => 'not json {' })
  assert.deepEqual(store.all(), SETTINGS_DEFAULTS)
  assert.deepEqual(file.quarantined, [], 'only the file itself is quarantined')
})

test('a stored tone mapping is never remapped on load', () => {
  for (const key of TONE_MAPPING_KEYS) {
    const file = new FakeFile()
    file.text = JSON.stringify({ version: SETTINGS_VERSION, toneMapping: key })
    assert.equal(open(file).get('toneMapping'), key)
  }
})

// ---- newer version, unknown keys --------------------------------------------

test('a newer file is tolerated: matching keys are read, nothing is wiped', () => {
  const file = new FakeFile()
  file.text = JSON.stringify({
    version: SETTINGS_VERSION + 5,
    exposure: 2.25,
    aoEnabled: true,
    holographicMode: { depth: 3 },
    toneMapping: 'a-mapping-from-the-future',
  })
  const store = open(file)
  assert.equal(store.get('exposure'), 2.25)
  assert.equal(store.get('aoEnabled'), true)
  assert.equal(store.get('toneMapping'), 'pbr-neutral', 'a value this build cannot use defaults')
  assert.deepEqual(file.json().holographicMode, { depth: 3 }, 'unknown key kept on rewrite')
})

test('unknown keys survive every later write', () => {
  const file = new FakeFile()
  file.text = JSON.stringify({ version: SETTINGS_VERSION, futureKey: [1, 2, 3], exposure: 1.5 })
  const store = open(file)
  store.set('bloomEnabled', true)
  store.reset(VIEWER_KEYS)
  assert.deepEqual(file.json().futureKey, [1, 2, 3])
  assert.deepEqual(open(file).all(), SETTINGS_DEFAULTS)
})

// ---- self-healing -----------------------------------------------------------

test('unparseable text self-heals: defaults, the bad text kept aside, a clean file written', () => {
  for (const bad of ['not json {', '', '[1,2,3]', 'null', '"text"', '{"version": 2, "exposure": 1.']) {
    const file = new FakeFile()
    file.text = bad
    const store = open(file)
    assert.deepEqual(store.all(), SETTINGS_DEFAULTS, JSON.stringify(bad))
    assert.equal(store.loadReport.corrupt, true)
    assert.deepEqual(file.quarantined, [bad])
    assert.equal(file.json().version, SETTINGS_VERSION)

    // The next real change lands on a good file.
    store.set('exposure', 2)
    assert.equal(open(file).get('exposure'), 2)
    assert.equal(open(file).loadReport.corrupt, false)
  }
})

test('a wrong-typed value resets that key alone', () => {
  const file = new FakeFile()
  file.text = JSON.stringify({
    version: SETTINGS_VERSION,
    exposure: 'bright',
    aoEnabled: 'yes',
    orientation: [0, 0, 0],
    panelsCollapsed: 'all',
    intensity: 2.5,
    bloomEnabled: true,
    background: 'stone',
  })
  const store = open(file)
  assert.deepEqual([...store.loadReport.repaired].sort(), ['aoEnabled', 'exposure', 'orientation', 'panelsCollapsed'])
  assert.equal(store.get('exposure'), SETTINGS_DEFAULTS.exposure)
  assert.equal(store.get('intensity'), 2.5)
  assert.equal(store.get('bloomEnabled'), true)
  assert.equal(store.get('background'), 'stone')
  assert.equal(store.loadReport.corrupt, false)
  assert.deepEqual(file.quarantined, [])
  assert.equal(file.json().exposure, SETTINGS_DEFAULTS.exposure, 'the repair is written back')
})

test('a partial file is completed, keeping what it had', () => {
  const file = new FakeFile()
  file.text = JSON.stringify({ version: SETTINGS_VERSION, rotation: 90 })
  const store = open(file)
  assert.equal(store.get('rotation'), 90)
  assert.equal(store.loadReport.rewritten, true)
  assert.deepEqual(Object.keys(file.json()).sort(), ['version', ...Object.keys(SETTINGS_DEFAULTS)].sort())
})

test('panel state: known panels default when absent, other names are kept', () => {
  const file = new FakeFile()
  file.text = JSON.stringify({ version: SETTINGS_VERSION, panelsCollapsed: { lighting: false, futurePanel: true, export: 7 } })
  const panels = open(file).get('panelsCollapsed')
  assert.equal(panels.lighting, false)
  assert.equal(panels.futurePanel, true)
  assert.equal(panels.export, true, 'a non-boolean entry falls back to the default')
  assert.equal(panels.outliner, false)
})

// ---- failures ---------------------------------------------------------------

test('a failed write is kept in memory, reported, retried, and then cleared', () => {
  const file = new FakeFile()
  const timers = new FakeTimers()
  const store = open(file, { timers })
  let notices = 0
  store.onStatus(() => notices++)

  file.failWrites = true
  store.set('exposure', 2.5)
  assert.equal(store.get('exposure'), 2.5, 'the session keeps the value')
  assert.equal(store.lastError, 'disk full')
  assert.equal(notices, 1)
  assert.deepEqual(timers.delays(), [WRITE_RETRY_MS])
  assert.notEqual(open(file).get('exposure'), 2.5, 'nothing reached the file yet')

  // The timer retries; still failing, it re-arms without a second notice.
  timers.fire()
  assert.equal(notices, 1)
  assert.deepEqual(timers.delays(), [WRITE_RETRY_MS])

  file.failWrites = false
  timers.fire()
  assert.equal(store.lastError, null)
  assert.equal(notices, 2)
  assert.equal(open(file).get('exposure'), 2.5, 'the retry carried the earlier change')
})

test('a failed write is also retried by the next change', () => {
  const file = new FakeFile()
  const store = open(file)
  file.failWrites = true
  store.set('exposure', 2.5)
  file.failWrites = false
  store.set('aoEnabled', true)
  const again = open(file)
  assert.equal(again.get('exposure'), 2.5)
  assert.equal(again.get('aoEnabled'), true)
  assert.equal(store.lastError, null)
})

test('a read that throws leaves the file alone and reports the error', () => {
  const file = new FakeFile()
  file.text = JSON.stringify({ version: SETTINGS_VERSION, exposure: 2 })
  file.failReads = true
  const store = open(file, { legacy: () => JSON.stringify({ version: 1, gamepadEnabled: true }) })
  assert.deepEqual(store.all(), SETTINGS_DEFAULTS)
  assert.equal(store.lastError, 'read blocked')
  assert.equal(file.writes, 0, 'an unreadable file is not overwritten with defaults')
})

test('no backend: defaults, setters work in memory, nothing throws', () => {
  const store = new SettingsStore(null)
  store.set('exposure', 2)
  store.setLive('intensity', 0.5)
  assert.equal(store.commit(), false)
  assert.equal(store.get('exposure'), 2)
  assert.equal(store.get('intensity'), 0.5)
})

test('the bridge backend turns a failed result into an error', () => {
  const backend = bridgeBackend({
    read: () => ({ ok: false, text: null, error: 'EACCES' }),
    write: () => ({ ok: false, error: 'EROFS' }),
    quarantine: () => ({ ok: true }),
  })
  assert.throws(() => backend.read(), /EACCES/)
  assert.throws(() => backend.write('{}'), /EROFS/)
  const ok = bridgeBackend({
    read: () => ({ ok: true, text: null }),
    write: () => ({ ok: true }),
    quarantine: () => ({ ok: true }),
  })
  assert.equal(ok.read(), null)
})

test('serialize() is stable and ends with a newline', () => {
  const store = open(new FakeFile())
  const text = store.serialize()
  assert.ok(text.endsWith('}\n'))
  assert.equal(text, store.serialize())
  assert.equal(JSON.parse(text).version, SETTINGS_VERSION)
})
