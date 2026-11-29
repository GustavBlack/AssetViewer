// ViewerState — reactive state management for the viewer
//
// 0.6.0: the preference fields (everything the sidebar and the Settings window
// set) are persisted through settingsStore; this is their in-memory mirror.
// The session fields (status, file, progress, auto-rotate) are not persisted.
import { SETTINGS_DEFAULTS } from './settingsStore'

export type StatusType = 'ready' | 'loading' | 'error'

export interface ViewerStateData {
  status: StatusType
  fileName: string | null
  filePath: string | null
  fileFormat: string | null
  /** 0.5.0: objects in the scene (fileName/filePath describe the first one). */
  objectCount: number
  loadingProgress: number
  shaded: boolean
  normals: boolean
  wireframe: boolean
  gridVisible: boolean
  axesVisible: boolean
  autorotate: boolean
  pointSize: number
  background: string
  environment: string
  environmentAsBackground: boolean
  exposure: number
  intensity: number
  rotation: number
  toneMapping: string
  shadows: string
  // 0.5.1: postprocessing toggles (Rendering panel).
  // AO starts off: it draws the scene a second time, which measured at 39-45%
  // of the 0.5.0 frame rate on geometry-heavy scenes (0.5.1 changelog).
  aoEnabled: boolean
  bloomEnabled: boolean
  // 0.6.0: strength of each effect, the blur of an environment shown as the
  // background, and the grid's extent.
  aoIntensity: number
  bloomIntensity: number
  backgroundBlur: boolean
  gridCells: number
  gridCellScale: number
  // Navigation (Settings window).
  gamepadEnabled: boolean
  invertLookY: boolean
  spaceMouseEnabled: boolean
}

export class ViewerState {
  private state: ViewerStateData = {
    status: 'ready',
    fileName: null,
    filePath: null,
    fileFormat: null,
    objectCount: 0,
    loadingProgress: 0,
    shaded: SETTINGS_DEFAULTS.shaded,
    normals: SETTINGS_DEFAULTS.normals,
    wireframe: SETTINGS_DEFAULTS.wireframe,
    gridVisible: SETTINGS_DEFAULTS.gridVisible,
    axesVisible: SETTINGS_DEFAULTS.axesVisible,
    autorotate: false,
    pointSize: SETTINGS_DEFAULTS.pointSize,
    background: SETTINGS_DEFAULTS.background,
    environment: SETTINGS_DEFAULTS.environment,
    environmentAsBackground: SETTINGS_DEFAULTS.environmentAsBackground,
    exposure: SETTINGS_DEFAULTS.exposure,
    intensity: SETTINGS_DEFAULTS.intensity,
    rotation: SETTINGS_DEFAULTS.rotation,
    toneMapping: SETTINGS_DEFAULTS.toneMapping,
    shadows: SETTINGS_DEFAULTS.shadows,
    aoEnabled: SETTINGS_DEFAULTS.aoEnabled,
    bloomEnabled: SETTINGS_DEFAULTS.bloomEnabled,
    aoIntensity: SETTINGS_DEFAULTS.aoIntensity,
    bloomIntensity: SETTINGS_DEFAULTS.bloomIntensity,
    backgroundBlur: SETTINGS_DEFAULTS.backgroundBlur,
    gridCells: SETTINGS_DEFAULTS.gridCells,
    gridCellScale: SETTINGS_DEFAULTS.gridCellScale,
    gamepadEnabled: SETTINGS_DEFAULTS.gamepadEnabled,
    invertLookY: SETTINGS_DEFAULTS.invertLookY,
    spaceMouseEnabled: SETTINGS_DEFAULTS.spaceMouseEnabled,
  }

  private listeners: Set<() => void> = new Set()

  /**
   * `initial` seeds the fields it names (the persisted preferences, read
   * before the viewer exists so the first frame already shows them). Keys the
   * state does not hold are ignored.
   */
  constructor(initial: object = {}) {
    this.hydrate(initial, false)
  }

  /** Overwrite the fields `values` names; other fields keep their value. */
  hydrate(values: object, notify = true): void {
    const source = values as Record<string, unknown>
    const target = this.state as unknown as Record<string, unknown>
    for (const key of Object.keys(target)) {
      if (key in source && source[key] !== undefined) target[key] = source[key]
    }
    if (notify) this.notify()
  }

  /** Generic setter (the per-field `update*` methods predate it). */
  set<K extends keyof ViewerStateData>(key: K, value: ViewerStateData[K]): void {
    this.state[key] = value
    this.notify()
  }

  get data(): ViewerStateData {
    return { ...this.state }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener()
    }
  }

  updateStatus(status: StatusType): void {
    this.state.status = status
    this.notify()
  }

  updateLoadedFile(displayName: string, sourcePath?: string): void {
    const fileName = displayName.split(/[\\/]/).pop() || displayName
    const ext = fileName.split('.').pop()?.toLowerCase() || ''
    this.state.fileName = fileName
    this.state.filePath = sourcePath ?? displayName
    this.state.fileFormat = ext
    this.notify()
  }

  resetLoadedFile(): void {
    this.state.fileName = null
    this.state.filePath = null
    this.state.fileFormat = null
    this.notify()
  }

  updateObjectCount(count: number): void {
    if (this.state.objectCount === count) return
    this.state.objectCount = count
    this.notify()
  }

  updateLoadingProgress(progress: number): void {
    this.state.loadingProgress = progress
    this.notify()
  }

  updateShaded(shaded: boolean): void {
    this.state.shaded = shaded
    this.notify()
  }

  updateNormals(normals: boolean): void {
    this.state.normals = normals
    this.notify()
  }

  updateWireframe(wireframe: boolean): void {
    this.state.wireframe = wireframe
    this.notify()
  }

  updateGridVisible(visible: boolean): void {
    this.state.gridVisible = visible
    this.notify()
  }

  updateAxesVisible(visible: boolean): void {
    this.state.axesVisible = visible
    this.notify()
  }

  updateAutorotate(enabled: boolean): void {
    this.state.autorotate = enabled
    this.notify()
  }

  updatePointSize(size: number): void {
    this.state.pointSize = size
    this.notify()
  }

  updateBackground(color: string): void {
    this.state.background = color
    this.notify()
  }

  updateEnvironment(env: string): void {
    this.state.environment = env
    this.notify()
  }

  updateEnvironmentAsBackground(enabled: boolean): void {
    this.state.environmentAsBackground = enabled
    this.notify()
  }

  updateExposure(value: number): void {
    this.state.exposure = value
    this.notify()
  }

  updateIntensity(value: number): void {
    this.state.intensity = value
    this.notify()
  }

  updateRotation(value: number): void {
    this.state.rotation = value
    this.notify()
  }

  updateToneMapping(value: string): void {
    this.state.toneMapping = value
    this.notify()
  }

  updateShadows(value: string): void {
    this.state.shadows = value
    this.notify()
  }

  updateAoEnabled(enabled: boolean): void {
    this.state.aoEnabled = enabled
    this.notify()
  }

  updateBloomEnabled(enabled: boolean): void {
    this.state.bloomEnabled = enabled
    this.notify()
  }

  updateGamepadEnabled(enabled: boolean): void {
    this.state.gamepadEnabled = enabled
    this.notify()
  }

  updateInvertLookY(invert: boolean): void {
    this.state.invertLookY = invert
    this.notify()
  }
}
