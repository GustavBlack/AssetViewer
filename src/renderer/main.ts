// main.ts — Renderer entry point: wires viewer, state, UI, and IPC together
import { ViewerApp, type TransformMode } from './viewer/ViewerApp'
import { ViewerState } from './app/state/viewerState'
import { exportFormatLabel, type ExportFormat } from './viewer/ModelExporter'
import type { ExportOptions } from './viewer/export/format'
import { EXPORTERS, getExporter } from './viewer/export/registry'
import { ASSET_KIND_LABELS } from './app/assets/assetModel'
import { supportedExtensions } from './app/formats/formatRegistry'
import { getDirName } from './viewer/pathUtils'
// 0.6.0: persisted settings (settings.json, schema v2)
import {
  SETTINGS_DEFAULTS,
  SPACEMOUSE_TUNING_SETTINGS,
  VIEWER_KEYS,
  createAppSettingsStore,
  type Settings,
} from './app/state/settingsStore'
import {
  SPACEMOUSE_TUNING_DEFAULTS,
  SPACEMOUSE_TUNING_KEYS,
  type SpaceMouseTuning,
} from './viewer/controls/spaceMouseMath'
import { blurControlVisible, intensityControlEnabled } from './app/state/prefRules'
import { attachScrubField, type ScrubSpec } from './app/ui/scrubField'
import { GRID_CELLS_MAX, GRID_CELLS_MIN, GRID_SCALE_MAX, GRID_SCALE_MIN } from './viewer/gridSpec'
// 0.5.0: outliner and the single-track animation timeline
import { initOutliner } from './app/ui/outliner'
import { initTimeline } from './app/ui/timeline'
import { initSettingsModal, type GamepadStatusLine, type SettingsModalHandle } from './app/ui/settingsModal'

const SUPPORTED_EXTENSIONS = supportedExtensions()

// ===== DOM refs =====
const canvas = document.getElementById('canvas') as HTMLCanvasElement
const emptyState = document.getElementById('empty-state') as HTMLElement
const titlebarTitle = document.getElementById('titlebar-title') as HTMLElement
const titlebarFilename = document.getElementById('titlebar-filename') as HTMLElement
const polycountLabel = document.getElementById('polycount-label') as HTMLElement
const statusDot = document.getElementById('status-dot') as HTMLElement
const statusText = document.getElementById('status-text') as HTMLElement
const statusModelInfo = document.getElementById('status-model-info') as HTMLElement
const navModeStatus = document.getElementById('nav-mode-status') as HTMLElement
const dragOverlay = document.getElementById('drag-overlay') as HTMLElement
const exportHint = document.getElementById('export-hint') as HTMLElement

/** Live query — export buttons are rendered dynamically from the registry
 *  (scoped to the panel so modal buttons with .export-btn styling are excluded). */
function getExportButtons(): HTMLButtonElement[] {
  return Array.from(document.querySelectorAll<HTMLButtonElement>('#export-actions .export-btn'))
}

// ===== Settings (0.6.0) =====
// Read first, synchronously, so the viewer is built with the stored
// preferences and its first frame already shows them.
const store = createAppSettingsStore()

// ===== State =====
const state = new ViewerState(store.all())

// ===== Viewer =====
// The render loop is started further down, once the preferences are applied.
const viewer = new ViewerApp(canvas, state)
viewer.setOrientationQuaternion(store.get('orientation'))

// ===== Viewer preferences (0.6.0) =====
/** The preferences the viewer renders with, in the order they are applied. */
const VIEWER_PREFS = [
  'shaded',
  'normals',
  'wireframe',
  'gridVisible',
  'axesVisible',
  'pointSize',
  'intensity',
  'rotation',
  'environmentAsBackground',
  'backgroundBlur',
  'background',
  'environment',
  'toneMapping',
  'aoEnabled',
  'aoIntensity',
  'bloomEnabled',
  'bloomIntensity',
  'exposure',
  'shadows',
  'gridCells',
  'gridCellScale',
] as const
type ViewerPref = (typeof VIEWER_PREFS)[number]

/** Push one preference from the state into the viewer. */
function applyPref(key: ViewerPref): void | Promise<void> {
  const s = state.data
  switch (key) {
    case 'shaded':
      return viewer.setShaded(s.shaded)
    case 'normals':
      return viewer.setNormals(s.normals)
    case 'wireframe':
      return viewer.setWireframe(s.wireframe)
    case 'gridVisible':
      return viewer.setGridVisible(s.gridVisible)
    case 'axesVisible':
      return viewer.setAxesVisible(s.axesVisible)
    case 'pointSize':
      return viewer.setPointSize(s.pointSize)
    case 'intensity':
      return viewer.setEnvironmentIntensity(s.intensity)
    case 'rotation':
      return viewer.setEnvironmentRotation(s.rotation)
    case 'environmentAsBackground':
      return viewer.setEnvironmentAsBackground(s.environmentAsBackground)
    case 'backgroundBlur':
      return viewer.setBackgroundBlur(s.backgroundBlur)
    case 'background':
      return viewer.setBackground(s.background)
    case 'environment':
      return viewer.setEnvironment(s.environment)
    case 'toneMapping':
      return viewer.setToneMapping(s.toneMapping)
    case 'aoEnabled':
      return viewer.setAmbientOcclusion(s.aoEnabled)
    case 'aoIntensity':
      return viewer.setAmbientOcclusionIntensity(s.aoIntensity)
    case 'bloomEnabled':
      return viewer.setBloom(s.bloomEnabled)
    case 'bloomIntensity':
      return viewer.setBloomIntensity(s.bloomIntensity)
    case 'exposure':
      return viewer.setExposure(s.exposure)
    case 'shadows':
      return viewer.setShadowType(s.shadows)
    case 'gridCells':
    case 'gridCellScale':
      return viewer.setGrid(s.gridCells, s.gridCellScale)
  }
}

/**
 * Apply every preference to the viewer: once at boot, after each load (new
 * meshes need the material mode and point size), and on Reset. Resolves when
 * the environment map is in place.
 */
function applyVisualizationSettings(): Promise<void> {
  let environment: Promise<void> = Promise.resolve()
  for (const key of VIEWER_PREFS) {
    const pending = applyPref(key)
    if (key === 'environment' && pending) environment = pending
  }
  viewer.setAutoRotate(state.data.autorotate)
  return environment
}

/** Controls that show a preference register here, so they follow the state. */
const prefSyncers = new Map<ViewerPref, Array<() => void>>()

function onPrefSync(key: ViewerPref, sync: () => void): void {
  const list = prefSyncers.get(key)
  if (list) list.push(sync)
  else prefSyncers.set(key, [sync])
}

function syncControlsFromState(): void {
  for (const list of prefSyncers.values()) list.forEach((sync) => sync())
}

/**
 * The one way a preference changes: state, viewer, settings file, controls.
 * `live` is for a slider mid-drag (see SettingsStore.setLive).
 */
function setPref<K extends ViewerPref>(key: K, value: Settings[K], live = false): void {
  state.set(key, value as never)
  void applyPref(key)
  if (live) store.setLive(key, value)
  else store.set(key, value)
  prefSyncers.get(key)?.forEach((sync) => sync())
}

// ===== NAV-3: gamepad navigation (opt-in) =====
// Wire the controller, and only then touch the Gamepad API — the structural
// gate (no listeners / polling while off).

let gamepadStatus: string | null = null
let gamepadNotice: string | null = null
// 0.5.1: the Settings window is created further down; declared here because
// the gamepad callbacks below may fire before then.
let settingsModal: SettingsModalHandle | null = null
let toastTimer: number | undefined

const gamepadNav = viewer.createGamepadNav({
  onActivate: () => {
    // Auto-switch (owner requirement) + one status toast.
    viewer.setNavigationMode('traverse')
    syncNavModeUI()
    showNavToast('Gamepad connected — Traverse navigation')
  },
  onStatus: (id) => {
    gamepadStatus = id
    gamepadNotice = null
    updateNavGamepadStatus()
  },
  onNonStandard: (id) => {
    // One-time notice per device (the controller dedupes by id).
    gamepadNotice = `Ignored. Non-standard mapping: ${id}.`
    updateNavGamepadStatus()
  },
})
gamepadNav.setInvertY(state.data.invertLookY)
if (state.data.gamepadEnabled) gamepadNav.enable()

// ===== SpaceMouse navigation (0.6.0, on by default) =====
// The device is only enumerated and opened while the setting is on. The HUD is
// shown exactly while the SpaceMouse holds the camera; its `data-capture`
// attribute is the same state, readable by a test.
let spaceMouseDevice: string | null = null
viewer.createSpaceMouse({
  onStatus: (name) => {
    spaceMouseDevice = name
    settingsModal?.refreshNavigation()
  },
  allow: (enabled) => window.electronAPI.setSpaceMouseAllowed(enabled),
})

/** The stored sensitivity settings, as the viewer takes them. */
function spaceMouseTuning(): SpaceMouseTuning {
  const tuning = { ...SPACEMOUSE_TUNING_DEFAULTS }
  for (const name of SPACEMOUSE_TUNING_KEYS) tuning[name] = store.get(SPACEMOUSE_TUNING_SETTINGS[name])
  return tuning
}
viewer.setSpaceMouseTuning(spaceMouseTuning())

/** One sensitivity: stored (throttled while `live`) and in effect from the next frame. */
function setSpaceMouseTuning(name: keyof SpaceMouseTuning, value: number, live: boolean): void {
  const key = SPACEMOUSE_TUNING_SETTINGS[name]
  const stored = live ? store.setLive(key, value) : store.set(key, value)
  viewer.setSpaceMouseTuning({ [name]: stored })
}

const spaceMouseHud = document.getElementById('spacemouse-hud')
viewer.onSpaceMouseCapture((capturing) => {
  if (!spaceMouseHud) return
  spaceMouseHud.dataset.capture = String(capturing)
  spaceMouseHud.classList.toggle('visible', capturing)
})
if (state.data.spaceMouseEnabled) void viewer.setSpaceMouseEnabled(true)

/** The SpaceMouse state as the Settings window shows it. */
function navSpaceMouseStatus(): GamepadStatusLine {
  if (!state.data.spaceMouseEnabled) return { tone: 'neutral', text: 'SpaceMouse navigation is off.' }
  return spaceMouseDevice
    ? { tone: 'ok', text: `Connected: ${spaceMouseDevice}.` }
    : { tone: 'neutral', text: 'On. No SpaceMouse connected.' }
}

/** The gamepad state as the Settings window shows it. */
function navGamepadStatus(): GamepadStatusLine {
  if (gamepadNotice) return { tone: 'warn', text: gamepadNotice }
  if (!state.data.gamepadEnabled) return { tone: 'neutral', text: 'Gamepad navigation is off.' }
  return gamepadStatus
    ? { tone: 'ok', text: `Connected: ${gamepadStatus}.` }
    : { tone: 'warn', text: 'Enabled. No gamepad connected. Connect a pad or turn this off.' }
}

function updateNavGamepadStatus(): void {
  settingsModal?.refreshNavigation()
}

function showNavToast(message: string): void {
  const el = document.getElementById('gamepad-toast')
  if (!el) return
  el.textContent = message
  el.hidden = false
  el.classList.remove('visible')
  void el.offsetWidth // reflow so the fade-in transition runs
  el.classList.add('visible')
  if (toastTimer !== undefined) window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => {
    el.classList.remove('visible')
    el.hidden = true
    toastTimer = undefined
  }, 3000)
}

// ===== UI Update Helpers =====
function updateStatusBar(): void {
  const s = state.data
  // Title bar (0.5.0: "+N" when more objects share the scene)
  if (s.fileName) {
    titlebarFilename.textContent =
      s.objectCount > 1 ? `${s.fileName}  +${s.objectCount - 1}` : s.fileName
  } else {
    titlebarFilename.textContent = ''
  }

  // Empty state
  if (s.fileName) {
    emptyState.classList.add('hidden')
  } else {
    emptyState.classList.remove('hidden')
  }

  // Status bar
  statusDot.className = 'status-dot'
  statusDot.classList.add(s.status)
  statusText.textContent = s.status === 'ready' ? 'Ready' : s.status === 'loading' ? 'Loading...' : 'Error'

  // Model info
  if (s.fileName) {
    const stats = viewer.getStats()
    const kind = viewer.getAssetKind()
    const kindLabel = kind ? ` · ${ASSET_KIND_LABELS[kind]}` : ''
    const lead = s.objectCount > 1 ? `${s.objectCount} objects` : `${s.fileFormat?.toUpperCase()}${kindLabel}`
    statusModelInfo.textContent = `${lead} | Vertices: ${stats.vertices.toLocaleString()} | Triangles: ${stats.triangles.toLocaleString()}`
    polycountLabel.textContent = `Polycount: ${stats.triangles.toLocaleString()} tris`
    exportHint.textContent =
      s.objectCount > 1
        ? `Export the scene (${s.objectCount} objects) to another format.`
        : `Export ${s.fileName} to another format.`
  } else {
    statusModelInfo.textContent = 'No model loaded'
    polycountLabel.textContent = 'Polycount: —'
    exportHint.textContent = 'Load a model to enable export.'
  }
  updateExportGating()
}

// Subscribe to state changes
state.subscribe(updateStatusBar)
updateStatusBar()

// Apply the stored preferences, then start drawing. The loop waits (briefly)
// for the environment map, so the first frame is already the final picture
// instead of a flash of the scene without its lighting.
const firstEnvironment = applyVisualizationSettings()
void Promise.race([
  firstEnvironment,
  new Promise<void>((resolve) => window.setTimeout(resolve, 500)),
]).then(() => viewer.startRenderLoop())

// ===== File Loading =====
// 0.5.0: every load goes through one queue, so a multi-file open/drop and a
// second request arriving mid-load never interleave. `add` appends the file
// to the scene as another object; the default replaces the scene (unchanged
// single-asset flow).
let loadQueue: Promise<void> = Promise.resolve()

function enqueueLoad(job: () => Promise<void>): Promise<void> {
  loadQueue = loadQueue.then(job, job)
  return loadQueue
}

/** An add that failed leaves the scene as it was — say why, change nothing. */
function reportAddFailure(err: unknown): void {
  const message = err instanceof Error ? err.message : 'Failed to add the file.'
  exportHint.textContent = message
  showNavToast(message)
}

async function loadFromPath(filePath: string, add: boolean): Promise<void> {
  const ext = filePath.split('.').pop()?.toLowerCase() || ''
  const fileName = filePath.split(/[\\/]/).pop() || filePath
  if (!SUPPORTED_EXTENSIONS.includes(ext)) {
    console.warn(`Unsupported format: .${ext}`)
    return
  }
  const adding = add && viewer.getObjects().length > 0

  try {
    state.updateLoadingProgress(0)
    // model:// serves one folder at a time: let the previous object's
    // textures finish before pointing it at this file's folder.
    if (adding) await viewer.whenResourcesSettled()
    await window.electronAPI.setModelRoot(getDirName(filePath))
    await viewer.loadModel(filePath, ext, fileName, { add: adding })
    if (adding) viewer.setPointSize(state.data.pointSize)
    else void applyVisualizationSettings()
  } catch (err) {
    console.error('Failed to load model:', err)
    if (adding) {
      reportAddFailure(err)
      return
    }
    state.updateStatus('error')
    state.resetLoadedFile()
    exportHint.textContent = err instanceof Error ? err.message : 'Failed to load model.'
  }
}

/** Open one or more files: the first replaces the scene unless `add`, the rest join it. */
function openPaths(paths: string[], add: boolean): Promise<void> {
  return enqueueLoad(async () => {
    for (let i = 0; i < paths.length; i++) {
      await loadFromPath(paths[i], add || i > 0)
    }
  })
}

function handleFileOpen(filePath: string): Promise<void> {
  return openPaths([filePath], false)
}

async function promptOpen(add: boolean): Promise<void> {
  const paths = await window.electronAPI.openFiles(add)
  if (paths.length > 0) await openPaths(paths, add)
}

// ===== Export =====
let isExporting = false

function showExportOverlay(show: boolean, statusText?: string): void {
  const overlay = document.getElementById('export-overlay')
  const viewport = document.getElementById('viewport')
  if (!overlay || !viewport) return
  if (show) {
    if (statusText) {
      document.getElementById('export-status-text')!.textContent = statusText
    }
    overlay.hidden = false
    viewport.classList.add('exporting')
    getExportButtons().forEach((btn) => { btn.disabled = true })
  } else {
    overlay.hidden = true
    viewport.classList.remove('exporting')
  }
}

// ===== Export confirm modal (lossy exports) =====
let confirmResolver: ((ok: boolean) => void) | null = null

function confirmLossyExport(message: string, formatLabel: string): Promise<boolean> {
  return new Promise((resolve) => {
    const overlay = document.getElementById('confirm-overlay')
    if (!overlay) {
      resolve(true)
      return
    }
    document.getElementById('confirm-title')!.textContent = `Export as ${formatLabel}?`
    document.getElementById('confirm-message')!.textContent = message
    confirmResolver = resolve
    overlay.hidden = false
  })
}

async function handleExport(format: ExportFormat, options?: ExportOptions): Promise<void> {
  // Ignore repeat clicks while an export is already in flight.
  if (isExporting) return
  const model = viewer.getModel()
  const caps = viewer.getAssetCapabilities()
  if (!model || !caps) {
    exportHint.textContent = 'Load a model before exporting.'
    return
  }

  const exporter = getExporter(format)
  if (!exporter || !exporter.accepts(caps)) {
    exportHint.textContent = exporter
      ? `${exporter.label} ${exporter.reason(caps)}`
      : 'Export unavailable for this asset.'
    return
  }

  // Lossy exports: inline hint + explicit confirm (owner decision).
  const warning = exporter.warning?.(caps)
  if (warning) {
    exportHint.textContent = warning
    const confirmed = await confirmLossyExport(warning, exporter.label)
    if (!confirmed) {
      exportHint.textContent = 'Export cancelled.'
      return
    }
  }

  isExporting = true
  state.updateStatus('loading')
  showExportOverlay(true, `Exporting to ${exportFormatLabel(format)}…`)
  exportHint.textContent = `Exporting ${exportFormatLabel(format)}…`

  try {
    const defaultBaseName =
      state.data.objectCount > 1
        ? 'scene'
        : state.data.fileName
          ? state.data.fileName.replace(/\.[^.]+$/, '')
          : 'export'

    const result = await exporter.run({ capabilities: caps, object: model }, viewer.getOrientationQuaternion(), options)

    if (result.package) {
      const files = result.package.files.map((file) => ({
        relativePath: file.relativePath,
        content:
          typeof file.content === 'string'
            ? file.content
            : file.content.buffer.slice(
                file.content.byteOffset,
                file.content.byteOffset + file.content.byteLength
              ),
      }))

      const { savedDir, notice } = await window.electronAPI.exportPackage({
        folderName: result.package.folderName,
        files,
        notice: result.notice,
      })

      if (savedDir) {
        const primary = `${savedDir}\\${result.package.primaryPath.replace(/\//g, '\\')}`
        const extra = notice ?? result.notice
        exportHint.textContent = extra
          ? `Saved ${primary}. ${extra}`
          : `Saved ${primary}`
      } else {
        exportHint.textContent = 'Export cancelled.'
      }
    } else if (result.data !== undefined) {
      const payloadData =
        typeof result.data === 'string'
          ? result.data
          : result.data.buffer.slice(
              result.data.byteOffset,
              result.data.byteOffset + result.data.byteLength
            )

      const { savedPath, notice } = await window.electronAPI.exportFile({
        format: result.format,
        defaultBaseName,
        data: payloadData,
        notice: result.notice,
      })

      if (savedPath) {
        const extra = notice ?? result.notice
        exportHint.textContent = extra
          ? `Saved ${savedPath}. ${extra}`
          : `Saved ${savedPath}`
      } else {
        exportHint.textContent = 'Export cancelled.'
      }
    } else {
      throw new Error('Export produced no output')
    }

    state.updateStatus('ready')
  } catch (err) {
    console.error('Export failed:', err)
    exportHint.textContent = err instanceof Error ? err.message : 'Export failed.'
    state.updateStatus('error')
  } finally {
    // Release the flood-click lock and restore the viewport regardless of outcome.
    isExporting = false
    showExportOverlay(false)
    updateStatusBar()
  }
}

function handleResetCamera(): void {
  viewer.resetCamera()
}

function handleCloseModel(): void {
  viewer.clearModel()
  state.resetLoadedFile()
}

// ===== Title Bar Controls =====
document.getElementById('btn-minimize')?.addEventListener('click', () => {
  window.electronAPI.send('window:minimize', null)
})

document.getElementById('btn-maximize')?.addEventListener('click', () => {
  window.electronAPI.send('window:maximize', null)
})

document.getElementById('btn-close')?.addEventListener('click', () => {
  window.electronAPI.send('window:close', null)
})

// ===== File Open =====
// Double-click on the 3D view opens a file. 0.5.0: only the view itself
// counts (not the toolbar / timeline on top of it), and not while a
// transform tool is active — a double-click on the gizmo is not "open".
document.getElementById('viewport')?.addEventListener('dblclick', (e) => {
  if (e.target !== canvas) return
  if (viewer.getTransformMode() !== 'select') return
  void promptOpen(false)
})


// ===== Viewport Toolbar =====
// 0.5.0: tool-mode switcher. Select shows no gizmo; Move / Rotate / Scale act
// on the object's container — the outliner selection, or the only object
// when a single asset is loaded. Independent of the Orientation panel.
const toolBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('.tool-btn[data-tool]'))
const resetTransformBtn = document.getElementById('tool-reset-transform') as HTMLButtonElement | null

function syncToolbar(): void {
  const mode = viewer.getTransformMode()
  const objects = viewer.getObjects()
  // Nothing to transform: empty scene, or a Gaussian splat.
  const usable = objects.some((object) => object.transformable)
  toolBtns.forEach((btn) => {
    const tool = btn.dataset.tool
    btn.classList.toggle('active', tool === mode)
    btn.disabled = tool !== 'select' && !usable
  })
  if (resetTransformBtn) resetTransformBtn.hidden = mode === 'select' || !viewer.canTransform()
}

function setTool(mode: TransformMode): void {
  viewer.setTransformMode(mode)
  syncToolbar()
  if (mode !== 'select' && !viewer.canTransform() && viewer.getObjects().length > 1) {
    showNavToast('Select an object in the outliner to transform it')
  }
}

toolBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    setTool(btn.dataset.tool as TransformMode)
    btn.blur()
  })
})

resetTransformBtn?.addEventListener('click', () => {
  viewer.resetObjectTransform()
  resetTransformBtn.blur()
})

document.querySelector('.tool-btn[data-action="frame"]')?.addEventListener('click', (e) => {
  viewer.fitCameraToModel()
  ;(e.currentTarget as HTMLElement).blur()
})

// ===== Outliner + animation timeline (0.5.0) =====
initOutliner(viewer, { onAdd: () => void promptOpen(true) })
initTimeline(viewer)
viewer.onSceneChange(() => {
  // A tool left on Move/Rotate/Scale with nothing to act on falls back to Select.
  if (viewer.getTransformMode() !== 'select' && !viewer.getObjects().some((o) => o.transformable)) {
    viewer.setTransformMode('select')
  }
  syncToolbar()
  updateStatusBar()
})
syncToolbar()

// ===== Viewport Controls =====
document.getElementById('ctrl-grid')?.addEventListener('click', () => {
  setPref('gridVisible', !state.data.gridVisible)
})

document.getElementById('ctrl-rotate')?.addEventListener('click', () => {
  setAutoRotate(!state.data.autorotate)
})

// NAV-1: Orbit <-> Traverse navigation toggle. Auto-rotate is an orbit-only
// feature, so the rotate button is disabled while Traverse owns the camera;
// the status line mirrors the active mode.
function syncNavModeUI(): void {
  const traverseActive = viewer.getNavigationMode() === 'traverse'
  document.getElementById('ctrl-traverse')?.classList.toggle('active', traverseActive)
  const rotate = document.getElementById('ctrl-rotate') as HTMLButtonElement | null
  if (rotate) rotate.disabled = traverseActive
  navModeStatus.textContent = traverseActive ? 'Traverse (UE)' : 'Orbit'
}

document.getElementById('ctrl-traverse')?.addEventListener('click', () => {
  viewer.setNavigationMode(viewer.getNavigationMode() === 'traverse' ? 'orbit' : 'traverse')
  syncNavModeUI()
})

document.getElementById('ctrl-fullscreen')?.addEventListener('click', () => {
  window.electronAPI.send('window:fullscreen', null)
})

// ===== Sidebar Panels (collapse/expand) =====
// 0.6.0: each panel remembers whether it is open. On a first run the tabs
// start collapsed, as since 0.3.3 (the outliner, one row, starts open).
function panelName(panel: Element): string | null {
  return panel.querySelector<HTMLElement>('.panel-header')?.dataset.panel ?? null
}

function applyPanelState(): void {
  const collapsed = store.get('panelsCollapsed')
  document.querySelectorAll('.panel').forEach((panel) => {
    const name = panelName(panel)
    panel.classList.toggle('collapsed', name === null ? true : (collapsed[name] ?? true))
  })
}
applyPanelState()

document.querySelectorAll('.panel-header').forEach(header => {
  header.addEventListener('click', () => {
    const panel = header.closest('.panel')
    if (!panel) return
    const collapsed = panel.classList.toggle('collapsed')
    const name = panelName(panel)
    if (name) store.set('panelsCollapsed', { ...store.get('panelsCollapsed'), [name]: collapsed })
  })
})

// 0.5.1: the sidebar switches are real, focusable checkboxes now (they were
// display:none before). A mouse click must not leave focus on one, or Space
// and the 1-4 tool keys would act on the switch instead of the viewport, as
// they did not in 0.5.0. Keyboard activation (detail === 0) keeps focus.
document.querySelectorAll<HTMLLabelElement>('.toggle-label').forEach((label) => {
  label.addEventListener('click', (event) => {
    // The label's own click carries the pointer's detail; the click it then
    // forwards to its checkbox has detail 0. Blur after that forwarding.
    if (event.detail === 0) return
    window.setTimeout(() => label.querySelector('input')?.blur(), 0)
  })
})

// ===== Sidebar controls (0.6.0) =====
// Each control is bound to one preference: a change goes through setPref
// (state, viewer, settings file), and the control is set from the state, never
// from a default in the markup.
type PrefOfType<T> = { [K in ViewerPref]: Settings[K] extends T ? K : never }[ViewerPref]

function bindToggle(id: string, key: PrefOfType<boolean>): HTMLInputElement | null {
  const input = document.getElementById(id) as HTMLInputElement | null
  if (!input) return null
  input.addEventListener('change', () => setPref(key, input.checked))
  onPrefSync(key, () => {
    input.checked = state.data[key]
  })
  return input
}

function bindSelect(id: string, key: PrefOfType<string>): HTMLSelectElement | null {
  const select = document.getElementById(id) as HTMLSelectElement | null
  if (!select) return null
  select.addEventListener('change', () => setPref(key, select.value))
  onPrefSync(key, () => {
    select.value = state.data[key]
  })
  return select
}

/** A slider previews while it is dragged; the write is flushed on release. */
function bindSlider(
  id: string,
  key: PrefOfType<number>,
  format: (value: number) => string
): HTMLInputElement | null {
  const input = document.getElementById(id) as HTMLInputElement | null
  if (!input) return null
  const label = document.getElementById(`${id}-val`)
  input.addEventListener('input', () => setPref(key, parseFloat(input.value), true))
  input.addEventListener('change', () => store.commit())
  onPrefSync(key, () => {
    const value = state.data[key]
    input.value = String(value)
    if (label) label.textContent = format(value)
  })
  return input
}

// Lighting
bindSelect('light-env', 'environment')
bindToggle('light-env-bg', 'environmentAsBackground')
bindToggle('light-env-blur', 'backgroundBlur')
// The blur switch appears with the background; its value is kept either way.
onPrefSync('environmentAsBackground', () => {
  const row = document.getElementById('light-env-blur-row')
  if (row) row.hidden = !blurControlVisible(state.data.environmentAsBackground)
})
bindSlider('light-exposure', 'exposure', (v) => v.toFixed(2))
bindSlider('light-intensity', 'intensity', (v) => v.toFixed(2))
bindSlider('light-rotation', 'rotation', (v) => `${Math.round(v)}°`)

// Visualization
bindToggle('vis-shaded', 'shaded')
bindToggle('vis-normals', 'normals')
const visGrid = bindToggle('vis-grid', 'gridVisible')
const visAxes = bindToggle('vis-axes', 'axesVisible')
const visWireframe = bindToggle('vis-wireframe', 'wireframe')
bindSelect('vis-background', 'background')

/** 0.6.0: a typed-or-scrubbed number field (the grid's cells and scale). */
function bindScrubField(id: string, key: PrefOfType<number>, spec: ScrubSpec): void {
  const input = document.getElementById(id) as HTMLInputElement | null
  if (!input) return
  const field = attachScrubField(input, {
    ...spec,
    get: () => state.data[key],
    set: (value, live) => {
      setPref(key, value, live)
      if (!live) store.commit()
    },
  })
  onPrefSync(key, () => field.sync())
}
bindScrubField('vis-grid-cells', 'gridCells', { step: 1, min: GRID_CELLS_MIN, max: GRID_CELLS_MAX, integer: true })
bindScrubField('vis-grid-scale', 'gridCellScale', { step: 0.1, min: GRID_SCALE_MIN, max: GRID_SCALE_MAX })
bindSlider('vis-point-size', 'pointSize', (v) => v.toFixed(1))

// The viewport's grid button shows the same preference as the Grid switch.
onPrefSync('gridVisible', () => {
  document.getElementById('ctrl-grid')?.classList.toggle('active', state.data.gridVisible)
})

// Auto-rotate is a session toggle, not a stored preference; its two controls
// (the switch and the viewport button) still have to agree.
const visAutoRotate = document.getElementById('vis-autorotate') as HTMLInputElement | null
function setAutoRotate(enabled: boolean): void {
  state.updateAutorotate(enabled)
  viewer.setAutoRotate(enabled)
  if (visAutoRotate) visAutoRotate.checked = enabled
  document.getElementById('ctrl-rotate')?.classList.toggle('active', enabled)
}
visAutoRotate?.addEventListener('change', () => setAutoRotate(visAutoRotate.checked))

// Rendering
bindSelect('render-tone', 'toneMapping')
bindSelect('render-shadows', 'shadows')
bindToggle('render-ao', 'aoEnabled')
bindToggle('render-bloom', 'bloomEnabled')
const aoIntensity = bindSlider('render-ao-intensity', 'aoIntensity', (v) => v.toFixed(2))
const bloomIntensity = bindSlider('render-bloom-intensity', 'bloomIntensity', (v) => v.toFixed(2))
// Each strength slider follows its switch.
onPrefSync('aoEnabled', () => {
  if (aoIntensity) aoIntensity.disabled = !intensityControlEnabled(state.data.aoEnabled)
})
onPrefSync('bloomEnabled', () => {
  if (bloomIntensity) bloomIntensity.disabled = !intensityControlEnabled(state.data.bloomEnabled)
})

syncControlsFromState()

// ===== Export Panel (registry-driven) =====
function renderExportPanel(): void {
  const container = document.getElementById('export-actions')
  if (!container) return
  container.innerHTML = ''
  for (const def of EXPORTERS) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'export-btn'
    btn.id = `export-${def.format}`
    btn.dataset.format = def.format
    btn.textContent = def.label
    if (def.modes && def.modes.length > 0) {
      // FBX-4: left-click opens the mode popover (explicit choice every time).
      btn.addEventListener('click', (event) => {
        openExportModeMenu(def, event as MouseEvent)
      })
    } else {
      btn.addEventListener('click', () => { void handleExport(def.format) })
    }
    container.appendChild(btn)
  }
  updateExportGating()
}

let openModeMenu: HTMLDivElement | null = null

/** Anchored popover for exporters with modes (FBX-4 step 2). Rendered on
 * document.body with position:fixed — the sidebar's overflow would clip an
 * absolutely-positioned child. */
function openExportModeMenu(def: { format: ExportFormat; label: string; modes?: { id: string; label: string; options: ExportOptions }[] }, event: MouseEvent): void {
  closeExportModeMenu()
  if (!def.modes || def.modes.length === 0) return
  const btn = document.getElementById(`export-${def.format}`) as HTMLButtonElement | null
  if (!btn || btn.disabled || isExporting) return

  const menu = document.createElement('div')
  menu.className = 'export-mode-menu'
  for (const mode of def.modes) {
    const item = document.createElement('button')
    item.type = 'button'
    item.className = 'export-mode-item'
    item.textContent = mode.label
    item.addEventListener('click', () => {
      closeExportModeMenu()
      void handleExport(def.format, mode.options)
    })
    menu.appendChild(item)
  }
  document.body.appendChild(menu)
  openModeMenu = menu

  const rect = btn.getBoundingClientRect()
  const menuRect = menu.getBoundingClientRect()
  let left = rect.left
  let top = rect.bottom + 4
  if (left + menuRect.width > window.innerWidth - 8) left = window.innerWidth - 8 - menuRect.width
  if (top + menuRect.height > window.innerHeight - 8) top = rect.top - menuRect.height - 4
  menu.style.left = `${left}px`
  menu.style.top = `${top}px`

  event.stopPropagation()
  // outside-click + Escape close (registered once per open)
  setTimeout(() => {
    document.addEventListener('click', closeExportModeMenu, { once: true })
    document.addEventListener('keydown', onModeMenuEscape, { once: true })
  }, 0)
}

function onModeMenuEscape(event: KeyboardEvent): void {
  if (event.key === 'Escape') closeExportModeMenu()
  else document.addEventListener('keydown', onModeMenuEscape, { once: true })
}

function closeExportModeMenu(): void {
  openModeMenu?.remove()
  openModeMenu = null
  document.removeEventListener('keydown', onModeMenuEscape)
}

/** Enable/disable export buttons per asset capabilities; tooltip shows reasons. */
function updateExportGating(): void {
  const caps = viewer.getAssetCapabilities()
  const hasFile = Boolean(state.data.fileName)
  getExportButtons().forEach((btn) => {
    const format = btn.dataset.format as ExportFormat | undefined
    const exporter = format ? getExporter(format) : undefined
    if (!exporter) {
      btn.disabled = true
      return
    }
    const accepted = hasFile && caps !== null && exporter.accepts(caps)
    btn.disabled = !accepted || isExporting
    btn.classList.toggle('disabled-reason', hasFile && caps !== null && !exporter.accepts(caps))
    btn.title = accepted ? '' : caps ? exporter.reason(caps) : 'Load a model to enable export.'
  })
}

renderExportPanel()

// ===== Orientation Panel (0.3.2) =====
const orientPreset = document.getElementById('orient-preset') as HTMLSelectElement
const orientStatus = document.getElementById('orient-status')
const orientButtons = [
  'orient-x-minus',
  'orient-x-plus',
  'orient-y-minus',
  'orient-y-plus',
  'orient-z-minus',
  'orient-z-plus',
  'orient-reset',
].map((id) => document.getElementById(id) as HTMLButtonElement)

const ORIENT_STEPS: Record<string, { axis: 'x' | 'y' | 'z'; direction: 1 | -1 }> = {
  'orient-x-minus': { axis: 'x', direction: -1 },
  'orient-x-plus': { axis: 'x', direction: 1 },
  'orient-y-minus': { axis: 'y', direction: -1 },
  'orient-y-plus': { axis: 'y', direction: 1 },
  'orient-z-minus': { axis: 'z', direction: -1 },
  'orient-z-plus': { axis: 'z', direction: 1 },
}

function updateOrientationUI(): void {
  const hasAsset = viewer.getAssetKind() !== null
  if (orientPreset) orientPreset.disabled = !hasAsset
  orientButtons.forEach((btn) => {
    if (btn) btn.disabled = !hasAsset
  })
  if (orientStatus) {
    orientStatus.textContent = hasAsset ? viewer.getOrientationMapping() : 'No asset loaded.'
  }
  if (orientPreset && hasAsset) {
    orientPreset.value = viewer.getOrientationState()
  }
}

/** 0.6.0: the correction is a preference — it is written on every change. */
function persistOrientation(): void {
  const q = viewer.getOrientationQuaternion()
  store.set('orientation', [q.x, q.y, q.z, q.w])
}

if (orientPreset) {
  orientPreset.addEventListener('change', () => {
    viewer.applyOrientationPreset(orientPreset.value as 'y-up' | 'z-up' | 'z-down' | 'x-up')
    persistOrientation()
    updateOrientationUI()
  })
}

for (const [id, step] of Object.entries(ORIENT_STEPS)) {
  const btn = document.getElementById(id)
  btn?.addEventListener('click', () => {
    viewer.applyOrientationStep(step.axis, step.direction)
    persistOrientation()
    updateOrientationUI()
  })
}

document.getElementById('orient-reset')?.addEventListener('click', () => {
  viewer.resetOrientation()
  persistOrientation()
  updateOrientationUI()
})

// Refresh gating + status line whenever the app state changes (load/clear).
state.subscribe(updateOrientationUI)
updateOrientationUI()


// Confirm modal buttons
document.getElementById('confirm-ok')?.addEventListener('click', () => {
  document.getElementById('confirm-overlay')!.hidden = true
  confirmResolver?.(true)
  confirmResolver = null
})
document.getElementById('confirm-cancel')?.addEventListener('click', () => {
  document.getElementById('confirm-overlay')!.hidden = true
  confirmResolver?.(false)
  confirmResolver = null
})

// ===== Drag & Drop =====
// Dropping on the overlay opens the file (replacing the scene), as always.
// 0.5.0: while a scene is open the overlay also shows an "add to the scene"
// band along its bottom edge; several files dropped together all load.
let dragCounter = 0
const dragAddZone = document.getElementById('drag-add-zone') as HTMLElement | null

/** True when the pointer is over the visible "add to scene" band. */
function overAddZone(e: DragEvent): boolean {
  if (!dragAddZone || dragAddZone.hidden) return false
  const rect = dragAddZone.getBoundingClientRect()
  return e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom
}

document.addEventListener('dragenter', (e) => {
  e.preventDefault()
  dragCounter++
  if (dragAddZone) {
    // Splats are viewed alone, so there is nothing to add to.
    dragAddZone.hidden = !viewer.getObjects().some((object) => object.transformable)
  }
  dragOverlay.classList.add('visible')
})

document.addEventListener('dragleave', (e) => {
  e.preventDefault()
  dragCounter--
  if (dragCounter <= 0) {
    dragCounter = 0
    dragOverlay.classList.remove('visible')
  }
})

document.addEventListener('dragover', (e) => {
  e.preventDefault()
  // The app only ever reads a dropped file — always a copy, never a move.
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
  dragAddZone?.classList.toggle('hot', overAddZone(e))
})

/** Dropped file with no disk path: load from memory, without sidecars. */
async function loadFromMemory(file: File, ext: string, add: boolean): Promise<void> {
  const adding = add && viewer.getObjects().length > 0
  try {
    state.updateLoadingProgress(0)
    if (adding) await viewer.whenResourcesSettled()
    await window.electronAPI.setModelRoot(null)
    const url = URL.createObjectURL(file)
    try {
      await viewer.loadModel(url, ext, file.name, { add: adding })
      if (adding) viewer.setPointSize(state.data.pointSize)
      else void applyVisualizationSettings()
    } finally {
      URL.revokeObjectURL(url)
    }
  } catch (err) {
    console.error('Failed to load dropped model:', err)
    if (adding) {
      reportAddFailure(err)
      return
    }
    state.updateStatus('error')
    state.resetLoadedFile()
    exportHint.textContent = err instanceof Error ? err.message : 'Failed to load model.'
  }
}

document.addEventListener('drop', async (e) => {
  e.preventDefault()
  const addToScene = overAddZone(e)
  dragCounter = 0
  dragOverlay.classList.remove('visible')
  dragAddZone?.classList.remove('hot')

  const dropped = Array.from(e.dataTransfer?.files ?? []).filter((file) => {
    const ext = file.name.split('.').pop()?.toLowerCase() || ''
    if (SUPPORTED_EXTENSIONS.includes(ext)) return true
    console.warn(`Unsupported format: .${ext}`)
    return false
  })
  if (dropped.length === 0) return

  await enqueueLoad(async () => {
    for (let i = 0; i < dropped.length; i++) {
      const file = dropped[i]
      const add = addToScene || i > 0
      const diskPath = window.electronAPI.getDroppedFilePath(file)
      if (diskPath) {
        await loadFromPath(diskPath, add)
      } else {
        await loadFromMemory(file, file.name.split('.').pop()?.toLowerCase() || '', add)
      }
    }
  })
})

// ===== Keyboard Shortcuts =====
const TOOL_KEYS: Record<string, TransformMode> = {
  '1': 'select',
  '2': 'translate',
  '3': 'rotate',
  '4': 'scale',
}

// 0.5.1: a modal owns the keyboard while it is open.
function isHelpOpen(): boolean {
  const help = document.getElementById('help-modal')
  return help !== null && help.style.display !== 'none'
}

function isModalOpen(): boolean {
  const confirm = document.getElementById('confirm-overlay')
  return isHelpOpen() || (confirm !== null && !confirm.hidden) || (settingsModal?.isOpen() ?? false)
}

document.addEventListener('keydown', (e) => {
  // While a modal is open the viewport shortcuts are off (they used to act on
  // the scene behind it). Escape closes the help and settings windows; every
  // other key is left to the modal.
  if (isModalOpen()) {
    if (e.key === 'Escape') {
      document.getElementById('help-modal')!.style.display = 'none'
      settingsModal?.close()
    }
    return
  }

  // 0.6.0: a text field (the grid fields) owns the keys typed into it.
  if (e.target instanceof HTMLInputElement && e.target.type === 'text') return

  // Ctrl+O: Open file
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key === 'o') {
    e.preventDefault()
    void promptOpen(false)
  }

  // Ctrl+Shift+O: Add file(s) to the scene (0.5.0)
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'o') {
    e.preventDefault()
    void promptOpen(true)
  }

  // 1 / 2 / 3 / 4: Select / Move / Rotate / Scale tool (0.5.0)
  if (!e.ctrlKey && !e.metaKey && !e.altKey && TOOL_KEYS[e.key] !== undefined) {
    const target = e.target as HTMLElement | null
    const typing = target?.tagName === 'INPUT' || target?.tagName === 'SELECT' || target?.tagName === 'TEXTAREA'
    const btn = toolBtns.find((b) => b.dataset.tool === TOOL_KEYS[e.key])
    if (!typing && btn && !btn.disabled) setTool(TOOL_KEYS[e.key])
  }

  // Ctrl+W: Close model
  if ((e.ctrlKey || e.metaKey) && e.key === 'w') {
    e.preventDefault()
    handleCloseModel()
  }

  // R: Reset camera
  if (e.key === 'r' && !e.ctrlKey && !e.metaKey) {
    handleResetCamera()
  }

  // F: Frame / Fit
  if (e.key === 'f' && !e.ctrlKey && !e.metaKey) {
    viewer.fitCameraToModel()
  }

  // G: Toggle grid
  if (e.key === 'g' && !e.ctrlKey && !e.metaKey) {
    visGrid!.checked = !visGrid!.checked
    visGrid!.dispatchEvent(new Event('change'))
  }

  // W: Toggle wireframe
  if (e.key === 'w' && !e.ctrlKey && !e.metaKey) {
    visWireframe!.checked = !visWireframe!.checked
    visWireframe!.dispatchEvent(new Event('change'))
  }

  // A: Toggle axes
  if (e.key === 'a' && !e.ctrlKey && !e.metaKey) {
    visAxes!.checked = !visAxes!.checked
    visAxes!.dispatchEvent(new Event('change'))
  }

  // Escape: with no modal open (see the guard above), clear the outliner selection.
  if (e.key === 'Escape') viewer.selectObject(null)
})

// ===== Help Modal =====
document.getElementById('status-info')?.addEventListener('click', () => {
  document.getElementById('help-modal')!.style.display = 'flex'
})

document.getElementById('help-close')?.addEventListener('click', () => {
  document.getElementById('help-modal')!.style.display = 'none'
})

// ===== Main Process IPC =====
window.electronAPI.onFileOpen(async (filePath) => {
  await handleFileOpen(filePath)
})

// 0.5.0: File → Open Model… (multi-select) and File → Add to Scene…
window.electronAPI.onFilesOpen((paths) => {
  void openPaths(paths, false)
})

window.electronAPI.onFilesAdd((paths) => {
  void openPaths(paths, true)
})

window.electronAPI.onExport((format, options) => {
  void handleExport(format, options)
})

window.electronAPI.onResetCamera(() => {
  handleResetCamera()
})

window.electronAPI.onCloseModel(() => {
  handleCloseModel()
})

window.electronAPI.onShowHelp(() => {
  document.getElementById('help-modal')!.style.display = 'flex'
})

// ===== Settings window (0.5.1) =====
// The window itself lives in app/ui/settingsModal.ts. The gamepad controller is
// owned here, so the navigation switches call back into these.
function applyGamepadEnabled(enabled: boolean): void {
  state.updateGamepadEnabled(enabled)
  if (enabled) {
    gamepadNav.enable()
  } else {
    gamepadNav.disable()
    gamepadStatus = null
    gamepadNotice = null
    // The pad was driving and the user just turned the feature off — hand the
    // camera back to orbit (standard handoff; keyboard still works either way).
    if (gamepadNav.hadActivePad && viewer.getNavigationMode() === 'traverse') {
      viewer.setNavigationMode('orbit')
      syncNavModeUI()
    }
  }
  store.set('gamepadEnabled', enabled)
}

function applyInvertLookY(inverted: boolean): void {
  state.updateInvertLookY(inverted)
  viewer.setGamepadInvertY(inverted)
  store.set('invertLookY', inverted)
}

function applySpaceMouseEnabled(enabled: boolean): void {
  state.set('spaceMouseEnabled', enabled)
  store.set('spaceMouseEnabled', enabled)
  // Off closes the device and removes every listener; on enumerates again.
  void viewer.setSpaceMouseEnabled(enabled).then(() => settingsModal?.refreshNavigation())
}

/** Reset viewer preferences (Settings → Viewer): defaults, applied live, written through. */
function resetViewerPreferences(): void {
  store.reset(VIEWER_KEYS)
  state.hydrate(store.all())
  viewer.setOrientationQuaternion(store.get('orientation'))
  void applyVisualizationSettings()
  applyPanelState()
  syncControlsFromState()
  updateOrientationUI()
}

/** What the Settings window says about the settings file, if anything. */
function preferencesStatus(): { tone: 'neutral' | 'warn' | 'ok'; text: string } | null {
  if (store.lastError) {
    return {
      tone: 'warn',
      text: `Preferences could not be saved (${store.lastError}). AssetViewer keeps trying; your changes stay in effect for this session.`,
    }
  }
  const report = store.loadReport
  if (report.corrupt) {
    return {
      tone: 'warn',
      text: 'The settings file could not be read, so every preference went back to its default. The unreadable file was kept as settings.json.corrupt.',
    }
  }
  if (report.repaired.length > 0) {
    return {
      tone: 'warn',
      text: `Stored values that were not valid went back to their defaults: ${report.repaired.join(', ')}.`,
    }
  }
  return null
}

settingsModal = initSettingsModal({
  state,
  gamepadStatus: navGamepadStatus,
  setGamepadEnabled: applyGamepadEnabled,
  setInvertLookY: applyInvertLookY,
  spaceMouseStatus: navSpaceMouseStatus,
  setSpaceMouseEnabled: applySpaceMouseEnabled,
  spaceMouseTuning,
  setSpaceMouseTuning,
  commitSettings: () => {
    store.commit()
  },
  resetNavigation: () => {
    applyGamepadEnabled(SETTINGS_DEFAULTS.gamepadEnabled)
    applyInvertLookY(SETTINGS_DEFAULTS.invertLookY)
    applySpaceMouseEnabled(SETTINGS_DEFAULTS.spaceMouseEnabled)
    store.reset(Object.values(SPACEMOUSE_TUNING_SETTINGS))
    viewer.setSpaceMouseTuning(spaceMouseTuning())
  },
  resetViewerPreferences,
  preferencesStatus,
})
store.onStatus(() => settingsModal?.refreshViewer())

document.getElementById('status-settings')?.addEventListener('click', () => {
  settingsModal?.open()
})

// Menu: Help → About AssetViewer opens the same window on its About section.
window.electronAPI.onShowAbout?.(() => {
  settingsModal?.open('about')
})

// ===== Window drag region =====
const dragRegion = document.getElementById('titlebar-drag')
if (dragRegion) {
  let isDragging = false
  let startX = 0
  let startY = 0
  let winX = 0
  let winY = 0

  dragRegion.addEventListener('mousedown', (e) => {
    if ((e.target as HTMLElement).closest('.titlebar-btn')) return
    isDragging = true
    startX = e.clientX
    startY = e.clientY
    // Get current window position via IPC
    window.electronAPI.send('window:get-position', null)
  })

  document.addEventListener('mousemove', (e) => {
    if (!isDragging) return
    const dx = e.clientX - startX
    const dy = e.clientY - startY
    window.electronAPI.send('window:move', { dx, dy })
  })

  document.addEventListener('mouseup', () => {
    isDragging = false
  })
}

// ===== Resize observer for canvas =====
const resizeObserver = new ResizeObserver(() => {
  // Canvas auto-resizes via the window resize listener
})
const viewport = document.getElementById('viewport')
if (viewport) {
  resizeObserver.observe(viewport)
}

// ===== QA hook (0.6.0) =====
// Only when the app was started with --qa: scripts/qa drive the viewer through
// this (switching the blur method, feeding SpaceMouse input). Absent otherwise.
if (window.electronAPI.qa) {
  ;(window as unknown as { __assetViewer: unknown }).__assetViewer = { viewer, state, store }
}
