// 0.6.0: the app's persisted settings (schema v2).
//
// The contract, permanent from this version on:
//
//  - Forward-only, translate-don't-discard. A stored blob at an older version
//    is migrated step by step (MIGRATIONS) into the current schema. A key that
//    is present and valid keeps its value; a missing key takes the shipped
//    default; a deprecated key is dropped by the migration that retires it.
//    A blob at a NEWER version (the user downgraded the app) is read too:
//    what validates is used, the rest defaults, nothing is wiped.
//  - Unknown keys are kept verbatim on rewrite, so a newer build's keys
//    survive a round trip through an older one. The file is stamped with the
//    running build's version; migrations therefore have to be safe to run
//    again on data that already passed through them.
//  - Write-through. `set()` returns after the backend has written. `setLive()`
//    (slider drags) writes at most once per LIVE_WRITE_INTERVAL_MS and
//    `commit()` flushes; a kill loses at most the in-flight change.
//  - Self-healing. Unparseable text → defaults, the bad text handed to the
//    backend's `quarantine`. A parseable blob with a bad value → that key
//    alone resets. Either way a clean file is written at once.
//  - A failed write keeps the value in memory, is retried on the next change
//    and on a timer, and is reported through `lastError` / `onStatus`.
//
// Pure: no DOM, no Electron. The file bridge and the timer are injected
// (tests/settingsStore.test.ts); `createAppSettingsStore` wires the real ones.

import {
  SPACEMOUSE_TUNING_DEFAULTS,
  SPACEMOUSE_TUNING_RANGE,
  type SpaceMouseTuning,
} from '../../viewer/controls/spaceMouseMath'

export const SETTINGS_VERSION = 2

/** The 0.4.0–0.5.1 store: one localStorage key, imported once into the file. */
export const LEGACY_SETTINGS_KEY = 'assetviewer.settings.v1'

export const ENVIRONMENT_KEYS = [
  'studio_small_06_1k',
  'blue_photo_studio_1k',
  'brown_photostudio_02_1k',
  'ferndale_studio_01_1k',
  'ferndale_studio_07_1k',
  'ferndale_studio_08_1k',
  'ferndale_studio_12_1k',
  'monochrome_studio_02_1k',
  'neon_photostudio_1k',
  'none',
] as const

export const BACKGROUND_KEYS = ['dark', 'stone', 'greige'] as const
export const TONE_MAPPING_KEYS = ['none', 'linear', 'cineon', 'aces', 'pbr-neutral'] as const
export const SHADOW_KEYS = ['soft', 'hard', 'none'] as const

/** Sidebar panels, by their `data-panel` name → collapsed. */
export type PanelsCollapsed = Record<string, boolean>

/** The orientation correction as a unit quaternion [x, y, z, w]. */
export type QuaternionTuple = [number, number, number, number]

export interface Settings {
  // Navigation
  gamepadEnabled: boolean
  invertLookY: boolean
  spaceMouseEnabled: boolean
  /** SpaceMouse sensitivity: a speed multiplier for all axes, the response curve, and one multiplier per axis. */
  spaceMouseSpeed: number
  spaceMouseCurve: number
  spaceMouseSpeedRight: number
  spaceMouseSpeedUp: number
  spaceMouseSpeedForward: number
  spaceMouseSpeedTurn: number
  spaceMouseSpeedTilt: number
  // Lighting
  environment: string
  environmentAsBackground: boolean
  backgroundBlur: boolean
  exposure: number
  intensity: number
  rotation: number
  // Visualization
  shaded: boolean
  normals: boolean
  wireframe: boolean
  gridVisible: boolean
  axesVisible: boolean
  pointSize: number
  background: string
  gridCells: number
  gridCellScale: number
  // Rendering
  toneMapping: string
  shadows: string
  aoEnabled: boolean
  aoIntensity: number
  bloomEnabled: boolean
  bloomIntensity: number
  // Orientation
  orientation: QuaternionTuple
  // Sidebar
  panelsCollapsed: PanelsCollapsed
}

export type SettingKey = keyof Settings

const DEFAULT_PANELS: PanelsCollapsed = {
  outliner: false,
  lighting: true,
  visualization: true,
  rendering: true,
  orientation: true,
  export: true,
}

/** Shipped defaults: first run and Reset. */
export const SETTINGS_DEFAULTS: Readonly<Settings> = Object.freeze({
  gamepadEnabled: false,
  invertLookY: false,
  spaceMouseEnabled: true,
  spaceMouseSpeed: SPACEMOUSE_TUNING_DEFAULTS.speed,
  spaceMouseCurve: SPACEMOUSE_TUNING_DEFAULTS.curve,
  spaceMouseSpeedRight: SPACEMOUSE_TUNING_DEFAULTS.right,
  spaceMouseSpeedUp: SPACEMOUSE_TUNING_DEFAULTS.up,
  spaceMouseSpeedForward: SPACEMOUSE_TUNING_DEFAULTS.forward,
  spaceMouseSpeedTurn: SPACEMOUSE_TUNING_DEFAULTS.turn,
  spaceMouseSpeedTilt: SPACEMOUSE_TUNING_DEFAULTS.tilt,
  environment: 'studio_small_06_1k',
  environmentAsBackground: false,
  backgroundBlur: false,
  exposure: 1.0,
  intensity: 1.2,
  rotation: 45,
  shaded: true,
  normals: false,
  wireframe: false,
  gridVisible: true,
  axesVisible: false,
  pointSize: 2,
  background: 'dark',
  gridCells: 40,
  gridCellScale: 1,
  toneMapping: 'pbr-neutral',
  shadows: 'soft',
  aoEnabled: false,
  aoIntensity: 0.85,
  bloomEnabled: false,
  bloomIntensity: 0.15,
  orientation: [0, 0, 0, 1] as QuaternionTuple,
  panelsCollapsed: DEFAULT_PANELS,
})

/** Navigation settings have their own reset in the Settings window. */
/**
 * SpaceMouse sensitivity: the setting that holds each field of the viewer's
 * SpaceMouseTuning.
 */
export const SPACEMOUSE_TUNING_SETTINGS = {
  speed: 'spaceMouseSpeed',
  curve: 'spaceMouseCurve',
  right: 'spaceMouseSpeedRight',
  up: 'spaceMouseSpeedUp',
  forward: 'spaceMouseSpeedForward',
  turn: 'spaceMouseSpeedTurn',
  tilt: 'spaceMouseSpeedTilt',
} as const satisfies Record<keyof SpaceMouseTuning, SettingKey>

export const NAVIGATION_KEYS: readonly SettingKey[] = [
  'gamepadEnabled',
  'invertLookY',
  'spaceMouseEnabled',
  ...Object.values(SPACEMOUSE_TUNING_SETTINGS),
]

/** Everything "Reset viewer preferences" restores. */
export const VIEWER_KEYS: readonly SettingKey[] = (Object.keys(SETTINGS_DEFAULTS) as SettingKey[]).filter(
  (key) => !NAVIGATION_KEYS.includes(key)
)

// ===== Validation ============================================================

/** Returns the usable value, or `undefined` when the stored one is unusable. */
type Validator<T> = (value: unknown) => T | undefined

const bool: Validator<boolean> = (v) => (typeof v === 'boolean' ? v : undefined)

function numberIn(min: number, max: number, integer = false): Validator<number> {
  return (v) => {
    if (typeof v !== 'number' || !Number.isFinite(v)) return undefined
    const n = integer ? Math.round(v) : v
    // Out of range is a usable value in the wrong place: clamp, don't reset.
    return Math.min(max, Math.max(min, n))
  }
}

function oneOf(keys: readonly string[]): Validator<string> {
  return (v) => (typeof v === 'string' && keys.includes(v) ? v : undefined)
}

const quaternion: Validator<QuaternionTuple> = (v) => {
  if (!Array.isArray(v) || v.length !== 4) return undefined
  if (!v.every((n) => typeof n === 'number' && Number.isFinite(n))) return undefined
  const len = Math.hypot(v[0], v[1], v[2], v[3])
  if (len < 1e-6) return undefined
  // Already unit length (to rounding): keep the stored digits, so a clean file
  // reads back identical and is not rewritten on every load.
  if (Math.abs(len - 1) < 1e-9) return [v[0], v[1], v[2], v[3]]
  return [v[0] / len, v[1] / len, v[2] / len, v[3] / len]
}

const panels: Validator<PanelsCollapsed> = (v) => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return undefined
  // Known panels default when absent; other names are kept as stored.
  const out: PanelsCollapsed = { ...DEFAULT_PANELS }
  for (const [name, collapsed] of Object.entries(v as Record<string, unknown>)) {
    if (typeof collapsed === 'boolean') out[name] = collapsed
  }
  return out
}

const spaceMouseGain = numberIn(SPACEMOUSE_TUNING_RANGE.gainMin, SPACEMOUSE_TUNING_RANGE.gainMax)

const VALIDATORS: { [K in SettingKey]: Validator<Settings[K]> } = {
  gamepadEnabled: bool,
  invertLookY: bool,
  spaceMouseEnabled: bool,
  spaceMouseSpeed: spaceMouseGain,
  spaceMouseCurve: numberIn(SPACEMOUSE_TUNING_RANGE.curveMin, SPACEMOUSE_TUNING_RANGE.curveMax),
  spaceMouseSpeedRight: spaceMouseGain,
  spaceMouseSpeedUp: spaceMouseGain,
  spaceMouseSpeedForward: spaceMouseGain,
  spaceMouseSpeedTurn: spaceMouseGain,
  spaceMouseSpeedTilt: spaceMouseGain,
  environment: oneOf(ENVIRONMENT_KEYS),
  environmentAsBackground: bool,
  backgroundBlur: bool,
  exposure: numberIn(0, 3),
  intensity: numberIn(0, 3),
  rotation: numberIn(0, 360),
  shaded: bool,
  normals: bool,
  wireframe: bool,
  gridVisible: bool,
  axesVisible: bool,
  pointSize: numberIn(0.5, 20),
  background: oneOf(BACKGROUND_KEYS),
  gridCells: numberIn(2, 400, true),
  gridCellScale: numberIn(0.01, 100),
  toneMapping: oneOf(TONE_MAPPING_KEYS),
  shadows: oneOf(SHADOW_KEYS),
  aoEnabled: bool,
  aoIntensity: numberIn(0, 1),
  bloomEnabled: bool,
  bloomIntensity: numberIn(0, 1),
  orientation: quaternion,
  panelsCollapsed: panels,
}

const SETTING_KEYS = Object.keys(VALIDATORS) as SettingKey[]

function cloneValue<T>(value: T): T {
  if (Array.isArray(value)) return [...value] as unknown as T
  if (typeof value === 'object' && value !== null) return { ...value }
  return value
}

function defaultsCopy(): Settings {
  const out = {} as Record<SettingKey, unknown>
  for (const key of SETTING_KEYS) out[key] = cloneValue(SETTINGS_DEFAULTS[key])
  return out as unknown as Settings
}

// ===== Migrations ============================================================

type RawBlob = Record<string, unknown>

/**
 * MIGRATIONS[n] turns a version-n blob into version n+1. Rules: rename,
 * translate, or delete a deprecated key — never reset a key that is present.
 * Each must be safe to run on data that already went through it.
 */
export const MIGRATIONS: Record<number, (raw: RawBlob) => RawBlob> = {
  // v1 (0.4.0–0.5.1) held `gamepadEnabled` and `invertLookY` only. Both carry
  // forward under the same names; every other v2 key is new and defaults.
  1: (raw) => ({ ...raw }),
}

function migrate(raw: RawBlob, fromVersion: number): RawBlob {
  let blob = raw
  for (let v = fromVersion; v < SETTINGS_VERSION; v++) {
    const step = MIGRATIONS[v]
    if (step) blob = step(blob)
  }
  return blob
}

// ===== Store =================================================================

/** Where the settings text lives. Either method may throw. */
export interface SettingsBackend {
  /** The stored text, or null when nothing is stored yet. */
  read(): string | null
  write(text: string): void
  /** Keep a copy of text that could not be parsed (optional). */
  quarantine?(text: string): void
}

export interface SettingsStoreOptions {
  /** The pre-0.6.0 localStorage value, read once when the file is absent. */
  legacy?: () => string | null
  /** Timer hooks (tests inject fakes). */
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}

export interface SettingsLoadReport {
  source: 'file' | 'legacy' | 'defaults'
  /** The stored `version`, when one was read. */
  storedVersion: number | null
  /** The stored text was not a JSON object. */
  corrupt: boolean
  /** Keys whose stored value was unusable and went back to the default. */
  repaired: SettingKey[]
  /** The file was rewritten during load. */
  rewritten: boolean
}

export const LIVE_WRITE_INTERVAL_MS = 100
export const WRITE_RETRY_MS = 1000

export class SettingsStore {
  readonly loadReport: SettingsLoadReport
  /** The last write failure, cleared by the next write that succeeds. */
  lastError: string | null = null

  private readonly backend: SettingsBackend | null
  private readonly values: Settings
  /** Keys this build does not know — written back untouched. */
  private readonly extras: RawBlob = {}
  private readonly statusListeners = new Set<() => void>()
  private readonly setTimer: (fn: () => void, ms: number) => unknown
  private readonly clearTimer: (handle: unknown) => void
  private liveTimer: unknown = null
  private retryTimer: unknown = null
  private dirty = false

  constructor(backend: SettingsBackend | null, options: SettingsStoreOptions = {}) {
    this.backend = backend
    this.setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
    this.clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>))
    this.values = defaultsCopy()
    this.loadReport = this.load(options.legacy)
  }

  private load(legacy?: () => string | null): SettingsLoadReport {
    const report: SettingsLoadReport = {
      source: 'defaults',
      storedVersion: null,
      corrupt: false,
      repaired: [],
      rewritten: false,
    }

    let text: string | null = null
    let readFailed = false
    if (this.backend) {
      try {
        text = this.backend.read()
      } catch (err) {
        readFailed = true
        this.lastError = errorText(err)
      }
    }
    if (text !== null) {
      report.source = 'file'
    } else if (!readFailed && legacy) {
      try {
        text = legacy()
      } catch {
        text = null
      }
      if (text !== null) report.source = 'legacy'
    }

    let needsWrite = report.source !== 'file'
    if (text !== null) {
      const raw = parseObject(text)
      if (!raw) {
        report.corrupt = true
        if (report.source === 'file') {
          try {
            this.backend?.quarantine?.(text)
          } catch {
            // The copy is a courtesy; the repair below does not depend on it.
          }
        }
        report.source = report.source === 'file' ? 'file' : 'defaults'
        needsWrite = true
      } else {
        const version = typeof raw.version === 'number' && Number.isInteger(raw.version) ? raw.version : null
        report.storedVersion = version
        // The legacy key never carried anything but v1 data.
        const from = report.source === 'legacy' ? 1 : version ?? SETTINGS_VERSION
        const blob = from < SETTINGS_VERSION ? migrate(raw, from) : raw
        for (const key of Object.keys(blob)) {
          if (key === 'version') continue
          if (!(key in VALIDATORS)) {
            // A legacy blob's stray keys are not this file's unknown keys.
            if (report.source === 'file') this.extras[key] = blob[key]
            continue
          }
          const k = key as SettingKey
          const value = (VALIDATORS[k] as Validator<unknown>)(blob[k])
          if (value === undefined) {
            report.repaired.push(k)
          } else {
            ;(this.values as unknown as RawBlob)[k] = value
            if (!sameValue(value, blob[k])) needsWrite = true
          }
        }
        if (version !== SETTINGS_VERSION) needsWrite = true
        if (report.repaired.length > 0) needsWrite = true
        if (SETTING_KEYS.some((key) => !(key in blob))) needsWrite = true
      }
    }

    // A read that threw (locked file, permissions) is not evidence that the
    // file is bad: leave it alone until the user changes something.
    if (needsWrite && !readFailed) report.rewritten = this.writeNow()
    return report
  }

  get<K extends SettingKey>(key: K): Settings[K] {
    return cloneValue(this.values[key])
  }

  all(): Settings {
    const out = {} as Record<SettingKey, unknown>
    for (const key of SETTING_KEYS) out[key] = cloneValue(this.values[key])
    return out as unknown as Settings
  }

  /** Validate, keep, and write through. Returns the value actually stored. */
  set<K extends SettingKey>(key: K, value: Settings[K]): Settings[K] {
    this.assign(key, value)
    this.cancelLive()
    this.writeNow()
    return this.get(key)
  }

  /**
   * For a control that fires continuously (a slider being dragged): the value
   * is kept at once and written at most every LIVE_WRITE_INTERVAL_MS. Call
   * `commit()` when the gesture ends.
   */
  setLive<K extends SettingKey>(key: K, value: Settings[K]): Settings[K] {
    this.assign(key, value)
    this.dirty = true
    if (this.liveTimer === null) {
      this.liveTimer = this.setTimer(() => {
        this.liveTimer = null
        if (this.dirty) this.writeNow()
      }, LIVE_WRITE_INTERVAL_MS)
    }
    return this.get(key)
  }

  /** Write anything `setLive` or a failed write left pending. */
  commit(): boolean {
    this.cancelLive()
    return this.dirty ? this.writeNow() : true
  }

  /** Back to the shipped defaults for `keys` (all keys when omitted). */
  reset(keys: readonly SettingKey[] = SETTING_KEYS): void {
    for (const key of keys) {
      ;(this.values as unknown as RawBlob)[key] = cloneValue(SETTINGS_DEFAULTS[key])
    }
    this.cancelLive()
    this.writeNow()
  }

  /** Called when `lastError` changes. */
  onStatus(listener: () => void): () => void {
    this.statusListeners.add(listener)
    return () => this.statusListeners.delete(listener)
  }

  /** The text a write produces (also what tests compare). */
  serialize(): string {
    const blob: RawBlob = { version: SETTINGS_VERSION, ...this.extras }
    for (const key of SETTING_KEYS) blob[key] = this.values[key]
    return JSON.stringify(blob, null, 2) + '\n'
  }

  private assign<K extends SettingKey>(key: K, value: Settings[K]): void {
    const valid = (VALIDATORS[key] as Validator<Settings[K]>)(value)
    // An invalid value from the app itself is a bug upstream; keep the last
    // good value rather than persisting it.
    if (valid === undefined) return
    this.values[key] = valid
  }

  private cancelLive(): void {
    if (this.liveTimer !== null) {
      this.clearTimer(this.liveTimer)
      this.liveTimer = null
    }
  }

  private writeNow(): boolean {
    if (!this.backend) {
      this.dirty = false
      return false
    }
    try {
      this.backend.write(this.serialize())
    } catch (err) {
      this.dirty = true
      this.setError(errorText(err))
      if (this.retryTimer === null) {
        this.retryTimer = this.setTimer(() => {
          this.retryTimer = null
          if (this.dirty) this.writeNow()
        }, WRITE_RETRY_MS)
      }
      return false
    }
    this.dirty = false
    if (this.retryTimer !== null) {
      this.clearTimer(this.retryTimer)
      this.retryTimer = null
    }
    this.setError(null)
    return true
  }

  private setError(message: string | null): void {
    if (this.lastError === message) return
    this.lastError = message
    for (const listener of this.statusListeners) listener()
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function parseObject(text: string): RawBlob | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null
  return parsed as RawBlob
}

function sameValue(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b)
}

// ===== App wiring ============================================================

/** What the preload bridge exposes (src/preload/index.ts). */
export interface SettingsBridge {
  read(): { ok: boolean; text: string | null; error?: string }
  write(text: string): { ok: boolean; error?: string }
  quarantine(text: string): { ok: boolean; error?: string }
}

export function bridgeBackend(bridge: SettingsBridge): SettingsBackend {
  return {
    read() {
      const result = bridge.read()
      if (!result.ok) throw new Error(result.error ?? 'Could not read the settings file.')
      return result.text
    },
    write(text) {
      const result = bridge.write(text)
      if (!result.ok) throw new Error(result.error ?? 'Could not write the settings file.')
    },
    quarantine(text) {
      bridge.quarantine(text)
    },
  }
}

/** The store the app runs on: settings.json through the main process. */
export function createAppSettingsStore(): SettingsStore {
  const bridge =
    typeof window !== 'undefined'
      ? (window as unknown as { electronAPI?: { settings?: SettingsBridge } }).electronAPI?.settings
      : undefined
  const legacy = (): string | null => {
    try {
      return typeof localStorage !== 'undefined' ? localStorage.getItem(LEGACY_SETTINGS_KEY) : null
    } catch {
      return null
    }
  }
  return new SettingsStore(bridge ? bridgeBackend(bridge) : null, { legacy })
}
