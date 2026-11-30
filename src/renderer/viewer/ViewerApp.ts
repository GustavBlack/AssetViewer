// ViewerApp — core Three.js scene management
import * as THREE from 'three'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { TransformControls } from 'three/addons/controls/TransformControls.js'
import { PostProcessing } from './postprocessing'
import { DEFAULT_TONE_MAPPING_KEY, toneMappingFor } from './toneMapping'
import { gridSpec, gridUnit } from './gridSpec'
import {
  SpaceMouseController,
  SpaceMouseMode,
  type HidLike,
  type SpaceMouseHandlers,
} from './controls/spaceMouseController'
import type { SpaceMouseTuning } from './controls/spaceMouseMath'
import { baseFlySpeed } from './controls/traverseMath'
import { computeCameraLimits, frameCamera, measureBox } from './fit'
import { SPLAT_FLIP_ANGLE, SPLAT_FLIP_MATRIX, transformBoxCorners, type SplatBounds } from './sceneBounds'
import { NavigationManager, OrbitMode, type NavContext, type NavBounds } from './controls/NavigationController'
import { TraverseController } from './controls/traverseController'
import { GamepadNavController, type GamepadNavHandlers } from './controls/gamepadController'
import { SRGBColorSpace } from 'three'
import { ViewerState } from '../app/state/viewerState'
import {
  buildCapabilities,
  mergeCapabilities,
  type AssetCapabilities,
  type AssetKind,
} from '../app/assets/assetModel'
import { type LoaderDeps, type LoadResult } from './loaders/loaderRegistry'
import { runLoadPipeline } from './loaders/pipeline'
import { descriptorFor } from '../app/formats/formatRegistry'
import { MESH_BUDGET } from '../app/formats/budgets'
import { LoadError } from '../app/formats/loadErrors'
import { OrientationController, type OrientationAxis, type UpAxisPreset } from './orientation'
import type { DropInViewer as GaussianSplats3DViewer } from '@mkkellogg/gaussian-splats-3d'
import { registerAllLoaders } from './loaders'
import { bundleClips, type ClipInfo } from './animation/clipBundle'
import { SceneAnimation } from './animation/SceneAnimation'
import { timeToFrame, type TimeRange } from './animation/timelineMath'

const IDENTITY_MATRIX = new THREE.Matrix4()

/** Viewport tool mode (0.5.0): Select shows no gizmo; the others move the object's container. */
export type TransformMode = 'select' | 'translate' | 'rotate' | 'scale'

/** What the UI layer is told about one loaded object's animation (requirement 1.3). */
export interface ObjectAnimationInfo {
  /** Clips found in the file; they play bundled as one block. */
  clipCount: number
  clips: ClipInfo[]
  /** Native frame rate inferred from the key times. */
  fps: number
  /** First / last keyframe of the bundled block (seconds, exported time). */
  firstKey: number
  lastKey: number
  /** The same, as frames at the native rate. */
  firstFrame: number
  lastFrame: number
}

/** One loaded object, as listed in the outliner. */
export interface SceneObjectInfo {
  id: number
  /** File name. */
  name: string
  kind: AssetKind
  /** False for Gaussian splats (no transform tooling). */
  transformable: boolean
  animation: ObjectAnimationInfo | null
}

/** Snapshot of the global animation timeline for the UI. */
export interface TimelineState {
  hasAnimation: boolean
  /** Timeline display frame rate. */
  fps: number
  /** Loop range (seconds): earliest first key → latest last key, all objects. */
  range: TimeRange | null
  /** Global clock (seconds). */
  time: number
  playing: boolean
  loop: boolean
  /** True when the forced start-frame normalization is in effect. */
  normalized: boolean
  /** Zone of the outliner-selected object, when it is animated. */
  zone: { id: number; name: string; start: number; end: number; offset: number } | null
}

/**
 * One imported object. `container` carries the object's own transform
 * (move / rotate / scale tools); the imported scene graph — and its
 * animation — lives untouched inside it.
 */
interface SceneEntry {
  id: number
  name: string
  sourcePath: string
  kind: AssetKind
  container: THREE.Group
  object: THREE.Object3D
  capabilities: AssetCapabilities
  animation: ObjectAnimationInfo | null
  /**
   * Animated objects only: the extent swept by the whole animation, in the
   * container's local space. Scene bounds use it so framing, camera limits
   * and fly speed cover the full motion rather than one pose.
   */
  motionBounds: THREE.Box3 | null
}

/** Poses sampled across an animation to measure its motion extent. */
const MOTION_BOUNDS_SAMPLES = 9
/** Above this many skinned vertices the per-pose skinned bounds are skipped. */
const MOTION_BOUNDS_SKINNED_VERTEX_LIMIT = 400_000

// Available HDR studio environments shipped in /public/env
export const ENVIRONMENTS: Record<string, string> = {
  'blue_photo_studio_1k': 'Blue Photo Studio',
  'brown_photostudio_02_1k': 'Brown Photostudio',
  'ferndale_studio_01_1k': 'Ferndale Studio 01',
  'ferndale_studio_07_1k': 'Ferndale Studio 07',
  'ferndale_studio_08_1k': 'Ferndale Studio 08',
  'ferndale_studio_12_1k': 'Ferndale Studio 12',
  'monochrome_studio_02_1k': 'Monochrome Studio',
  'neon_photostudio_1k': 'Neon Photostudio',
  'studio_small_06_1k': 'Studio Small 06',
}

/**
 * 0.6.0: an Orbit-capture's pivot is picked with one ray against the meshes
 * as the gesture starts. Above this many triangles the ray is skipped (three's
 * raycast visits every triangle) and the orbit target is kept as the pivot.
 */
const SPACEMOUSE_PICK_TRIANGLE_BUDGET = 3_000_000

/**
 * 0.6.0: how an environment shown as the background is blurred.
 *  - 'gaussian' (shipped): a separable Gaussian over the background layer
 *    (postprocessing.ts). It defocuses the picture that is on screen.
 *  - 'pmrem': the prefiltered environment map as the background, sampled at a
 *    roughness (three's backgroundBlurriness). No extra pass, but it blurs in
 *    the environment's own space with its full dynamic range, so one studio
 *    light washes out a large part of the view.
 * The asset is not blurred either way. Both were built and measured for 0.6.0
 * (plan D5, changelog "Background blur"): on an RTX 5090 at 1787x1380 the
 * Gaussian costs about 0.06 ms a frame, the PMREM about 0.01 ms.
 */
export type BackgroundBlurMethod = 'pmrem' | 'gaussian'
const BACKGROUND_BLUR_METHOD: BackgroundBlurMethod = 'gaussian'
/** Roughness the 'pmrem' method samples the background at (0 sharp … 1). */
const BACKGROUND_BLURRINESS = 0.15

export class ViewerApp {
  private canvas: HTMLCanvasElement
  private renderer: THREE.WebGLRenderer
  private scene: THREE.Scene
  private camera: THREE.PerspectiveCamera
  private controls: OrbitControls
  // NAV-1: Orbit <-> Traverse navigation seam (controls/NavigationController).
  // Orbit stays the sole caller of controls.update() — routed through the
  // manager's active mode in the rAF loop.
  private readonly traversePose = { yaw: 0, pitch: 0 }
  private navContext: NavContext
  private navigation: NavigationManager
  private traverse: TraverseController
  // NAV-3: opt-in gamepad navigation — null until createGamepadNav runs;
  // the Gamepad API is never touched while disabled (phantom-HID gate).
  private gamepadNav: GamepadNavController | null = null
  // 0.6.0: SpaceMouse navigation. The mode is always registered; the device
  // controller exists once createSpaceMouse ran and touches WebHID only while
  // the setting is on.
  private spaceMouse: SpaceMouseController | null = null
  private spaceMouseMode: SpaceMouseMode
  private spaceMouseCaptureListeners = new Set<(capturing: boolean) => void>()
  private spaceMouseEventsHooked = false
  /** A mouse button is down on the viewport: the mouse has the camera. */
  private canvasPointerHeld = false
  private gridHelper: THREE.GridHelper | null = null
  // 0.6.0: the grid's extent (Visualization fields) and the scene-size unit it
  // was last built for (see gridSpec.ts).
  private gridCells = 40
  private gridCellScale = 1
  private gridUnit = 1
  private gridVisible = true
  private axesHelper: THREE.AxesHelper | null = null
  private ambientLight: THREE.AmbientLight
  private directionalLight: THREE.DirectionalLight
  // Orientation pivot: the scene is parented inside this group so rotations
  // happen about the world center (the asset spins in place). Exports bake
  // the pivot's quaternion into a clone — see export/bake.ts.
  private orientationPivot: THREE.Group
  private orientation = new OrientationController()
  // 0.5.0: every imported object sits in its own container under modelRoot:
  //   orientationPivot → modelRoot → container (object transform) → object
  private modelRoot: THREE.Group
  private entries: SceneEntry[] = []
  private nextEntryId = 1
  private selectedId: number | null = null
  // 0.5.0: one global animation clock for the whole scene.
  private animation = new SceneAnimation()
  // 0.5.0: per-object move / rotate / scale gizmo (independent of the
  // world-axis Orientation tool, which rotates the pivot above).
  private transformControls: TransformControls
  private transformMode: TransformMode = 'select'
  // 0.5.1: every frame renders through this chain (AO, bloom, output).
  private post: PostProcessing
  private selectionBox: THREE.Box3Helper
  private readonly selectionBounds = new THREE.Box3()
  private sceneListeners = new Set<() => void>()
  private tickListeners = new Set<() => void>()
  /** Sidecar fetches (textures) still in flight for the most recent load. */
  private pendingResources = 0
  private timer: THREE.Timer
  private currentState: ViewerState
  private loadingManager: THREE.LoadingManager
  private pmremGenerator: THREE.PMREMGenerator | null = null

  // Environment / IBL
  private hdrLoader: HDRLoader
  private envEquirect: THREE.DataTexture | null = null
  private envPMREM: THREE.Texture | null = null
  private currentEnvName: string = 'none'
  private showEnvBackground: boolean = false
  private backgroundBlur: boolean = false
  private backgroundBlurMethod: BackgroundBlurMethod = BACKGROUND_BLUR_METHOD
  private currentBackgroundHex: number = 0x101010
  private envRequestId: number = 0

  // Base light intensities so we can dim them when an HDR drives lighting
  private readonly baseAmbientIntensity: number = 0.4
  private readonly baseDirectionalIntensity: number = 1.2
  private readonly dimFactor: number = 0.3

  // Stats
  private totalVertices: number = 0
  private totalTriangles: number = 0

  // Material display modes
  private originalMaterials: Map<THREE.Mesh, THREE.Material | THREE.Material[]> = new Map()
  private overrideMaterials: THREE.Material[] = []
  private shaded: boolean = true
  private showNormals: boolean = false
  private wireframe: boolean = false

  constructor(canvas: HTMLCanvasElement, state: ViewerState) {
    this.canvas = canvas
    this.currentState = state

    // Register every built-in loader before any model can be opened.
    registerAllLoaders()

    // Renderer
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.toneMapping = toneMappingFor(DEFAULT_TONE_MAPPING_KEY)
    this.renderer.toneMappingExposure = 1.0
    this.renderer.outputColorSpace = SRGBColorSpace
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap

    // Scene
    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color(0x101010)

    // Orientation pivot at the world center; the asset parents inside it.
    this.orientationPivot = new THREE.Group()
    this.scene.add(this.orientationPivot)
    this.modelRoot = new THREE.Group()
    this.modelRoot.name = 'Scene'
    this.orientationPivot.add(this.modelRoot)

    // Camera
    this.camera = new THREE.PerspectiveCamera(
      45,
      canvas.clientWidth / canvas.clientHeight,
      0.01,
      1000
    )
    this.camera.position.set(3, 2, 5)

    // Controls
    this.controls = new OrbitControls(this.camera, this.canvas)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.08
    // 0.3.3: defaults fit the startup reference cube; every load replaces
    // them via computeCameraLimits(bounding sphere). No fixed 200 ceiling.
    this.controls.minDistance = 0.1
    this.controls.maxDistance = 200
    this.controls.target.set(0, 0, 0)

    // NAV-1: navigation seam. Orbit is the default and stays the sole
    // caller of controls.update(); Traverse plugs in alongside it. The
    // constructor primes the pose bridge from the startup camera/target.
    // 0.5.0: object transform gizmo. Created before Traverse attaches its
    // listeners so the gizmo sees a press first and Traverse can yield to it.
    this.transformControls = new TransformControls(this.camera, this.canvas)
    this.transformControls.setSpace('world')
    this.transformControls.setSize(0.9)
    this.transformControls.enabled = false
    this.transformControls.addEventListener('dragging-changed', (event) => {
      const dragging = Boolean((event as unknown as { value: boolean }).value)
      // Orbit must not also react to the gizmo drag. In Traverse the orbit
      // controls stay disabled; Traverse yields through `blockPointer` below.
      if (this.navigation.activeName === 'orbit') this.controls.enabled = !dragging
      if (!dragging) this.refreshNavBounds()
    })
    const transformHelper = this.transformControls.getHelper()
    transformHelper.visible = false
    this.scene.add(transformHelper)

    // 0.5.1: postprocessing (see postprocessing.ts). The gizmo's meshes must
    // not be drawn into the AO pass, and a scene with a Gaussian splat renders
    // directly, without the chain.
    this.post = new PostProcessing(this.renderer, this.scene, this.camera, {
      aoExcluded: () => [transformHelper],
      bypass: () => this.splatViewer !== null,
    })

    // Selection outline for the outliner-selected object.
    this.selectionBox = new THREE.Box3Helper(this.selectionBounds, 0xb5a68c)
    const selectionMaterial = this.selectionBox.material as THREE.LineBasicMaterial
    selectionMaterial.transparent = true
    selectionMaterial.opacity = 0.55
    selectionMaterial.depthTest = false
    this.selectionBox.visible = false
    this.scene.add(this.selectionBox)

    this.traverse = new TraverseController(this.canvas, this.camera, this.controls, this.traversePose, {
      onFrame: () => this.fitCameraToModel(),
      blockPointer: () =>
        this.transformControls.enabled &&
        (this.transformControls.dragging || this.transformControls.axis !== null),
    })
    this.navContext = {
      camera: this.camera,
      controls: this.controls,
      traversePose: this.traversePose,
      bounds: null,
    }
    this.spaceMouseMode = new SpaceMouseMode({
      // Traverse's own speed: the same multiplier and the same scene base.
      flySpeed: () => this.traverse.speedMult * baseFlySpeed(this.traverse.sceneBoundsRadius),
      pickPivot: () => this.pickSpaceMousePivot(),
    })
    this.navigation = new NavigationManager(
      [new OrbitMode(), this.traverse, this.spaceMouseMode],
      this.navContext
    )

    // Lighting
    this.ambientLight = new THREE.AmbientLight(0xffffff, 0.4)
    this.scene.add(this.ambientLight)

    this.directionalLight = new THREE.DirectionalLight(0xffffff, 1.2)
    this.directionalLight.position.set(5, 8, 5)
    this.directionalLight.castShadow = true
    this.directionalLight.shadow.mapSize.width = 1024
    this.directionalLight.shadow.mapSize.height = 1024
    this.directionalLight.shadow.camera.near = 0.1
    this.directionalLight.shadow.camera.far = 50
    this.directionalLight.shadow.camera.left = -5
    this.directionalLight.shadow.camera.right = 5
    this.directionalLight.shadow.camera.top = 5
    this.directionalLight.shadow.camera.bottom = -5
    this.scene.add(this.directionalLight)

    // Grid (0.6.0: built from the grid fields and the scene's size)
    this.rebuildGrid()

    // Axes (hidden by default — toggled from the Visualization panel)
    this.axesHelper = new THREE.AxesHelper(2)
    this.axesHelper.visible = false
    this.scene.add(this.axesHelper)

    // Animation timer. connect(document) keeps the Page Visibility behaviour
    // that Clock used to provide (r174 moved it out of the constructor).
    this.timer = new THREE.Timer()
    this.timer.connect(document)

    // Loading manager — handles Draco decoder paths
    this.loadingManager = new THREE.LoadingManager()

    // PMREM for environment maps
    this.pmremGenerator = new THREE.PMREMGenerator(this.renderer)
    this.pmremGenerator.compileEquirectangularShader()

    // HDR environment loader for image-based lighting
    this.hdrLoader = new HDRLoader()

    this.resize()
    window.addEventListener('resize', () => this.resize())
  }

  private resize(): void {
    const rect = this.canvas.parentElement?.getBoundingClientRect()
    if (!rect) return
    const w = rect.width
    const h = rect.height
    this.renderer.setSize(w, h, false)
    this.post.setSize(w, h)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
  }

  // ===== Model Loading =====

  /**
   * Load a file into the viewport. By default it replaces the scene (the
   * single-asset flow); `add` appends it as another object instead.
   */
  async loadModel(
    sourcePath: string,
    ext: string,
    displayName?: string,
    options: { add?: boolean } = {}
  ): Promise<void> {
    const add = Boolean(options.add) && this.entries.length > 0
    if (add && this.entries.some((entry) => entry.kind === 'gaussian-splat')) {
      throw new LoadError(
        'feature-unsupported',
        'A Gaussian splat is viewed on its own — close it before adding other objects.'
      )
    }

    this.setStatus('loading')
    if (!add) this.clearModel()

    const manager = new THREE.LoadingManager()
    manager.onProgress = (_, loaded, total) => {
      if (total > 0) this.currentState.updateLoadingProgress(loaded / total)
    }
    manager.onError = (err) => {
      console.error('Load error:', err)
    }
    this.trackPendingResources(manager)

    const normalizedExt = ext.toLowerCase()

    try {
      // The Format Gate: extension -> sniff -> budget -> loader -> re-check.
      const descriptor = descriptorFor(normalizedExt)
      const result = await runLoadPipeline({
        sourcePath,
        ext: normalizedExt,
        deps: this.loaderDeps(manager),
        budget: descriptor?.budget ?? MESH_BUDGET,
      })

      if (add && result.kind === 'gaussian-splat') {
        throw new LoadError(
          'feature-unsupported',
          'Gaussian splats are viewed on their own — open the splat by itself instead of adding it to a scene.'
        )
      }

      // Splat assets render through the Gaussian-splat renderer (M2).
      const splatPayload = result.object.userData?.splatData as
        | {
            buffer: ArrayBuffer
            splatCount?: number
            sourceFormat: 'splat' | 'ply'
            bounds?: SplatBounds
          }
        | undefined
      if (result.kind === 'gaussian-splat' && splatPayload) {
        this.mountSplatRenderer(splatPayload.buffer, splatPayload.sourceFormat, splatPayload.bounds)
          .catch((err) => console.error('[splat] mount failed:', err))
      }

      const label = displayName ?? sourcePath
      const fileName = label.split(/[\\/]/).pop() || label
      this.attachObject(result, normalizedExt, fileName, sourcePath)

      this.fitCameraToModel()
      this.refreshNavBounds()
      this.computeStats()
      this.setStatus('ready')
      if (!add) this.currentState.updateLoadedFile(label, sourcePath)
      this.currentState.updateObjectCount(this.entries.length)
      this.syncTransformTarget()
      this.emitSceneChange()
    } catch (err) {
      console.error('Failed to load model:', err)
      // A failed add leaves the existing scene untouched and usable.
      this.setStatus(add ? 'ready' : 'error')
      throw err
    }
  }

  /**
   * Export root. A single object at its imported transform exports exactly as
   * before 0.5.0 (the object itself); a moved object exports with its
   * container, and several objects export together as one scene.
   */
  getModel(): THREE.Object3D | null {
    if (this.entries.length === 0) return null
    if (this.entries.length > 1) return this.modelRoot
    const entry = this.entries[0]
    entry.container.updateMatrix()
    return entry.container.matrix.equals(IDENTITY_MATRIX) ? entry.object : entry.container
  }

  // ===== Scene objects (0.5.0) =====

  /** Loaded objects in load order (drives the outliner). */
  getObjects(): SceneObjectInfo[] {
    return this.entries.map((entry) => ({
      id: entry.id,
      name: entry.name,
      kind: entry.kind,
      transformable: entry.kind !== 'gaussian-splat',
      animation: entry.animation,
    }))
  }

  getSelectedId(): number | null {
    return this.selectedId
  }

  /** Select an object (outliner) or clear the selection with null. */
  selectObject(id: number | null): void {
    const next = id !== null && this.entries.some((entry) => entry.id === id) ? id : null
    if (next === this.selectedId) return
    this.selectedId = next
    this.syncTransformTarget()
    this.emitSceneChange()
  }

  /** Remove one object from the scene; removing the last one closes the scene. */
  removeObject(id: number): void {
    const index = this.entries.findIndex((entry) => entry.id === id)
    if (index < 0) return
    if (this.entries.length === 1) {
      this.clearModel()
      this.currentState.resetLoadedFile()
      return
    }
    const entry = this.entries[index]
    this.animation.remove(entry.id)
    this.transformControls.detach()
    this.modelRoot.remove(entry.container)
    this.disposeObject(entry.object)
    this.entries.splice(index, 1)
    if (this.selectedId === id) this.selectedId = null
    this.applyMaterialMode()

    this.refreshNavBounds()
    this.computeStats()
    if (index === 0) {
      const first = this.entries[0]
      this.currentState.updateLoadedFile(first.name, first.sourcePath)
    }
    this.currentState.updateObjectCount(this.entries.length)
    this.syncTransformTarget()
    this.emitSceneChange()
  }

  /** Subscribe to scene changes (objects, selection, animation layout/state). */
  onSceneChange(listener: () => void): () => void {
    this.sceneListeners.add(listener)
    return () => this.sceneListeners.delete(listener)
  }

  /** Subscribe to animation frames (the global clock moved). */
  onAnimationTick(listener: () => void): () => void {
    this.tickListeners.add(listener)
    return () => this.tickListeners.delete(listener)
  }

  private emitSceneChange(): void {
    for (const listener of this.sceneListeners) listener()
  }

  /**
   * Resolves once the most recent load's sidecar fetches (textures) have
   * settled, or after `timeoutMs`. The model:// root is one folder at a time,
   * so the app waits on this before pointing it at the next file's folder.
   */
  whenResourcesSettled(timeoutMs: number = 8000): Promise<void> {
    if (this.pendingResources <= 0) return Promise.resolve()
    return new Promise((resolve) => {
      const started = performance.now()
      const poll = () => {
        if (this.pendingResources <= 0 || performance.now() - started > timeoutMs) resolve()
        else window.setTimeout(poll, 50)
      }
      poll()
    })
  }

  private trackPendingResources(manager: THREE.LoadingManager): void {
    this.pendingResources = 0
    const itemStart = manager.itemStart.bind(manager)
    const itemEnd = manager.itemEnd.bind(manager)
    let open = 0
    manager.itemStart = (url) => {
      open++
      this.pendingResources = open
      itemStart(url)
    }
    // three's loaders call itemEnd after itemError too, so this counts both.
    manager.itemEnd = (url) => {
      open = Math.max(0, open - 1)
      this.pendingResources = open
      itemEnd(url)
    }
  }

  // ===== Object transform tools (0.5.0) =====

  /** Switch the viewport tool: select (no gizmo) / translate / rotate / scale. */
  setTransformMode(mode: TransformMode): void {
    this.transformMode = mode
    this.syncTransformTarget()
  }

  getTransformMode(): TransformMode {
    return this.transformMode
  }

  /** True when a transform tool has something to act on (never a splat). */
  canTransform(): boolean {
    return this.transformTarget() !== null
  }

  /** Put the tool's object back at its imported transform. */
  resetObjectTransform(): void {
    const target = this.transformTarget()
    if (!target) return
    target.container.position.set(0, 0, 0)
    target.container.quaternion.identity()
    target.container.scale.set(1, 1, 1)
    target.container.updateMatrixWorld(true)
    this.refreshNavBounds()
    this.updateSelectionBox()
  }

  /**
   * The object the transform tools act on: the outliner selection, or the
   * only object when a single asset is loaded (no outliner needed).
   */
  private transformTarget(): SceneEntry | null {
    const selected = this.entries.find((entry) => entry.id === this.selectedId)
    const target = selected ?? (this.entries.length === 1 ? this.entries[0] : null)
    return target && target.kind !== 'gaussian-splat' ? target : null
  }

  private syncTransformTarget(): void {
    const target = this.transformTarget()
    const helper = this.transformControls.getHelper()
    if (target && this.transformMode !== 'select') {
      this.transformControls.setMode(this.transformMode)
      if (this.transformControls.object !== target.container) {
        this.transformControls.attach(target.container)
      }
      this.transformControls.enabled = true
      helper.visible = true
    } else {
      this.transformControls.detach()
      this.transformControls.enabled = false
      helper.visible = false
    }
    this.updateSelectionBox()
  }

  /** The outline follows the explicitly selected object (not the implicit single one). */
  private updateSelectionBox(): void {
    const selected = this.entries.find((entry) => entry.id === this.selectedId)
    if (!selected || selected.kind === 'gaussian-splat') {
      this.selectionBox.visible = false
      return
    }
    this.selectionBounds.setFromObject(selected.container)
    this.selectionBox.visible = !this.selectionBounds.isEmpty()
  }

  // ===== Animation timeline (0.5.0) =====

  /** Snapshot for the timeline UI. */
  getTimelineState(): TimelineState {
    const layout = this.animation.layout
    const selected = this.entries.find((entry) => entry.id === this.selectedId)
    const placement = selected ? this.animation.placementOf(selected.id) : null
    return {
      hasAnimation: this.animation.hasAnimation,
      fps: layout.fps,
      range: layout.range,
      time: this.animation.time,
      playing: this.animation.playing,
      loop: this.animation.loop,
      normalized: layout.normalized,
      zone:
        selected && placement
          ? {
              id: selected.id,
              name: selected.name,
              start: placement.start,
              end: placement.end,
              offset: this.animation.offsetOf(selected.id),
            }
          : null,
    }
  }

  /** Scrub the global clock (seconds) — previews the whole scene. */
  setAnimationTime(time: number): void {
    this.animation.seek(time)
  }

  setAnimationPlaying(playing: boolean): void {
    this.animation.setPlaying(playing)
    this.emitSceneChange()
  }

  setAnimationLoop(loop: boolean): void {
    this.animation.setLoop(loop)
    this.emitSceneChange()
  }

  /** Slide one object's animation in time (seconds; preview only, not exported). */
  setObjectTimeOffset(id: number, offsetSeconds: number): void {
    this.animation.setOffset(id, offsetSeconds)
    this.emitSceneChange()
  }

  // ===== Orientation correction (0.3.2) =====

  /** Apply a 90° step about a world axis to the loaded asset. */
  applyOrientationStep(axis: OrientationAxis, direction: 1 | -1): void {
    this.orientation.applyAxisStep(axis, direction)
    this.orientationPivot.quaternion.copy(this.orientation.quaternion)
  }

  /** Apply a named up-axis preset to the loaded asset. */
  applyOrientationPreset(preset: UpAxisPreset): void {
    this.orientation.setPreset(preset)
    this.orientationPivot.quaternion.copy(this.orientation.quaternion)
  }

  /** Reset the asset to its as-loaded orientation. */
  resetOrientation(): void {
    this.orientation.reset()
    this.orientationPivot.quaternion.copy(this.orientation.quaternion)
  }

  /** Current orientation state (preset name or 'custom'). */
  getOrientationState(): 'y-up' | 'z-up' | 'z-down' | 'x-up' | 'custom' {
    return this.orientation.currentState
  }

  /** Human-readable up-axis mapping, e.g. "up: +Z → +Y". */
  getOrientationMapping(): string {
    return this.orientation.upMapping
  }

  /** Current correction quaternion — drives export baking. */
  getOrientationQuaternion(): THREE.Quaternion {
    return this.orientation.quaternion
  }

  /** 0.6.0: restore a persisted correction ([x, y, z, w]). */
  setOrientationQuaternion(q: readonly [number, number, number, number]): void {
    this.orientation.setQuaternion(q[0], q[1], q[2], q[3])
    this.orientationPivot.quaternion.copy(this.orientation.quaternion)
  }

  /** Representation kind of the loaded scene (mesh/scene/point-cloud/...). */
  getAssetKind(): AssetKind | null {
    return this.getAssetCapabilities()?.kind ?? null
  }

  /** Capability record for the loaded scene (drives export gating). */
  getAssetCapabilities(): AssetCapabilities | null {
    if (this.entries.length === 0) return null
    if (this.entries.length === 1) return this.entries[0].capabilities
    return mergeCapabilities(this.entries.map((entry) => entry.capabilities))
  }

  private loaderDeps(manager: THREE.LoadingManager): LoaderDeps {
    return {
      manager,
      renderer: this.renderer,
      readSourceBuffer: (p) => this.readSourceBuffer(p),
      listUsdSidecars: (p) => window.electronAPI.listUsdSidecars(p),
    }
  }

  // ===== Gaussian splat rendering (M2) =====
  private splatViewer: GaussianSplats3DViewer | null = null
  private splatObjectUrl: string | null = null
  // NAV-0: data-space bounds of the mounted splat (percentile-clipped,
  // padded), computed at parse time by the loader; `getSceneBounds()`
  // transforms them into world space.
  private splatBounds: SplatBounds | null = null

  /**
   * Mount the @mkkellogg/gaussian-splats-3d DropInViewer into our scene.
   * API notes (verified against 0.4.7 source):
   *  - DropInViewer FORCES selfDrivenMode=false and ignores camera/renderer
   *    options — it self-drives via onBeforeRender on its callback mesh.
   *  - There is NO addSplatBuffer/update on DropInViewer: the public path is
   *    addSplatScene(url, { format: SceneFormat.Splat|Ply }) from a URL.
   *  - Splat bytes live in userData.splatData; we hand them over via a blob:
   *    URL (CSP connect-src allows blob:).
   */
  private async mountSplatRenderer(
    buffer: ArrayBuffer,
    sourceFormat: 'splat' | 'ply',
    splatBounds: SplatBounds | null = null
  ): Promise<void> {
    try {
      const GS3D = await import('@mkkellogg/gaussian-splats-3d')
      this.clearSplatRenderer()

      this.splatObjectUrl = URL.createObjectURL(
        new Blob([buffer], { type: 'application/octet-stream' })
      )
      const format =
        sourceFormat === 'ply' ? GS3D.SceneFormat.Ply : GS3D.SceneFormat.Splat

      const viewer = new GS3D.DropInViewer({
        gpuAcceleratedSort: false,
        sharedMemoryForWorkers: false,
        showLoadingUI: false,
      })
      this.splatViewer = viewer

      await viewer.addSplatScene(this.splatObjectUrl, {
        format,
        showLoadingUI: false,
        splatAlphaRemovalThreshold: 1,
      })

      // 3DGS captures are authored Y-down / Z-forward (COLMAP convention);
      // three.js is Y-up. Rotate π about X (shared constant, see
      // sceneBounds.ts): up becomes up, the capture's viewing direction faces
      // our default camera, and being a proper rotation it cannot mirror the
      // scene. (The library does NOT do this itself — verified against 0.4.7
      // source.) The constant is shared so mount and bounds can never drift.
      viewer.rotation.x = SPLAT_FLIP_ANGLE

      this.orientationPivot.add(viewer)
      // NAV-0: remember the parse-time data-space bounds so getSceneBounds()
      // can transform them into world space (shared π flip + pivot).
      this.splatBounds = splatBounds
      console.info(`[splat] mounted ${sourceFormat} via DropInViewer`)
    } catch (err) {
      console.error('[splat] renderer mount failed:', err)
      this.clearSplatRenderer()
      throw new LoadError(
        'engine-unavailable',
        'The Gaussian splat renderer could not be initialized.',
        err instanceof Error ? err.message : undefined
      )
    }
  }

  private clearSplatRenderer(): void {
    if (this.splatViewer) {
      try {
        this.orientationPivot.remove(this.splatViewer)
        void this.splatViewer.dispose()
      } catch (err) {
        console.warn('[splat] dispose error:', err)
      }
      this.splatViewer = null
    }
    if (this.splatObjectUrl) {
      URL.revokeObjectURL(this.splatObjectUrl)
      this.splatObjectUrl = null
    }
    this.splatBounds = null
  }

  private async readSourceBuffer(sourcePath: string): Promise<ArrayBuffer> {
    if (sourcePath.startsWith('blob:')) {
      const response = await fetch(sourcePath)
      if (!response.ok) {
        throw new Error(`Could not read dropped file (${response.status})`)
      }
      return response.arrayBuffer()
    }

    const buffer = await window.electronAPI.readFile(sourcePath)
    if (!buffer) {
      throw new Error(`Could not read file: ${sourcePath}`)
    }
    return buffer
  }

  /**
   * Parent an imported object into the scene inside its own container and
   * register its (bundled) animation with the global clock.
   */
  private attachObject(result: LoadResult, ext: string, fileName: string, sourcePath: string): SceneEntry {
    const object = result.object
    const animations = result.metadata?.animations

    // Non-PBR materials (FBX/OBJ → Phong/Lambert/Basic) are NOT lit by
    // scene.environment in three.js, so the HDR has no effect. Promote them
    // to MeshStandardMaterial so image-based lighting works everywhere.
    this.promoteMaterialsForLighting(object)

    // Remember each mesh's authored material so we can restore it when
    // switching between shaded / unshaded / normals display modes.
    object.traverse((child) => {
      if (child instanceof THREE.Mesh && child.material) {
        this.originalMaterials.set(child, child.material)
      }
    })

    const container = new THREE.Group()
    container.name = fileName.replace(/\.[^.]+$/, '') || fileName
    container.add(object)
    this.modelRoot.add(container)

    const id = this.nextEntryId++
    // Requirement 1.5: every clip in the file plays as one bundled block.
    const bundle = bundleClips(fileName, animations)
    let animation: ObjectAnimationInfo | null = null
    let motionBounds: THREE.Box3 | null = null
    if (bundle) {
      this.animation.add(id, object, bundle)
      motionBounds = this.measureMotionBounds(id, container, object)
      animation = {
        clipCount: bundle.clips.length,
        clips: bundle.clips,
        fps: bundle.fps,
        firstKey: bundle.start,
        lastKey: bundle.end,
        firstFrame: timeToFrame(bundle.start, bundle.fps),
        lastFrame: timeToFrame(bundle.end, bundle.fps),
      }
    }

    const entry: SceneEntry = {
      id,
      name: fileName,
      sourcePath,
      kind: result.kind,
      container,
      object,
      // Representation-aware capabilities (kind, flags, metadata) so viewport
      // tools, stats, and export decisions can gate on them.
      capabilities: buildCapabilities(result.kind, ext, object, {
        animations,
        metadata: result.metadata,
      }),
      animation,
      motionBounds,
    }
    this.entries.push(entry)
    this.applyMaterialMode()
    return entry
  }

  /**
   * Extent swept by an object's whole animation, in its container's local
   * space. Also lifts frustum culling off animated skinned meshes: three
   * culls them against a bounding sphere cached at one pose, so a character
   * that walks away from it would vanish mid-playback.
   */
  private measureMotionBounds(id: number, container: THREE.Group, object: THREE.Object3D): THREE.Box3 | null {
    const skinned: THREE.SkinnedMesh[] = []
    let skinnedVertices = 0
    object.traverse((child) => {
      if (child instanceof THREE.SkinnedMesh) {
        child.frustumCulled = false
        skinned.push(child)
        skinnedVertices += child.geometry.attributes.position?.count ?? 0
      }
    })
    const poseSkinned = skinnedVertices <= MOTION_BOUNDS_SKINNED_VERTEX_LIMIT

    const swept = new THREE.Box3()
    const pose = new THREE.Box3()
    this.animation.sampleBlock(id, MOTION_BOUNDS_SAMPLES, () => {
      // A skinned mesh caches its box at one pose — recompute it per sample.
      if (poseSkinned) for (const mesh of skinned) mesh.boundingBox = null as unknown as THREE.Box3
      container.updateWorldMatrix(true, true)
      pose.setFromObject(object)
      if (!pose.isEmpty()) swept.union(pose)
    })
    for (const mesh of skinned) mesh.boundingBox = null as unknown as THREE.Box3
    if (swept.isEmpty() || !Number.isFinite(swept.min.x)) return null
    // World → container-local (conservative for a rotated parent).
    return swept.applyMatrix4(new THREE.Matrix4().copy(container.matrixWorld).invert())
  }

  /** Convert Phong/Lambert/Basic materials to Standard for environment lighting. */
  private promoteMaterialsForLighting(root: THREE.Object3D): void {
    const cache = new Map<THREE.Material, THREE.MeshStandardMaterial>()

    const promote = (material: THREE.Material): THREE.Material => {
      if (
        material instanceof THREE.MeshStandardMaterial ||
        material instanceof THREE.MeshPhysicalMaterial
      ) {
        return material
      }
      const cached = cache.get(material)
      if (cached) return cached

      const src = material as THREE.MeshPhongMaterial &
        THREE.MeshLambertMaterial &
        THREE.MeshBasicMaterial
      const std = new THREE.MeshStandardMaterial({
        name: material.name,
        side: material.side,
        transparent: material.transparent,
        opacity: material.opacity,
        alphaTest: material.alphaTest,
        vertexColors: src.vertexColors,
        flatShading: 'flatShading' in src ? Boolean(src.flatShading) : false,
        metalness: 0.0,
        roughness: 0.85,
      })

      if (src.color) std.color.copy(src.color)
      if (src.emissive) std.emissive.copy(src.emissive)
      if (src.map) std.map = src.map
      if (src.emissiveMap) {
        std.emissiveMap = src.emissiveMap
        std.emissiveIntensity = 1
        if (std.emissive.getHex() === 0x000000) std.emissive.setHex(0xffffff)
      }
      if (src.normalMap) std.normalMap = src.normalMap
      if (src.bumpMap) std.bumpMap = src.bumpMap
      if (src.aoMap) std.aoMap = src.aoMap
      if (src.alphaMap) std.alphaMap = src.alphaMap
      if (src.specularMap) std.roughnessMap = src.specularMap

      cache.set(material, std)
      return std
    }

    root.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return
      if (Array.isArray(child.material)) {
        child.material = child.material.map(promote)
      } else if (child.material) {
        child.material = promote(child.material)
      }
    })
  }

  // ===== Camera =====

  /**
   * World-space bounds of the whole scene (NAV-0): the union of the model's
   * `Box3` and the splat's data-space bounds transformed by the shared π
   * flip composed with the orientation pivot's world matrix. Returns `null`
   * only when neither source reports a usable extent.
   */
  getSceneBounds(): THREE.Box3 | null {
    let box: THREE.Box3 | null = null
    if (this.entries.length > 0) {
      // 0.5.0: an animated object contributes the extent of its whole motion.
      const modelBox = new THREE.Box3()
      const part = new THREE.Box3()
      this.modelRoot.updateWorldMatrix(true, false)
      for (const entry of this.entries) {
        entry.container.updateWorldMatrix(false, false)
        if (entry.motionBounds) {
          part.copy(entry.motionBounds).applyMatrix4(entry.container.matrixWorld)
        } else {
          part.setFromObject(entry.container)
        }
        if (!part.isEmpty()) modelBox.union(part)
      }
      // An empty placeholder group (the splat mount case) has no extent;
      // start from a zero box so the splat union below is not swallowed.
      if (Number.isFinite(modelBox.min.x) && !modelBox.isEmpty()) {
        box = modelBox
      } else {
        box = new THREE.Box3(new THREE.Vector3(), new THREE.Vector3())
      }
    }
    if (this.splatBounds) {
      this.orientationPivot.updateMatrixWorld(true)
      const world = transformBoxCorners(
        this.splatBounds,
        SPLAT_FLIP_MATRIX,
        this.orientationPivot.matrixWorld.elements
      )
      const splatBox = new THREE.Box3(
        new THREE.Vector3(...world.min),
        new THREE.Vector3(...world.max)
      )
      box = box ? box.union(splatBox) : splatBox
    }
    return box && !box.isEmpty() ? box : null
  }

  /**
   * NAV-1: publish the scene's bounding sphere to the navigation seam — the
   * traverse -> orbit handoff fallback distance and Traverse's base speed
   * scale off it. Re-run on load/clear.
   */
  private refreshNavBounds(): void {
    const box = this.getSceneBounds()
    if (!box) {
      this.navContext.bounds = null
      this.traverse.sceneBoundsRadius = undefined
      this.traverse.sceneBoundsCenter = undefined
      if (this.gridUnit !== 1) this.rebuildGrid()
      return
    }
    const sphere = box.getBoundingSphere(new THREE.Sphere())
    this.navContext.bounds = { center: sphere.center, radius: sphere.radius }
    // 0.6.0: the grid follows the scene's size by powers of ten.
    if (gridUnit(sphere.radius) !== this.gridUnit) this.rebuildGrid()
    this.post.setSceneRadius(sphere.radius)
    this.traverse.sceneBoundsRadius = sphere.radius
    this.traverse.sceneBoundsCenter = { x: sphere.center.x, y: sphere.center.y, z: sphere.center.z }
  }

  fitCameraToModel(): void {
    // NAV-0: fit against the whole scene (model ∪ transformed splat bounds),
    // so a splat load — whose model group is an empty placeholder — gets the
    // same per-load camera limits and framing as a mesh.
    const box = this.getSceneBounds()
    if (!box) return
    const center = box.getCenter(new THREE.Vector3())
    const { halfDiagonal } = measureBox(box.min, box.max)
    if (!Number.isFinite(halfDiagonal) || halfDiagonal <= 0) return
    // 0.3.3: derive control limits per load — the fixed maxDistance=200 made
    // large assets unzoomable-out and tiny assets zoom-to-far.
    const limits = computeCameraLimits(halfDiagonal)
    this.camera.near = limits.near
    this.camera.far = limits.far
    this.camera.updateProjectionMatrix()
    this.controls.minDistance = limits.minDistance
    this.controls.maxDistance = limits.maxDistance

    // Fit using both vertical and horizontal FOV; keep the user's current
    // view direction (no direction jump) — padding 1.15 ≈ 15% breathing room.
    const aspect = this.renderer.domElement.clientWidth / this.renderer.domElement.clientHeight
    // 0.5.0: "current view direction" is where the camera is looking FROM
    // relative to what it looks AT — not relative to the new center. Measuring
    // from the new center flipped the view for assets centered far from the
    // old target (a centimeter-scale FBX ended up seen from underneath).
    const viewOffset =
      this.navigation.activeName === 'orbit'
        ? this.camera.position.clone().sub(this.controls.target)
        : this.camera.getWorldDirection(new THREE.Vector3()).negate()
    const frame = frameCamera({
      radius: halfDiagonal,
      target: center,
      cameraPosition: viewOffset.add(center),
      fovYDegrees: this.camera.fov,
      aspect,
    })
    this.camera.position.set(frame.position.x, frame.position.y, frame.position.z)
    this.controls.target.copy(center)
    this.resyncNavigation()
    // A fit during a SpaceMouse capture also moves what the cap turns about.
    if (this.navigation.capturing && this.navContext.captureOrigin === 'orbit') {
      this.navContext.capturePivot = { x: center.x, y: center.y, z: center.z }
    }
  }

  /**
   * NAV-1: re-seat the active navigation mode after a direct camera/target
   * mutation (fit/reset while in Traverse would otherwise leave the yaw/pitch
   * pose stale; in Orbit this is the usual controls.update()).
   */
  private resyncNavigation(): void {
    if (this.navigation.activeName === 'orbit') {
      this.controls.update()
    } else {
      this.navigation.refresh()
    }
  }

  resetCamera(): void {
    this.camera.position.set(3, 2, 5)
    this.controls.target.set(0, 0, 0)
    this.resyncNavigation()
  }

  // ===== Navigation mode (NAV-1) =====

  /**
   * Switch the active navigation mode ('orbit' | 'traverse'). The
   * NavigationManager runs the camera handoff on every switch, so the view
   * (position + direction) is preserved losslessly. Session-internal.
   */
  setNavigationMode(name: string): void {
    // An explicit switch during a SpaceMouse capture ends the capture first
    // (the manager hands the camera back, then switches).
    const wasCapturing = this.navigation.capturing
    if (wasCapturing) this.spaceMouse?.disarm()
    this.navigation.setNavigationMode(name)
    if (wasCapturing) this.emitSpaceMouseCapture()
  }

  /**
   * The navigation mode the user is in ('orbit' | 'traverse'). During a
   * SpaceMouse capture this is the mode the camera returns to.
   */
  getNavigationMode(): string {
    return this.navigation.baseName
  }

  // ===== SpaceMouse navigation (0.6.0) =====

  /**
   * Create the SpaceMouse controller. Nothing touches WebHID until
   * `setSpaceMouseEnabled(true)`.
   */
  createSpaceMouse(handlers: SpaceMouseHandlers): SpaceMouseController {
    const hid = (navigator as Navigator & { hid?: HidLike }).hid ?? null
    this.spaceMouse = new SpaceMouseController(hid, handlers)
    return this.spaceMouse
  }

  /**
   * The setting. On: enumerate, open the device, listen for plug/unplug, and
   * watch the viewport for the mouse taking over. Off: end any capture, close
   * the device, remove every listener.
   */
  async setSpaceMouseEnabled(enabled: boolean): Promise<void> {
    const sm = this.spaceMouse
    if (!sm) return
    if (enabled) {
      this.hookSpaceMouseEvents(true)
      await sm.enable()
    } else {
      this.endSpaceMouseCapture()
      this.hookSpaceMouseEvents(false)
      await sm.disable()
    }
  }

  /** The sensitivity settings; applied from the next frame on. */
  setSpaceMouseTuning(tuning: Partial<SpaceMouseTuning>): void {
    this.spaceMouse?.setTuning(tuning)
  }

  /** True while the SpaceMouse owns the camera (what the HUD shows). */
  isSpaceMouseCapturing(): boolean {
    return this.navigation.capturing
  }

  /** Called when a capture starts (true) or ends (false). */
  onSpaceMouseCapture(listener: (capturing: boolean) => void): () => void {
    this.spaceMouseCaptureListeners.add(listener)
    return () => this.spaceMouseCaptureListeners.delete(listener)
  }

  private emitSpaceMouseCapture(): void {
    const capturing = this.navigation.capturing
    for (const listener of this.spaceMouseCaptureListeners) listener(capturing)
  }

  /** Hand the camera back to the mode it was captured from. */
  private endSpaceMouseCapture(): void {
    if (!this.navigation.capturing) return
    this.spaceMouse?.disarm()
    this.navigation.release()
    this.emitSpaceMouseCapture()
  }

  private hookSpaceMouseEvents(on: boolean): void {
    if (on === this.spaceMouseEventsHooked) return
    this.spaceMouseEventsHooked = on
    // Capture phase on the window: these run before the viewport's own
    // listeners see the same event. A press therefore ends the capture and
    // re-enables Orbit or Traverse first, and then starts their drag — the
    // click that takes the camera back is not lost.
    if (on) {
      window.addEventListener('pointerdown', this.onSpaceMousePointerDown, true)
      window.addEventListener('pointerup', this.onSpaceMousePointerUp, true)
      window.addEventListener('pointercancel', this.onSpaceMousePointerUp, true)
      window.addEventListener('blur', this.onSpaceMouseWindowBlur)
      window.addEventListener('wheel', this.onSpaceMouseWheel, { capture: true, passive: false })
    } else {
      window.removeEventListener('pointerdown', this.onSpaceMousePointerDown, true)
      window.removeEventListener('pointerup', this.onSpaceMousePointerUp, true)
      window.removeEventListener('pointercancel', this.onSpaceMousePointerUp, true)
      window.removeEventListener('blur', this.onSpaceMouseWindowBlur)
      window.removeEventListener('wheel', this.onSpaceMouseWheel, { capture: true })
      this.canvasPointerHeld = false
    }
  }

  private onSpaceMousePointerDown = (event: PointerEvent): void => {
    if (event.target !== this.canvas) return
    this.canvasPointerHeld = true
    this.endSpaceMouseCapture()
  }

  private onSpaceMousePointerUp = (event: PointerEvent): void => {
    if (event.buttons === 0) this.canvasPointerHeld = false
  }

  /**
   * A button released outside the window never reports its pointerup here.
   * Leaving the window clears "the mouse has the camera", so a missed release
   * cannot keep the SpaceMouse locked out.
   */
  private onSpaceMouseWindowBlur = (): void => {
    this.canvasPointerHeld = false
  }

  /**
   * The 3DxWare driver turns cap motion into mouse-wheel events for an
   * application it has no profile for. While the cap is off rest (and briefly
   * after) those are dropped here, before Orbit's zoom, Traverse's dolly or
   * the sidebar's scrolling can act on them. A real wheel is untouched as
   * long as the cap is at rest.
   */
  private onSpaceMouseWheel = (event: WheelEvent): void => {
    if (!this.spaceMouse?.wheelGuard(performance.now())) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }

  /** Per frame, before the navigation manager updates: input and capture. */
  private stepSpaceMouse(sm: SpaceMouseController, delta: number): void {
    const now = performance.now()
    const frame = sm.sample(now, delta)
    // HID input is not routed by window focus: without this rule the cap
    // would move this camera while the user works in another application.
    const focused = document.hasFocus()
    const allowed = focused && !this.canvasPointerHeld && !this.transformControls.dragging
    const event = sm.stepCapture(allowed, now)
    if (event === 'capture') {
      if (this.navigation.capture('spacemouse')) this.emitSpaceMouseCapture()
      else sm.disarm()
    } else if (event === 'release') {
      if (this.navigation.release()) this.emitSpaceMouseCapture()
    }
    this.spaceMouseMode.setInput(frame.input)
    if (frame.fit && focused) this.fitCameraToModel()
  }

  /**
   * The rotation centre for an Orbit-capture, chosen once as the cap leaves
   * rest. 3Dconnexion's "auto" rule: while the whole scene is in view, its
   * centre; once the view is inside the scene, the surface at the centre of
   * the view. A miss (or a scene too heavy to ray-test) returns null and the
   * capture keeps the orbit target the user was already turning about.
   */
  private pickSpaceMousePivot(): THREE.Vector3 | null {
    const bounds = this.navContext.bounds
    if (!bounds) return null
    this.camera.updateMatrixWorld()
    const forward = this.camera.getWorldDirection(new THREE.Vector3())
    const center = new THREE.Vector3(bounds.center.x, bounds.center.y, bounds.center.z)
    const toCenter = center.clone().sub(this.camera.position)
    const distance = toCenter.length()
    if (distance > bounds.radius && bounds.radius > 0) {
      const offAxis = forward.angleTo(toCenter)
      const angularRadius = Math.asin(Math.min(1, bounds.radius / distance))
      const halfVertical = (this.camera.fov * Math.PI) / 360
      const halfHorizontal = Math.atan(Math.tan(halfVertical) * this.camera.aspect)
      if (offAxis + angularRadius <= Math.min(halfVertical, halfHorizontal)) return center
    }
    if (this.totalTriangles > SPACEMOUSE_PICK_TRIANGLE_BUDGET) return null
    const raycaster = new THREE.Raycaster()
    raycaster.set(this.camera.position, forward)
    const hit = raycaster
      .intersectObject(this.modelRoot, true)
      .find((h) => (h.object as THREE.Mesh).isMesh === true && h.object.visible)
    return hit ? hit.point : null
  }

  // ===== Gamepad navigation (NAV-3) =====

  /**
   * Create the opt-in gamepad controller. `onFrame` is bound here to the
   * viewer's own fit (A button = frame the model); the app layer supplies
   * the UI-facing handlers (auto-switch toast, status line, notices).
   */
  createGamepadNav(handlers: Omit<GamepadNavHandlers, 'onFrame'>): GamepadNavController {
    const nav = new GamepadNavController({ ...handlers, onFrame: () => this.fitCameraToModel() })
    this.gamepadNav = nav
    return nav
  }

  /**
   * NAV-3 opt-in gate: enable registers the Gamepad listeners and polls once;
   * disable detaches them entirely — with the setting off the Gamepad API is
   * never touched (phantom-HID safety). The caller decides the mode hand-back
   * from `hadActivePad`.
   */
  setGamepadNavEnabled(enabled: boolean): void {
    if (!this.gamepadNav) return
    if (enabled) this.gamepadNav.enable()
    else this.gamepadNav.disable()
  }

  setGamepadInvertY(invert: boolean): void {
    this.gamepadNav?.setInvertY(invert)
  }

  // ===== Stats =====

  computeStats(): void {
    this.totalVertices = 0
    this.totalTriangles = 0

    for (const entry of this.entries) {
      // Point clouds count points, not triangles.
      if (entry.kind === 'point-cloud') {
        entry.object.traverse((child) => {
          if (child instanceof THREE.Points) {
            const pos = child.geometry.attributes.position
            if (pos) this.totalVertices += pos.count
          }
        })
        continue
      }

      entry.object.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          const geo = child.geometry
          if (geo.index) {
            this.totalTriangles += geo.index.count / 3
          } else if (geo.attributes.position) {
            this.totalTriangles += geo.attributes.position.count / 3
          }
          if (geo.attributes.position) {
            this.totalVertices += geo.attributes.position.count
          }
        }
      })
    }
  }

  getStats(): { vertices: number; triangles: number } {
    return { vertices: this.totalVertices, triangles: this.totalTriangles }
  }

  // ===== Cleanup =====

  clearModel(): void {
    // Splat renderer must go with the model (dispose path — no GPU leaks).
    this.clearSplatRenderer()
    this.animation.clear()
    this.transformControls.detach()
    this.transformControls.enabled = false
    this.transformControls.getHelper().visible = false
    this.selectionBox.visible = false
    this.selectedId = null
    const hadEntries = this.entries.length > 0
    for (const entry of this.entries) {
      this.modelRoot.remove(entry.container)
      entry.object.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.geometry.dispose()
        }
      })
    }
    this.entries = []
    this.refreshNavBounds()

    // Dispose authored materials plus any generated display-mode overrides
    this.originalMaterials.forEach((mat) => {
      ;(Array.isArray(mat) ? mat : [mat]).forEach((m) => m.dispose())
    })
    this.originalMaterials.clear()
    this.disposeOverrideMaterials()

    this.totalVertices = 0
    this.totalTriangles = 0
    this.currentState.updateObjectCount(0)
    if (hadEntries) this.emitSceneChange()
  }

  /** Dispose one removed object's geometry and authored materials. */
  private disposeObject(object: THREE.Object3D): void {
    object.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return
      child.geometry.dispose()
      const original = this.originalMaterials.get(child)
      if (original) {
        ;(Array.isArray(original) ? original : [original]).forEach((m) => m.dispose())
        this.originalMaterials.delete(child)
      }
    })
  }

  // ===== Visualization Toggles =====

  setWireframe(wireframe: boolean): void {
    this.wireframe = wireframe
    this.post.setAoSuppressed(wireframe)
    this.applyMaterialMode()
  }

  setShaded(shaded: boolean): void {
    this.shaded = shaded
    this.applyMaterialMode()
  }

  setNormals(showNormals: boolean): void {
    this.showNormals = showNormals
    this.applyMaterialMode()
  }

  /**
   * Apply the active display mode to every mesh. Priority:
   * normals > unshaded > shaded (original), with wireframe layered on top.
   */
  private applyMaterialMode(): void {
    if (this.entries.length === 0) return
    this.disposeOverrideMaterials()

    this.modelRoot.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return
      const original = this.originalMaterials.get(child)
      if (!original) return

      if (this.showNormals) {
        const mat = new THREE.MeshNormalMaterial({ wireframe: this.wireframe })
        child.material = mat
        this.overrideMaterials.push(mat)
      } else if (!this.shaded) {
        const mat = Array.isArray(original)
          ? original.map((m) => this.toUnlit(m))
          : this.toUnlit(original)
        child.material = mat
        ;(Array.isArray(mat) ? mat : [mat]).forEach((m) => this.overrideMaterials.push(m))
      } else {
        child.material = original
        this.setMaterialWireframe(original, this.wireframe)
      }
    })
  }

  private toUnlit(material: THREE.Material): THREE.Material {
    const src = material as THREE.MeshStandardMaterial
    return new THREE.MeshBasicMaterial({
      map: src.map ?? null,
      color: src.color ? src.color.clone() : new THREE.Color(0xffffff),
      transparent: src.transparent,
      opacity: src.opacity,
      vertexColors: src.vertexColors,
      side: src.side,
      wireframe: this.wireframe,
    })
  }

  private setMaterialWireframe(material: THREE.Material | THREE.Material[], wireframe: boolean): void {
    const apply = (m: THREE.Material) => {
      if ('wireframe' in m) (m as THREE.MeshStandardMaterial).wireframe = wireframe
    }
    if (Array.isArray(material)) material.forEach(apply)
    else apply(material)
  }

  private disposeOverrideMaterials(): void {
    this.overrideMaterials.forEach((m) => m.dispose())
    this.overrideMaterials = []
  }

  setGridVisible(visible: boolean): void {
    this.gridVisible = visible
    if (this.gridHelper) this.gridHelper.visible = visible
  }

  /**
   * 0.6.0: cells per side and cell scale (Visualization panel). Only the grid
   * helper is replaced — camera, controls and scene bounds are not touched.
   */
  setGrid(cells: number, scale: number): void {
    if (cells === this.gridCells && scale === this.gridCellScale && this.gridHelper) return
    this.gridCells = cells
    this.gridCellScale = scale
    this.rebuildGrid()
  }

  /** The grid as currently drawn (QA and tests). */
  getGridSpec(): { size: number; divisions: number; cell: number; unit: number } {
    return gridSpec(this.gridCells, this.gridCellScale, this.navContext?.bounds?.radius ?? null)
  }

  private rebuildGrid(): void {
    // `navContext` does not exist yet when the constructor builds the first grid.
    const radius = this.navContext?.bounds?.radius ?? null
    const spec = gridSpec(this.gridCells, this.gridCellScale, radius)
    this.gridUnit = spec.unit
    if (this.gridHelper) {
      this.scene.remove(this.gridHelper)
      this.gridHelper.geometry.dispose()
      this.gridHelper.material.dispose()
    }
    this.gridHelper = new THREE.GridHelper(spec.size, spec.divisions, 0x5f5c57, 0x2c2c2c)
    this.gridHelper.material.opacity = 0.3
    this.gridHelper.material.transparent = true
    this.gridHelper.visible = this.gridVisible
    this.scene.add(this.gridHelper)
  }

  setAxesVisible(visible: boolean): void {
    if (this.axesHelper) this.axesHelper.visible = visible
  }

  setAutoRotate(enabled: boolean): void {
    this.controls.autoRotate = enabled
    this.controls.autoRotateSpeed = 2.0
  }

  /** Point-cloud point size (pixels). Applies to every THREE.Points in the scene. */
  setPointSize(size: number): void {
    this.scene.traverse((child) => {
      if (child instanceof THREE.Points) {
        const mat = child.material as THREE.PointsMaterial
        mat.size = size
      }
    })
  }

  setBackground(color: string): void {
    // 0.5.1: three neutral solids. 'dark' is the Tech Moca viewer well and the
    // fallback for an unknown value.
    const colorMap: Record<string, number> = {
      'dark': 0x101010,
      'stone': 0x5f5c57,
      'greige': 0xece9e2,
    }

    const hex = colorMap[color] ?? colorMap.dark
    this.currentBackgroundHex = hex
    this.applySceneBackground()
  }

  /**
   * The one place scene.background is decided: the solid colour, the
   * environment, or the environment blurred (0.6.0).
   */
  private applySceneBackground(): void {
    if (!this.showEnvBackground || !this.envEquirect) {
      this.scene.background = new THREE.Color(this.currentBackgroundHex)
      this.scene.backgroundBlurriness = 0
      this.post.setBackgroundBlur(false)
      return
    }
    if (this.backgroundBlur && this.backgroundBlurMethod === 'pmrem' && this.envPMREM) {
      this.scene.background = this.envPMREM
      this.scene.backgroundBlurriness = BACKGROUND_BLURRINESS
      this.post.setBackgroundBlur(false)
    } else {
      this.scene.background = this.envEquirect
      this.scene.backgroundBlurriness = 0
      this.post.setBackgroundBlur(this.backgroundBlur)
    }
  }

  /** 0.6.0: blur the environment while it is shown as the background. */
  setBackgroundBlur(enabled: boolean): void {
    this.backgroundBlur = enabled
    this.applySceneBackground()
  }

  /** QA: switch the blur method at runtime (the shipped one is the constant). */
  setBackgroundBlurMethod(method: BackgroundBlurMethod): void {
    this.backgroundBlurMethod = method
    this.applySceneBackground()
  }

  // ===== Environment / Image-Based Lighting =====

  async setEnvironment(name: string): Promise<void> {
    // 0.6.0: the settings are re-applied after every load; an environment that
    // is already in place is not fetched and prefiltered again.
    if (name === this.currentEnvName && this.envEquirect) return
    this.currentEnvName = name

    if (!name || name === 'none') {
      this.disposeEnvironment()
      this.scene.environment = null
      this.applySceneBackground()
      this.applyLightDimming(false)
      return
    }

    const requestId = ++this.envRequestId
    try {
      const texture = await this.hdrLoader.loadAsync(`/env/${name}.hdr`)
      // A newer request superseded this one; discard the result
      if (requestId !== this.envRequestId) {
        texture.dispose()
        return
      }

      texture.mapping = THREE.EquirectangularReflectionMapping

      const pmrem = this.pmremGenerator!.fromEquirectangular(texture).texture

      // Swap in the new maps, disposing the previous ones
      this.disposeEnvironment()
      this.envEquirect = texture
      this.envPMREM = pmrem

      this.scene.environment = pmrem
      this.applySceneBackground()
      this.applyLightDimming(true)
    } catch (err) {
      console.error(`Failed to load environment "${name}":`, err)
    }
  }

  setEnvironmentIntensity(value: number): void {
    this.scene.environmentIntensity = value
    this.scene.backgroundIntensity = value
    this.post.setLightingIntensity(value)
  }

  setEnvironmentRotation(degrees: number): void {
    const rad = (degrees * Math.PI) / 180
    // Mutate the existing Euler objects rather than replacing them: materials
    // cache a reference to scene.environmentRotation when their program is
    // compiled, so swapping in a new Euler would leave the lighting stale.
    this.scene.environmentRotation.set(0, rad, 0)
    this.scene.backgroundRotation.set(0, rad, 0)
  }

  setEnvironmentAsBackground(enabled: boolean): void {
    this.showEnvBackground = enabled
    this.applySceneBackground()
  }

  private applyLightDimming(envActive: boolean): void {
    const factor = envActive ? this.dimFactor : 1
    this.ambientLight.intensity = this.baseAmbientIntensity * factor
    this.directionalLight.intensity = this.baseDirectionalIntensity * factor
  }

  private disposeEnvironment(): void {
    if (this.envPMREM) {
      this.envPMREM.dispose()
      this.envPMREM = null
    }
    if (this.envEquirect) {
      this.envEquirect.dispose()
      this.envEquirect = null
    }
  }

  /** Keys are listed in toneMapping.ts; an unknown key falls back to ACES. */
  setToneMapping(value: string): void {
    this.renderer.toneMapping = toneMappingFor(value)
  }

  setAmbientOcclusion(enabled: boolean): void {
    this.post.setAoEnabled(enabled)
  }

  setBloom(enabled: boolean): void {
    this.post.setBloomEnabled(enabled)
  }

  /** 0.6.0: strength sliders beside the two switches (0 … 1). */
  setAmbientOcclusionIntensity(intensity: number): void {
    this.post.setAoIntensity(intensity)
  }

  setBloomIntensity(intensity: number): void {
    this.post.setBloomStrength(intensity)
  }

  setExposure(value: number): void {
    this.renderer.toneMappingExposure = value
  }

  setShadowType(value: string): void {
    this.renderer.shadowMap.type = value === 'soft'
      ? THREE.PCFShadowMap
      : value === 'hard'
        ? THREE.BasicShadowMap
        : 0 // NoShadowMap
    this.directionalLight.castShadow = value !== 'none'
  }

  // ===== Render Loop =====

  startRenderLoop(): void {
    const animate = () => {
      requestAnimationFrame(animate)

      this.timer.update()
      const delta = this.timer.getDelta()

      // NAV-1: the active navigation mode advances — in Orbit this is the
      // single controls.update() per frame; in Traverse the fly camera.
      // NAV-3: poll the gamepad (only when enabled) so its frame feeds this
      // frame's traverse update. When off, poll() is unreachable and the
      // Gamepad API is never touched.
      const gnav = this.gamepadNav
      this.traverse.setGamepadFrame(gnav && gnav.enabled ? gnav.poll(performance.now()) : null)
      // 0.6.0: the SpaceMouse may take or hand back the camera here, before
      // the one active mode advances — so exactly one mode moves it per frame.
      const sm = this.spaceMouse
      if (sm && sm.enabled) this.stepSpaceMouse(sm, delta)
      this.navigation.update(delta)

      // 0.5.0: one global animation clock for every loaded object.
      const wasPlaying = this.animation.playing
      if (this.animation.update(delta)) {
        for (const listener of this.tickListeners) listener()
      }
      // A non-looping run just reached the last frame — refresh the controls.
      if (wasPlaying && !this.animation.playing) this.emitSceneChange()
      if (this.selectionBox.visible) this.updateSelectionBox()

      // DropInViewer self-drives sorting via onBeforeRender — no update() call.
      this.post.render()
    }
    animate()
  }

  // ===== Status =====

  setStatus(status: 'ready' | 'loading' | 'error'): void {
    this.currentState.updateStatus(status)
  }

  // ===== Screenshot =====
  // No UI since 0.5.1: the sidebar button and its IPC were removed. Kept for
  // the image-export feature when it is revisited.

  async takeScreenshot(): Promise<string | null> {
    this.post.render()
    const dataURL = this.canvas.toDataURL('image/png')
    return dataURL
  }

  // ===== Dispose =====

  dispose(): void {
    this.clearModel()
    this.transformControls.dispose()
    this.gamepadNav?.dispose()
    this.hookSpaceMouseEvents(false)
    this.spaceMouse?.dispose()
    this.traverse.dispose()
    this.disposeEnvironment()
    this.post.dispose()
    this.renderer.dispose()
    this.pmremGenerator?.dispose()
    this.timer.disconnect()
  }
}
