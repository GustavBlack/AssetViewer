// NAV-2: full UE 5.8.2 traverse (fly) camera — the complete binding table.
//
//   RMB drag            look (0.2°/px, unsmoothed; drag up looks up)
//   W/S/A/D + arrows    fly view-relative — only while LMB/MMB/RMB is held
//                       and no Alt/Ctrl/Shift (UE's own rule; the app's
//                       W/A/R/F/G shortcuts stay live without a button)
//   E / Q               world up / down
//   wheel, button held  fly speed ×1.1 / ×0.9 (+ on-screen hint)
//   wheel, no button    dolly along the view direction
//   LMB drag            planar move (drag up = forward) + yaw (Δx)
//   MMB drag            pan (camera-relative; the camera follows the mouse)
//   LMB+RMB drag        pan (world-vertical; a chord — tracked via mousedown/up)
//   Alt+LMB             orbit the focus (camera follows the mouse)
//   Alt+RMB             dolly to the focus (drag right/down = in)
//   Alt+MMB             pan with the focus (camera-relative)
//   F                   frame (the app's global shortcut — not owned here)
//
// Drag deltas are browser pixels (dy positive = down). UE's mouse-Y axis is
// up-positive, so UE's "pitch += Δy" reads "pitch −= dy" here (0.4.1 fix).
// The camera's orientation is written from the yaw/pitch pose every frame
// (applyPose) — Traverse owns the rotation while it is active.
//
// A transient pointer lock (`requestPointerLock({ unadjustedMovement })`
// where supported, setPointerCapture fallback) is held while a look/drag
// button is down so the cursor never stalls at the screen edge; it is
// released on button-up, Escape and blur. The motion model is UE's damped
// velocity (traverseMath.stepVelocity) with a scene-relative base speed.
//
// NAV-1 guarantees preserved: Orbit stays the sole caller of
// controls.update(); an idle frame (no keys, no buttons, no gamepad) leaves
// the camera pose unchanged once the velocity has decayed to rest.

import * as THREE from 'three'
import {
  traverseForward,
  type CameraShim,
  type NavigationMode,
  type OrbitControlsShim,
} from './NavigationController'
import {
  TRAVERSE_CONFIG,
  applyLookSensitivity,
  applySpeed,
  baseFlySpeed,
  clampPitch,
  dollyStep,
  flyAdvance,
  focusDollyStep,
  focusOnRay,
  lookDelta,
  moveVector,
  orbitAround,
  orbitDelta,
  pan,
  planarMove,
} from './traverseMath'
import type { GamepadFrame } from './gamepadController'

/** Hooks the app layer wires in (ViewerApp routes F/gamepad-A to its fit). */
export interface TraverseHooks {
  /** Frame the model (gamepad A button; the F key is the app's own shortcut). */
  onFrame?: () => void
  /**
   * 0.5.0: true while something else owns a left-button press on the canvas
   * (the object transform gizmo under the cursor). A drag that would start
   * with LMB is then left alone — no move/turn, no pointer lock.
   */
  blockPointer?: () => boolean
}

/** Movement keys (layout-independent via KeyboardEvent.code; arrows too). */
const MOVE_KEYS: Record<string, true> = {
  KeyW: true,
  KeyA: true,
  KeyS: true,
  KeyD: true,
  KeyE: true,
  KeyQ: true,
  ArrowUp: true,
  ArrowDown: true,
  ArrowLeft: true,
  ArrowRight: true,
}

/** Modifiers that block flight (UE: WASD stops while any of these is held). */
const MODIFIER_CODES: Record<string, true> = {
  ShiftLeft: true,
  ShiftRight: true,
  ControlLeft: true,
  ControlRight: true,
  AltLeft: true,
  AltRight: true,
  MetaLeft: true,
  MetaRight: true,
}
const MODIFIER_CODE_LIST = Object.keys(MODIFIER_CODES)

/** Scene-relative base speed (0.6.0: shared with the SpaceMouse, in traverseMath). */
const baseSpeedFor = baseFlySpeed

type DragKind =
  | 'none'
  | 'look'
  | 'lmb'
  | 'panCam'
  | 'panWorld'
  | 'orbit'
  | 'focusDolly'
  | 'focusPan'

/** `PointerEvent.button` (0 L, 1 M, 2 R) → `PointerEvent.buttons` bit. */
const BUTTON_BIT = [1, 4, 2]

/** The held button (as `PointerEvent.button`) from a mask: L, then R, then M. */
function firstHeldButton(mask: number): number {
  if ((mask & 1) !== 0) return 0
  if ((mask & 2) !== 0) return 2
  if ((mask & 4) !== 0) return 1
  return -1
}

function isFocusKind(kind: DragKind): boolean {
  return kind === 'orbit' || kind === 'focusDolly' || kind === 'focusPan'
}

function formatMult(m: number): string {
  if (m >= 100) return String(Math.round(m))
  if (m >= 10) return m.toFixed(1)
  return Number(m.toFixed(2)).toString()
}

export class TraverseController implements NavigationMode {
  readonly name = 'traverse'
  /** True while this mode is the active navigation mode. */
  active = false
  /** Scene bounds radius for speed scaling (set by the viewer on load). */
  sceneBoundsRadius: number | undefined
  /** Scene bounds center — the Alt-chord focus ray's closest-approach target. */
  sceneBoundsCenter: { x: number; y: number; z: number } | undefined
  /** Current fly-speed multiplier (×1.1 / ×0.9 per wheel notch / D-pad press). */
  speedMult = 1

  private readonly canvas: HTMLCanvasElement
  private readonly camera: CameraShim
  private readonly controls: OrbitControlsShim
  private readonly pose: { yaw: number; pitch: number }
  private readonly hooks: TraverseHooks

  private readonly heldKeys = new Set<string>()
  /**
   * Held mouse buttons (`PointerEvent.buttons` bits: 1 L, 2 R, 4 M), fed by
   * button press/release events only — never by the `buttons` field of a
   * move: Chromium's raw-input (`unadjustedMovement`) pointer-lock moves
   * report `buttons = 0` while a button is held (observed in the 0.4.1 app).
   */
  private heldButtons = 0
  /** The button that started the current drag, and whether Alt was down. */
  private firstButton = -1
  private dragAlt = false
  private kind: DragKind = 'none'
  private readonly velocity = new THREE.Vector3()
  private readonly focus = new THREE.Vector3()
  private hasFocus = false
  private lookSensMult = 1
  private pointerLocked = false
  private reanchor = false
  private lastClient = { x: 0, y: 0 }
  private gamepadFrame: GamepadFrame | null = null
  private speedHintEl: HTMLElement | null = null
  private hintTimer: number | undefined

  // Scratch vectors (no per-frame allocation).
  private readonly _fwd = new THREE.Vector3()
  private readonly _wish = new THREE.Vector3()

  constructor(
    canvas: HTMLCanvasElement,
    camera: CameraShim,
    controls: OrbitControlsShim,
    pose: { yaw: number; pitch: number },
    hooks: TraverseHooks = {}
  ) {
    this.canvas = canvas
    this.camera = camera
    this.controls = controls
    this.pose = pose
    this.hooks = hooks
  }

  /** Per-frame gamepad input (NAV-3) — null when no standard pad is active. */
  setGamepadFrame(frame: GamepadFrame | null): void {
    this.gamepadFrame = frame
  }

  enable(): void {
    this.active = true
    this.speedHintEl = document.getElementById('traverse-speed-hint')
    this.canvas.addEventListener('pointerdown', this.onPointerDown)
    this.canvas.addEventListener('pointermove', this.onPointerMove)
    this.canvas.addEventListener('pointerup', this.onPointerUp)
    this.canvas.addEventListener('pointercancel', this.onPointerCancel)
    // Every button press/release (chords included) fires mousedown/mouseup;
    // pointerdown/up fire only for the first press / last release.
    this.canvas.addEventListener('mousedown', this.onMouseDown)
    window.addEventListener('mouseup', this.onMouseUp, true)
    this.canvas.addEventListener('contextmenu', this.onContextMenu)
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false })
    window.addEventListener('keydown', this.onKeyDown, true)
    window.addEventListener('keyup', this.onKeyUp, true)
    window.addEventListener('blur', this.onBlur)
    document.addEventListener('visibilitychange', this.onVisibilityChange)
    document.addEventListener('pointerlockchange', this.onPointerLockChange)
    this.applyPose()
  }

  disable(): void {
    this.active = false
    this.removeListeners()
    this.clearInput()
  }

  /** Remove every listener (idempotent). Call from the viewer's `dispose`. */
  dispose(): void {
    this.active = false
    this.removeListeners()
  }

  /** Drop all held input (blur, tab-switch, cancel, mode exit). */
  private clearInput(): void {
    this.heldKeys.clear()
    this.heldButtons = 0
    this.firstButton = -1
    this.kind = 'none'
    this.hasFocus = false
    this.gamepadFrame = null
    this.velocity.set(0, 0, 0)
    this.releaseLock()
    if (this.hintTimer !== undefined) {
      window.clearTimeout(this.hintTimer)
      this.hintTimer = undefined
    }
  }

  private heldModifiers(): boolean {
    for (const code of MODIFIER_CODE_LIST) {
      if (this.heldKeys.has(code)) return true
    }
    return false
  }

  update(dt: number): void {
    if (!this.active || dt <= 0) return
    const step = Math.min(dt, TRAVERSE_CONFIG.maxFrameDt)
    const g = this.gamepadFrame

    // Gamepad look (continuous, rate × look-sensitivity multiplier).
    if (g && (g.look.x !== 0 || g.look.y !== 0)) {
      const rate = TRAVERSE_CONFIG.gamepadLookRate * this.lookSensMult
      this.pose.yaw -= g.look.x * rate * step
      this.pose.pitch = clampPitch(this.pose.pitch + g.look.y * rate * step)
    }
    // Discrete gamepad steps (D-pad ↑/↓ speed, ←/→ look sensitivity, A frame).
    if (g?.speedStep) this.speedMult = applySpeed(this.speedMult, -g.speedStep)
    if (g?.lookStep) this.lookSensMult = applyLookSensitivity(this.lookSensMult, -g.lookStep)
    if (g?.frame) this.hooks.onFrame?.()

    // Build the wish: keys (gated on a held button, UE rule) + gamepad sticks
    // (magnitude scales the terminal speed, as in UE).
    const keysActive = this.heldButtons !== 0 && !this.heldModifiers()
    const cp = Math.cos(this.pose.pitch)
    const fwd = this._fwd.set(
      -Math.sin(this.pose.yaw) * cp,
      Math.sin(this.pose.pitch),
      -Math.cos(this.pose.yaw) * cp
    )
    // Horizontal right (unit for any pitch), consistent with moveVector.
    const rx = Math.cos(this.pose.yaw)
    const rz = -Math.sin(this.pose.yaw)
    const wish = this._wish.set(0, 0, 0)
    let wishMag = 0
    if (keysActive) {
      const mv = moveVector(this.heldKeys, this.pose.yaw, this.pose.pitch)
      wish.x += mv.x
      wish.y += mv.y
      wish.z += mv.z
      wishMag = 1
    }
    if (g) {
      const mag = Math.hypot(g.move.x, g.move.y)
      if (mag > 0) {
        wish.x += rx * g.move.x * mag + fwd.x * g.move.y * mag
        wish.z += rz * g.move.x * mag + fwd.z * g.move.y * mag
        wishMag = Math.max(wishMag, mag)
      }
      if (g.vertical !== 0) {
        wish.y += g.vertical
        wishMag = Math.max(wishMag, Math.abs(g.vertical))
      }
    }

    // 0.6.0: the velocity model lives in traverseMath.flyAdvance, which the
    // SpaceMouse's fly behaviour calls too.
    flyAdvance(
      this.camera.position,
      this.velocity,
      wish,
      wishMag,
      this.speedMult * baseSpeedFor(this.sceneBoundsRadius),
      step
    )
    this.applyPose()
  }

  /**
   * 0.4.1: orient the camera from the yaw/pitch pose. Traverse owns the
   * camera's rotation (OrbitControls is not updated while it is active), so
   * every look, turn, orbit, fit and handoff only becomes visible here.
   * Idempotent — an idle frame re-applies the same orientation.
   */
  private applyPose(): void {
    const c = this.camera.position
    const f = traverseForward(this.pose.yaw, this.pose.pitch)
    this.camera.lookAt(c.x + f.x, c.y + f.y, c.z + f.z)
  }

  // ===== Pointer (drag state machine) ========================================

  private deriveKind(): DragKind {
    const mask = this.heldButtons
    if (mask === 0) return 'none'
    if ((mask & 1) !== 0 && (mask & 2) !== 0) return 'panWorld'
    // The first-pressed button wins; if it was released out of a chord, fall
    // back to whichever button is still down.
    const first = this.firstButton
    const btn = first >= 0 && (mask & BUTTON_BIT[first]) !== 0 ? first : firstHeldButton(mask)
    switch (btn) {
      case 2:
        return this.dragAlt ? 'focusDolly' : 'look'
      case 1:
        return this.dragAlt ? 'focusPan' : 'panCam'
      case 0:
        return this.dragAlt ? 'orbit' : 'lmb'
      default:
        return 'none'
    }
  }

  /**
   * A button went down (pointerdown or mousedown — both arrive for the first
   * press, so this is idempotent). The first button of a drag records the
   * drag's anchor, its Alt state and takes the pointer lock.
   */
  private pressButton(button: number, alt: boolean, x: number, y: number): void {
    if (button < 0 || button > 2) return
    const bit = BUTTON_BIT[button]
    if ((this.heldButtons & bit) !== 0) return
    const starting = this.heldButtons === 0
    // 0.5.0: the transform gizmo owns an LMB press that lands on it.
    if (starting && button === 0 && this.hooks.blockPointer?.() === true) return
    if (starting) {
      this.firstButton = button
      this.dragAlt = alt
      this.lastClient = { x, y }
      this.reanchor = false
    }
    this.heldButtons |= bit
    this.syncKind()
    if (starting && this.kind !== 'none') this.tryLockPointer()
  }

  /** A button came up (mouseup / pointerup — idempotent). */
  private releaseButton(button: number): void {
    if (button < 0 || button > 2) return
    const bit = BUTTON_BIT[button]
    if ((this.heldButtons & bit) === 0) return
    this.heldButtons &= ~bit
    this.syncKind()
  }

  /**
   * Re-derive the drag kind after the held buttons changed. Entering an
   * Alt-chord kind from another kind (re)picks the focus point; nothing held
   * releases the pointer lock.
   */
  private syncKind(): void {
    const prevKind = this.kind
    this.kind = this.deriveKind()
    if (this.kind === prevKind) return
    if (isFocusKind(this.kind) && !isFocusKind(prevKind)) this.setFocusFromPose()
    if (this.kind === 'none') this.releaseLock()
  }

  private onPointerDown = (e: PointerEvent): void => {
    if (!this.active || !e.isPrimary) return
    this.pressButton(e.button, e.altKey, e.clientX, e.clientY)
    if (this.kind !== 'none') {
      try {
        this.canvas.setPointerCapture(e.pointerId)
      } catch {
        // Capture can fail on a dead pointer — pointer lock already covers it.
      }
    }
  }

  /** Chorded presses (LMB+RMB) arrive only here — never as pointerdown. */
  private onMouseDown = (e: MouseEvent): void => {
    if (!this.active) return
    this.pressButton(e.button, e.altKey, e.clientX, e.clientY)
  }

  /** On window: a release outside the canvas must still end the drag. */
  private onMouseUp = (e: MouseEvent): void => {
    if (!this.active) return
    this.releaseButton(e.button)
  }

  private onPointerMove = (e: PointerEvent): void => {
    // Button state is NOT read from `e.buttons` here — see `heldButtons`.
    if (!this.active || this.heldButtons === 0 || this.kind === 'none') return
    const coalesced =
      typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : []
    let dx = 0
    let dy = 0
    if (this.pointerLocked) {
      // Cursor is frozen while locked — use raw movement deltas. The
      // coalesced list holds every constituent move (as separate objects —
      // never `=== e`), and Chromium already sums them into `e`, so count
      // the list alone, or `e` when the list is empty. Never both.
      if (coalesced.length > 0) {
        for (const ev of coalesced) {
          dx += ev.movementX
          dy += ev.movementY
        }
      } else {
        dx = e.movementX
        dy = e.movementY
      }
    } else {
      const last = coalesced.length > 0 ? coalesced[coalesced.length - 1] : e
      if (this.reanchor) {
        // Just released from pointer lock (e.g. Escape) — the first client
        // delta would be a jump; re-anchor without moving.
        this.reanchor = false
      } else {
        dx = last.clientX - this.lastClient.x
        dy = last.clientY - this.lastClient.y
        this.lastClient = { x: last.clientX, y: last.clientY }
      }
    }
    if (dx === 0 && dy === 0) return
    this.applyDrag(dx, dy)
  }

  private applyDrag(dx: number, dy: number): void {
    const sens = TRAVERSE_CONFIG.lookSensitivity * this.lookSensMult
    const base = baseSpeedFor(this.sceneBoundsRadius)
    const c = this.camera.position
    switch (this.kind) {
      case 'look': {
        const d = lookDelta(dx, dy, sens)
        this.pose.yaw += d.yaw
        this.pose.pitch = clampPitch(this.pose.pitch + d.pitch)
        break
      }
      case 'lmb': {
        // Planar move (Δy) + yaw (Δx) — the move ignores pitch.
        this.pose.yaw += lookDelta(dx, 0, sens).yaw
        const mv = planarMove(dy, this.pose.yaw, base)
        c.x += mv.x
        c.y += mv.y
        c.z += mv.z
        break
      }
      case 'panCam': {
        const p = pan(dx, dy, this.pose.yaw, this.pose.pitch, base, false)
        c.x += p.x
        c.y += p.y
        c.z += p.z
        break
      }
      case 'panWorld': {
        const p = pan(dx, dy, this.pose.yaw, this.pose.pitch, base, true)
        c.x += p.x
        c.y += p.y
        c.z += p.z
        break
      }
      case 'orbit': {
        if (!this.hasFocus) break
        const d = orbitDelta(dx, dy, sens)
        const r = orbitAround(
          this.focus,
          c,
          this.pose.yaw,
          this.pose.pitch,
          d.yaw,
          d.pitch
        )
        c.x = r.camera.x
        c.y = r.camera.y
        c.z = r.camera.z
        this.pose.yaw = r.yaw
        this.pose.pitch = r.pitch
        break
      }
      case 'focusDolly': {
        if (!this.hasFocus) break
        const dist = focusDollyStep(
          Math.hypot(c.x - this.focus.x, c.y - this.focus.y, c.z - this.focus.z),
          dx,
          dy
        )
        this.positionAtFocusDistance(dist)
        break
      }
      case 'focusPan': {
        if (!this.hasFocus) break
        // Camera-relative, as UE 5.8 (Alt always pans relative to the camera).
        const p = pan(dx, dy, this.pose.yaw, this.pose.pitch, base, false)
        c.x += p.x
        c.y += p.y
        c.z += p.z
        this.focus.x += p.x
        this.focus.y += p.y
        this.focus.z += p.z
        break
      }
      case 'none':
        break
    }
  }

  /** Nearest point on the view ray (clamped to the control limits). */
  private setFocusFromPose(): void {
    const fwd = traverseForward(this.pose.yaw, this.pose.pitch)
    const c = this.camera.position
    const f = focusOnRay(
      c,
      fwd,
      this.controls.minDistance,
      this.controls.maxDistance,
      this.sceneBoundsCenter
    )
    this.focus.set(f.x, f.y, f.z)
    this.hasFocus = true
  }

  private positionAtFocusDistance(dist: number): void {
    const c = this.camera.position
    const dx = c.x - this.focus.x
    const dy = c.y - this.focus.y
    const dz = c.z - this.focus.z
    const len = Math.hypot(dx, dy, dz)
    if (len === 0) return
    const s = dist / len
    c.x = this.focus.x + dx * s
    c.y = this.focus.y + dy * s
    c.z = this.focus.z + dz * s
  }

  private onPointerUp = (e: PointerEvent): void => {
    if (!this.active || !e.isPrimary) return
    if (this.canvas.hasPointerCapture(e.pointerId)) {
      this.canvas.releasePointerCapture(e.pointerId)
    }
    // pointerup fires for the last release; mouseup (window) also covers it.
    this.releaseButton(e.button)
  }

  private onPointerCancel = (e: PointerEvent): void => {
    if (!this.active || !e.isPrimary) return
    if (this.canvas.hasPointerCapture(e.pointerId)) {
      this.canvas.releasePointerCapture(e.pointerId)
    }
    this.heldButtons = 0
    this.syncKind()
  }

  private onContextMenu = (e: Event): void => {
    // Suppress the native context menu while Traverse owns the RMB.
    if (this.active) e.preventDefault()
  }

  /**
   * Wheel: a button held → fly-speed ×1.1 / ×0.9 (+ hint); no button → dolly
   * along the view direction (wheel up = forward). preventDefault is required
   * (non-passive) so the page/viewport never scrolls.
   */
  private onWheel = (e: WheelEvent): void => {
    if (!this.active) return
    e.preventDefault()
    if (e.deltaY === 0) return
    if (this.heldButtons !== 0) {
      const before = this.speedMult
      this.speedMult = applySpeed(this.speedMult, e.deltaY)
      if (this.speedMult !== before) this.showSpeedHint()
    } else {
      const fwd = traverseForward(this.pose.yaw, this.pose.pitch)
      const s = (e.deltaY > 0 ? -1 : 1) * dollyStep(baseSpeedFor(this.sceneBoundsRadius), this.speedMult)
      const c = this.camera.position
      c.x += fwd.x * s
      c.y += fwd.y * s
      c.z += fwd.z * s
    }
  }

  /** Transient pointer lock (D14): the cursor never stalls at the screen edge. */
  private tryLockPointer(): void {
    if (this.pointerLocked) return
    const el = this.canvas as HTMLCanvasElement & {
      requestPointerLock?: (opts?: { unadjustedMovement?: boolean }) => Promise<void> | void
    }
    try {
      const p = el.requestPointerLock?.({ unadjustedMovement: true })
      if (p instanceof Promise) {
        p.catch(() => {
          // Rejected — the pointer capture installed in onPointerDown covers us.
        })
      }
    } catch {
      // `unadjustedMovement` unsupported as an argument — retry plain; the
      // setPointerCapture fallback still delivers moves at the screen edge.
      try {
        el.requestPointerLock?.()
      } catch {
        // Pointer lock unavailable (some embedded contexts) — capture fallback.
      }
    }
  }

  private releaseLock(): void {
    if (document.pointerLockElement === this.canvas) {
      try {
        document.exitPointerLock()
      } catch {
        // exitPointerLock can throw when no lock is active.
      }
    }
    this.pointerLocked = false
  }

  private onPointerLockChange = (): void => {
    if (document.pointerLockElement === this.canvas) {
      this.pointerLocked = true
    } else if (this.pointerLocked) {
      this.pointerLocked = false
      // Escape / browser release mid-drag: fall back to client deltas,
      // re-anchored on the next move so there is no position jump.
      this.reanchor = true
    }
  }

  /** Brief on-screen speed hint (UE's on-screen speed display; no modal). */
  private showSpeedHint(): void {
    const el = this.speedHintEl
    if (!el) return
    el.textContent = `×${formatMult(this.speedMult)}`
    el.classList.add('visible')
    if (this.hintTimer !== undefined) window.clearTimeout(this.hintTimer)
    this.hintTimer = window.setTimeout(() => {
      el.classList.remove('visible')
      this.hintTimer = undefined
    }, 1200)
  }

  // ===== Keyboard (movement; consumed only while a button is held) ==========

  private isFocusTarget(): boolean {
    const el = document.activeElement
    if (!el) return false
    const tag = el.tagName
    return (
      tag === 'INPUT' ||
      tag === 'SELECT' ||
      tag === 'TEXTAREA' ||
      (el as HTMLElement).isContentEditable === true
    )
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (!this.active) return
    // Keys are ignored while focus is in an input/select/textarea (sidebar).
    if (this.isFocusTarget()) return
    const code = e.code
    const isRelevant =
      MOVE_KEYS[code] !== undefined || MODIFIER_CODES[code] !== undefined
    if (!isRelevant) return
    this.heldKeys.add(code)
    // Consume (so app shortcuts don't fire) only while a button is held.
    if (this.heldButtons !== 0) {
      e.preventDefault()
      e.stopImmediatePropagation()
    }
  }

  private onKeyUp = (e: KeyboardEvent): void => {
    if (!this.active) return
    this.heldKeys.delete(e.code)
  }

  private onBlur = (): void => {
    this.clearInput()
  }

  private onVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden') this.clearInput()
  }

  private removeListeners(): void {
    this.canvas.removeEventListener('pointerdown', this.onPointerDown)
    this.canvas.removeEventListener('pointermove', this.onPointerMove)
    this.canvas.removeEventListener('pointerup', this.onPointerUp)
    this.canvas.removeEventListener('pointercancel', this.onPointerCancel)
    this.canvas.removeEventListener('mousedown', this.onMouseDown)
    window.removeEventListener('mouseup', this.onMouseUp, true)
    this.canvas.removeEventListener('contextmenu', this.onContextMenu)
    this.canvas.removeEventListener('wheel', this.onWheel)
    window.removeEventListener('keydown', this.onKeyDown, true)
    window.removeEventListener('keyup', this.onKeyUp, true)
    window.removeEventListener('blur', this.onBlur)
    document.removeEventListener('visibilitychange', this.onVisibilityChange)
    document.removeEventListener('pointerlockchange', this.onPointerLockChange)
  }
}
