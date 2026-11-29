// 0.6.0: SpaceMouse navigation — the device side and the navigation mode.
//
// The device is read through WebHID in the renderer. No native module, no
// driver SDK: Chromium opens the HID device (shared with the 3DxWare driver
// when that is running), and the main process decides which devices may be
// opened at all (src/main/hidAccess.ts).
//
// The gate is structural, like the gamepad's. While the setting is off,
// `navigator.hid` is never touched: no enumeration, no listeners, no open
// device; and the main process refuses every HID device. Turning it on
// enumerates once, opens the first 6DOF device, and listens for plug and
// unplug. With no device present the only thing left running is that
// connect listener.
//
// Two classes:
//
//   SpaceMouseController   device lifecycle, raw reports → filtered NavInput,
//                          the capture state machine (who has the camera)
//   SpaceMouseMode         the 'spacemouse' NavigationMode: while it is active
//                          it is the only thing that moves the camera
//
// Capture: the cap leaving its deadzone takes the camera from whichever mode
// the user is in; the mode it came from decides the behaviour.
//   from Orbit      Orbit-capture — turn about a pivot, pan, dolly
//   from Traverse   Fly-capture — Traverse's own fly model, driven by the cap
// The camera goes back to that mode when the cap has rested, when the mouse is
// pressed on the viewport, on an explicit mode switch, when the window loses
// focus, or when the device goes away (ViewerApp wires those). HID input is not
// routed by window focus, so without the focus rule the cap would move this
// app's camera while the user works in another one.
//
// DOM-free except for the injected `HidLike` (`navigator.hid`), so both
// classes run under the unit tests with fakes (tests/spaceMouse*.test.ts).

import {
  traverseForward,
  type NavContext,
  type NavigationMode,
  type V3,
} from './NavigationController'
import { TRAVERSE_CONFIG, clampPitch, flyAdvance } from './traverseMath'
import {
  BUTTON_FIT,
  applyReport,
  emptyRaw,
  fallbackLayout,
  layoutFromCollections,
  normalizeAxes,
  type HidCollectionLike,
  type ReportData,
  type SpaceMouseLayout,
  type SpaceMouseRaw,
} from './spaceMouseReport'
import {
  SPACEMOUSE_CONFIG,
  SPACEMOUSE_TUNING_DEFAULTS,
  applyTuning,
  disarmCapture,
  flyWish,
  initialCaptureState,
  inputActive,
  orbitCaptureStep,
  sanitizeTuning,
  shapeInput,
  smoothInput,
  stepCapture,
  wheelGuardActive,
  zeroInput,
  type CaptureEvent,
  type CaptureState,
  type NavInput,
  type SpaceMouseTuning,
} from './spaceMouseMath'
import { is3dconnexionDevice, knownSpaceMouse } from '../../../shared/spaceMouseDevices'

// ===== WebHID, structurally ==================================================

export interface HidInputReportEventLike {
  reportId: number
  data: ReportData
}

/** `HIDDevice`, the part used here. */
export interface HidDeviceLike {
  vendorId: number
  productId: number
  productName: string
  opened: boolean
  collections: readonly HidCollectionLike[]
  open(): Promise<void>
  close(): Promise<void>
  addEventListener(type: 'inputreport', listener: (event: HidInputReportEventLike) => void): void
  removeEventListener(type: 'inputreport', listener: (event: HidInputReportEventLike) => void): void
}

export interface HidConnectionEventLike {
  device: HidDeviceLike
}

/** `navigator.hid`, the part used here. */
export interface HidLike {
  getDevices(): Promise<HidDeviceLike[]>
  addEventListener(type: 'connect' | 'disconnect', listener: (event: HidConnectionEventLike) => void): void
  removeEventListener(type: 'connect' | 'disconnect', listener: (event: HidConnectionEventLike) => void): void
}

export interface SpaceMouseHandlers {
  /** The connected device's name, or null when none is in use. */
  onStatus(name: string | null): void
  /**
   * Tell the main process whether HID access is permitted (the setting).
   * Awaited before the first enumeration.
   */
  allow?(enabled: boolean): Promise<void> | void
}

export interface SpaceMouseFrame {
  /** Filtered camera-sense input for this frame. */
  input: NavInput
  /** The FIT button went down since the last frame. */
  fit: boolean
}

// ===== Controller ============================================================

export class SpaceMouseController {
  /** True while the feature is on (listeners registered, device may be open). */
  enabled = false

  private readonly hid: HidLike | null
  private readonly handlers: SpaceMouseHandlers
  private device: HidDeviceLike | null = null
  private layout: SpaceMouseLayout | null = null
  private raw: SpaceMouseRaw = emptyRaw()
  private readonly normalized = [0, 0, 0, 0, 0, 0]
  private smoothed: NavInput = zeroInput()
  private target: NavInput = zeroInput()
  private capture: CaptureState = initialCaptureState()
  private lastReportMs = 0
  private lastNonZeroMs: number | null = null
  private fitHeld = false
  private fitPending = false
  /** The user's sensitivity settings (Settings → Navigation → SpaceMouse). */
  private tuning: SpaceMouseTuning = { ...SPACEMOUSE_TUNING_DEFAULTS }
  /** Bumped by every enable/disable, so a slow async step can tell it is stale. */
  private generation = 0
  /** The queued asynchronous halves of enable/disable (see `enable`). */
  private pending: Promise<void> = Promise.resolve()

  constructor(hid: HidLike | null, handlers: SpaceMouseHandlers) {
    this.hid = hid
    this.handlers = handlers
  }

  /** The device in use, by name. */
  get deviceName(): string | null {
    return this.device ? this.device.productName || 'SpaceMouse' : null
  }

  /** The SpaceMouse owns the camera. */
  get capturing(): boolean {
    return this.capture.captured
  }

  /**
   * The sensitivity settings. Takes effect on the next frame, also in the
   * middle of a gesture: the gains scale the output, so nothing has to settle.
   * Works with the feature off and with no device; values out of range clamp.
   */
  setTuning(tuning: Partial<SpaceMouseTuning>): void {
    this.tuning = sanitizeTuning({ ...this.tuning, ...tuning })
  }

  getTuning(): SpaceMouseTuning {
    return { ...this.tuning }
  }

  /**
   * `enabled` flips at once; the asynchronous part (telling main, opening or
   * closing the device) is queued, so a quick off-then-on closes the device
   * completely before it is opened again instead of racing the close.
   */
  enable(): Promise<void> {
    if (this.enabled) return this.pending
    this.enabled = true
    const generation = ++this.generation
    return this.enqueue(async () => {
      await this.handlers.allow?.(true)
      // Turned off again before this ran: the queued disable follows.
      if (generation !== this.generation || !this.hid) return
      this.hid.addEventListener('connect', this.onConnect)
      this.hid.addEventListener('disconnect', this.onDisconnect)
      await this.scan(generation)
    })
  }

  disable(): Promise<void> {
    if (!this.enabled) return this.pending
    this.enabled = false
    ++this.generation
    if (this.hid) {
      this.hid.removeEventListener('connect', this.onConnect)
      this.hid.removeEventListener('disconnect', this.onDisconnect)
    }
    return this.enqueue(async () => {
      await this.detach(true)
      await this.handlers.allow?.(false)
    })
  }

  private enqueue(step: () => Promise<void>): Promise<void> {
    // A step that throws must not block the ones queued after it.
    this.pending = this.pending.then(step).catch(() => undefined)
    return this.pending
  }

  /** Open the first 6DOF device, if none is in use. */
  private async scan(generation: number): Promise<void> {
    if (!this.hid || this.device) return
    let devices: HidDeviceLike[]
    try {
      devices = await this.hid.getDevices()
    } catch {
      return
    }
    for (const candidate of devices) {
      if (generation !== this.generation || this.device) return
      if (await this.attach(candidate, generation)) return
    }
  }

  /**
   * Take `candidate` if it is a 3Dconnexion 6DOF device. Identity is the
   * vendor/product pair; the shape is the descriptor (six axes in a
   * multi-axis collection). A listed product whose descriptor cannot be read
   * falls back to the layout its model is known to use. Anything else — a
   * receiver's mouse interface, a CadMouse — is left alone and never opened.
   */
  private async attach(candidate: HidDeviceLike, generation: number): Promise<boolean> {
    if (!is3dconnexionDevice(candidate.vendorId, candidate.productId)) return false
    const known = knownSpaceMouse(candidate.vendorId, candidate.productId)
    const hasCollections = candidate.collections.length > 0
    const layout =
      layoutFromCollections(candidate.collections) ??
      (known && !hasCollections ? fallbackLayout(known.rotation) : null)
    if (!layout) return false
    try {
      if (!candidate.opened) await candidate.open()
    } catch {
      return false
    }
    if (generation !== this.generation || this.device) {
      // The feature was turned off (or another device won) while this opened.
      void candidate.close().catch(() => undefined)
      return false
    }
    this.device = candidate
    this.layout = layout
    this.resetInput()
    candidate.addEventListener('inputreport', this.onReport)
    this.handlers.onStatus(this.deviceName)
    return true
  }

  private async detach(close: boolean): Promise<void> {
    const device = this.device
    this.device = null
    this.layout = null
    this.resetInput()
    if (!device) return
    device.removeEventListener('inputreport', this.onReport)
    if (close) {
      try {
        await device.close()
      } catch {
        // Already gone.
      }
    }
    this.handlers.onStatus(null)
  }

  private resetInput(): void {
    this.raw = emptyRaw()
    this.smoothed = zeroInput()
    this.target = zeroInput()
    this.lastNonZeroMs = null
    this.fitHeld = false
    this.fitPending = false
  }

  private onConnect = (event: HidConnectionEventLike): void => {
    if (!this.enabled || this.device) return
    void this.attach(event.device, this.generation)
  }

  private onDisconnect = (event: HidConnectionEventLike): void => {
    if (event.device !== this.device) return
    // The cap's "back at rest" report will never come: zero everything now.
    void this.detach(false).then(() => {
      if (this.enabled) return this.scan(this.generation)
    })
  }

  private onReport = (event: HidInputReportEventLike): void => {
    this.feed(event.reportId, event.data, nowMs())
  }

  /** One input report (the device's listener calls this; so do the tests). */
  feed(reportId: number, data: ReportData, atMs: number): void {
    if (!this.layout) return
    const wasNonZero = this.rawNonZero()
    const changed = applyReport(this.layout, reportId, data, this.raw)
    this.lastReportMs = atMs
    // The time the cap was last off rest — the report that brings it back to
    // zero counts, since it was still deflected until that moment.
    if (wasNonZero || this.rawNonZero()) this.lastNonZeroMs = atMs
    if (changed.buttons) {
      const fit = this.raw.buttons.has(BUTTON_FIT)
      if (fit && !this.fitHeld) this.fitPending = true
      this.fitHeld = fit
    }
  }

  private rawNonZero(): boolean {
    return this.raw.axes.some((value) => value !== 0)
  }

  /**
   * Once per rendered frame: turn the latest raw state into this frame's
   * filtered input. `dt` in seconds, `atMs` the frame's time.
   */
  sample(atMs: number, dt: number): SpaceMouseFrame {
    if (!this.layout) {
      this.smoothed = zeroInput()
      this.target = zeroInput()
      return { input: this.smoothed, fit: false }
    }
    // The cap reports about 60 times a second while it is off rest. Silence
    // while the last report was non-zero means the closing report was lost.
    if (this.rawNonZero() && atMs - this.lastReportMs > SPACEMOUSE_CONFIG.staleMs) {
      this.raw.axes.fill(0)
    }
    normalizeAxes(this.layout, this.raw.axes, this.normalized)
    this.target = shapeInput(this.normalized, this.tuning.curve)
    this.smoothed = smoothInput(this.smoothed, this.target, dt)
    const fit = this.fitPending
    this.fitPending = false
    // The capture decision reads `target` and `smoothed`; only what the camera
    // gets is scaled by the user's sensitivities.
    return { input: applyTuning(this.smoothed, this.tuning), fit }
  }

  /**
   * After `sample`: decide who has the camera. `allowed` is the caller's
   * part of the rule (window focused, mouse not in use on the viewport).
   */
  stepCapture(allowed: boolean, atMs: number): CaptureEvent {
    const { state, event } = stepCapture(
      this.capture,
      {
        atRest: !inputActive(this.target),
        active: inputActive(this.smoothed),
        allowed: allowed && this.enabled && this.layout !== null,
      },
      atMs
    )
    this.capture = state
    return event
  }

  /** The mouse, or an explicit mode switch, took the camera. */
  disarm(): void {
    this.capture = disarmCapture()
    this.smoothed = zeroInput()
  }

  /** True while wheel events should be dropped (driver emulation, plan D13). */
  wheelGuard(atMs: number): boolean {
    if (!this.enabled || !this.layout) return false
    return wheelGuardActive(this.rawNonZero(), this.lastNonZeroMs, atMs)
  }

  /**
   * QA and tests: stand in for a device that is not plugged in. The layout
   * is the combined one every current model uses.
   */
  attachVirtualDevice(name = 'Virtual SpaceMouse'): void {
    this.layout = fallbackLayout('combined')
    this.resetInput()
    this.device = {
      vendorId: 0x256f,
      productId: 0,
      productName: name,
      opened: true,
      collections: [],
      open: async () => undefined,
      close: async () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }
    this.handlers.onStatus(name)
  }

  dispose(): void {
    void this.disable()
  }
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now()
}

// ===== Navigation mode =======================================================

export interface SpaceMouseModeEnv {
  /** Traverse's current full fly speed (speed multiplier × scene base speed). */
  flySpeed(): number
  /**
   * The rotation centre for an Orbit-capture, picked once as the gesture
   * starts; null leaves it at the orbit target the user was already using.
   */
  pickPivot(): V3 | null
}

/**
 * The 'spacemouse' mode. Registered in the NavigationManager beside Orbit and
 * Traverse; active only between `capture` and `release`. It reads the shared
 * yaw/pitch pose (the manager derives it on the way in) and writes the camera
 * from it every frame, exactly as Traverse does, so the hand-back in either
 * direction is the manager's ordinary handoff.
 */
export class SpaceMouseMode implements NavigationMode {
  readonly name = 'spacemouse'
  private readonly env: SpaceMouseModeEnv
  private ctx: NavContext | null = null
  private input: NavInput = zeroInput()
  private readonly velocity: V3 = { x: 0, y: 0, z: 0 }
  private readonly wish: V3 = { x: 0, y: 0, z: 0 }

  constructor(env: SpaceMouseModeEnv) {
    this.env = env
  }

  /** This frame's filtered input (ViewerApp sets it before the manager updates). */
  setInput(input: NavInput): void {
    this.input = input
  }

  /** 'orbit' or 'fly' while active; null otherwise. */
  get behaviour(): 'orbit' | 'fly' | null {
    if (!this.ctx) return null
    return this.ctx.captureOrigin === 'orbit' ? 'orbit' : 'fly'
  }

  enable(ctx: NavContext): void {
    this.ctx = ctx
    this.velocity.x = this.velocity.y = this.velocity.z = 0
    if (ctx.captureOrigin === 'orbit') {
      // The pivot is chosen once, here, not per frame: it must not wander
      // while the user turns about it.
      const picked = this.env.pickPivot()
      const t = ctx.controls.target
      ctx.capturePivot = picked ? { x: picked.x, y: picked.y, z: picked.z } : { x: t.x, y: t.y, z: t.z }
    }
    this.applyPose()
  }

  disable(ctx: NavContext): void {
    void ctx
    this.ctx = null
    this.input = zeroInput()
    this.velocity.x = this.velocity.y = this.velocity.z = 0
  }

  update(dt: number): void {
    const ctx = this.ctx
    if (!ctx || dt <= 0) return
    const step = Math.min(dt, TRAVERSE_CONFIG.maxFrameDt)
    const pose = ctx.traversePose
    const position = ctx.camera.position

    if (ctx.captureOrigin === 'orbit' && ctx.capturePivot) {
      const capturePose = { position, yaw: pose.yaw, pitch: pose.pitch }
      orbitCaptureStep(capturePose, ctx.capturePivot, this.input, step, ctx.controls.minDistance)
      pose.yaw = capturePose.yaw
      pose.pitch = capturePose.pitch
    } else {
      // Fly: Traverse's own model (traverseMath.flyAdvance) and Traverse's
      // own speed at full travel; only the source of the wish differs. The
      // magnitude scales the terminal speed here and not inside flyAdvance,
      // which caps it at 1: a sensitivity above 1 has to be able to exceed it.
      const rate = SPACEMOUSE_CONFIG.lookRate
      pose.yaw += this.input.yaw * rate * step
      pose.pitch = clampPitch(pose.pitch + this.input.pitch * rate * step)
      const magnitude = flyWish(this.input, pose.yaw, pose.pitch, this.wish)
      flyAdvance(position, this.velocity, this.wish, magnitude > 0 ? 1 : 0, this.env.flySpeed() * magnitude, step)
    }
    this.applyPose()
  }

  /** Orient the camera from the pose — idempotent, like Traverse's. */
  private applyPose(): void {
    const ctx = this.ctx
    if (!ctx) return
    const p = ctx.camera.position
    const f = traverseForward(ctx.traversePose.yaw, ctx.traversePose.pitch)
    ctx.camera.lookAt(p.x + f.x, p.y + f.y, p.z + f.z)
  }
}
