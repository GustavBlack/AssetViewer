// NAV-3: opt-in gamepad navigation.
//
// The opt-in gate is structural: with the setting off, no `gamepadconnected`
// listener is registered and `navigator.getGamepads()` is never called — the
// phantom-HID population (dongles, tablets, headsets that enumerate as
// gamepads) can never touch the viewport. Enabling registers the listeners
// AND polls once, because a pad Chromium already activated may never fire
// `gamepadconnected`.
//
// The mapping functions below are pure and unit-tested
// (tests/gamepadMapping.test.ts); the class is thin event glue, polled from
// the render loop only while enabled.
//
// Mapping (W3C Standard Gamepad indices; UE-derived, plan NAV-3 table):
//   left stick  axes[0]/[1]  fly strafe / forward-back (magnitude scales speed)
//   right stick axes[2]/[3]  look (Invert-Y setting)
//   RT / LT     buttons[7]/[6]  world up / down (analog)
//   D-pad ↑ ↓   buttons[12]/[13]  fly speed ×1.1 / ×0.9 (edge + hold-repeat)
//   D-pad ← →   buttons[14]/[15]  look sensitivity ×1.1 / ×0.9
//   A           buttons[0]  frame model (app addition — UE has none)
//   LB / RB     buttons[4]/[5]  FOV — unbound until the app exposes FOV

import { is3dconnexionGamepadId } from '../../../shared/spaceMouseDevices'

/** W3C Standard Gamepad, structural so tests can inject fakes. */
export interface GamepadLike {
  id: string
  /** W3C: `"standard"` or `""` (empty string) — never null. */
  mapping: string
  connected: boolean
  axes: number[]
  buttons: ReadonlyArray<{ pressed: boolean; value: number }>
}

/** Per-frame gamepad input consumed by the traverse controller. */
export interface GamepadFrame {
  id: string
  /** View-relative strafe (x) / forward (y); magnitude ≤ 1 after the deadzone. */
  move: { x: number; y: number }
  /** Look delta direction (x = yaw, y = pitch); magnitude ≤ 1. */
  look: { x: number; y: number }
  /** World up (+) / down (−) from the RT/LT triggers, ±1. */
  vertical: number
  /** D-pad ↑/↓: +1 speed up, −1 speed down, 0 (edge + hold-repeat). */
  speedStep: number
  /** D-pad ←/→: +1 look faster, −1 look slower, 0 (edge + hold-repeat). */
  lookStep: number
  /** A button press (edge). */
  frame: boolean
}

/** Radial deadzone (UE's 0.2; beats UE's per-axis) with full-travel rescale. */
export const GAMEPAD_DEADZONE = 0.2
/** An axis beyond this (raw, pre-deadzone) starts the 100 ms activation clock. */
export const GAMEPAD_ACTIVATION_AXIS = 0.5
/** ...and this long held (or any button press) activates the pad. */
export const GAMEPAD_ACTIVATION_MS = 100
/** D-pad hold-repeat period. */
export const GAMEPAD_REPEAT_MS = 250

/**
 * Radial deadzone with rescale: inside `dz` → zero; at full travel (r = 1)
 * → 1; over-center pads (r > 1) clamp to 1.
 */
export function radialDeadzone(
  x: number,
  y: number,
  dz: number = GAMEPAD_DEADZONE
): { x: number; y: number } {
  const r = Math.hypot(x, y)
  if (r <= dz) return { x: 0, y: 0 }
  const s = Math.min((r - dz) / (1 - dz), 1)
  return { x: (x / r) * s, y: (y / r) * s }
}

/** Left stick → view-relative strafe (x) / forward (y). Web: stick up = −1. */
export function mapMove(axes: ArrayLike<number>): { x: number; y: number } {
  const d = radialDeadzone(axes[0] ?? 0, axes[1] ?? 0)
  // `d.y === 0 ? 0 : -d.y` keeps the result free of −0 (deep-equal sensitive).
  return { x: d.x, y: d.y === 0 ? 0 : -d.y }
}

/**
 * Right stick → look delta. Uninverted: stick up looks up (pitch +);
 * `invertY` (Settings) flips the pitch.
 */
export function mapLook(axes: ArrayLike<number>, invertY: boolean): { x: number; y: number } {
  const d = radialDeadzone(axes[2] ?? 0, axes[3] ?? 0)
  return { x: d.x, y: invertY ? d.y : -d.y }
}

/** RT (7) up − LT (6) down, analog, in [−1, 1]. */
export function mapVertical(buttons: ReadonlyArray<{ value: number }>): number {
  return (buttons[7]?.value ?? 0) - (buttons[6]?.value ?? 0)
}

export interface DpadState {
  speedUp: boolean
  speedDown: boolean
  lookLeft: boolean
  lookRight: boolean
  frame: boolean
}

/** D-pad (12 up / 13 down / 14 left / 15 right) + A (0). LB/RB stay unbound. */
export function mapDpad(buttons: ReadonlyArray<{ pressed: boolean }>): DpadState {
  const p = (i: number): boolean => buttons[i]?.pressed ?? false
  return {
    speedUp: p(12),
    speedDown: p(13),
    lookLeft: p(14),
    lookRight: p(15),
    frame: p(0),
  }
}

/**
 * Only `mapping === 'standard'` pads are accepted — non-standard pads are
 * exactly the phantom population (a `Gamepad.mapping` is `"standard"` or
 * `""`, never null).
 */
export function isStandardMapping(gp: Pick<GamepadLike, 'mapping'>): boolean {
  return gp.mapping === 'standard'
}

/** Drop null slots and stale (disconnected) entries from `getGamepads()`. */
export function filterConnected(pads: ReadonlyArray<GamepadLike | null | undefined>): GamepadLike[] {
  return pads.filter((p): p is GamepadLike => p !== null && p !== undefined && p.connected === true)
}

/**
 * 0.6.0: a SpaceMouse is not a gamepad. Chromium lists 3Dconnexion devices in
 * the Gamepad API (its raw-input fetcher registers the multi-axis usage) with
 * `mapping === ""`. They are removed here, before the standard-mapping filter
 * and before the "non-standard mapping" notice, so the gamepad path neither
 * drives from one nor reports one. The SpaceMouse has its own path
 * (spaceMouseController.ts), which in turn only accepts 3Dconnexion devices.
 */
export function excludeSpaceMice<T extends Pick<GamepadLike, 'id'>>(pads: readonly T[]): T[] {
  return pads.filter((pad) => !is3dconnexionGamepadId(pad.id))
}

/** Activation clock: an axis beyond the threshold has been held since `since`. */
export interface ActivationState {
  since: number | null
}

/**
 * Activation rule (plan NAV-3): any button press, or an axis beyond
 * GAMEPAD_ACTIVATION_AXIS held ≥ GAMEPAD_ACTIVATION_MS. "First non-zero
 * input" is deliberately excluded — noisy axes would qualify.
 */
export function stepActivation(
  prev: ActivationState,
  input: { anyButton: boolean; maxAxis: number },
  nowMs: number
): { activated: boolean; next: ActivationState } {
  if (input.anyButton) return { activated: true, next: { since: null } }
  if (input.maxAxis > GAMEPAD_ACTIVATION_AXIS) {
    const since = prev.since ?? nowMs
    const activated = nowMs - since >= GAMEPAD_ACTIVATION_MS
    return { activated, next: { since: activated ? null : since } }
  }
  return { activated: false, next: { since: null } }
}

export interface GamepadNavHandlers {
  /** One-shot auto-switch — the caller sets the mode to traverse + toasts. */
  onActivate(id: string): void
  /** A button → frame the model (ViewerApp routes this to fitCameraToModel). */
  onFrame(): void
  /** Live status line — the connected device id, or null when none. */
  onStatus(id: string | null): void
  /** Non-standard pad seen — a one-time notice per device id. */
  onNonStandard(id: string): void
}

export class GamepadNavController {
  /** True while listeners are registered and polling is live. */
  enabled = false
  /**
   * True once a standard pad activated since enable — the settings toggle-off
   * uses it to hand the camera back to orbit (the pad was driving).
   */
  hadActivePad = false
  invertY = false

  private readonly handlers: GamepadNavHandlers
  private pad: GamepadLike | null = null
  private prevDpad: DpadState = {
    speedUp: false,
    speedDown: false,
    lookLeft: false,
    lookRight: false,
    frame: false,
  }
  private prevFrame = false
  private lastRepeat: Record<'speedUp' | 'speedDown' | 'lookLeft' | 'lookRight', number> = {
    speedUp: 0,
    speedDown: 0,
    lookLeft: 0,
    lookRight: 0,
  }
  private activation: ActivationState = { since: null }
  private activated = false
  private nonStandardNotified = new Set<string>()

  constructor(handlers: GamepadNavHandlers) {
    this.handlers = handlers
  }

  setInvertY(invert: boolean): void {
    this.invertY = invert
  }

  /**
   * Register listeners AND poll once — a pad Chromium already activated may
   * never fire `gamepadconnected`.
   */
  enable(): void {
    if (this.enabled) return
    this.enabled = true
    window.addEventListener('gamepadconnected', this.onConnected)
    window.addEventListener('gamepaddisconnected', this.onDisconnected)
    this.poll(performance.now())
  }

  /** Detach listeners; the caller decides the mode hand-back (`hadActivePad`). */
  disable(): void {
    if (!this.enabled) return
    this.enabled = false
    window.removeEventListener('gamepadconnected', this.onConnected)
    window.removeEventListener('gamepaddisconnected', this.onDisconnected)
    this.pad = null
    this.activated = false
    this.activation = { since: null }
  }

  dispose(): void {
    this.disable()
  }

  /**
   * rAF poll. Returns the frame input for the traverse controller, or null
   * when no standard pad is connected (no input — mode is left alone).
   * Disconnect keeps the current mode (keyboard still works; no thrash).
   */
  poll(nowMs: number): GamepadFrame | null {
    if (!this.enabled) return null
    const pads =
      typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function'
        ? navigator.getGamepads()
        : []
    const connected = excludeSpaceMice(filterConnected(pads as ReadonlyArray<GamepadLike | null>))
    const standard = connected.filter(isStandardMapping)
    if (connected.length > 0 && standard.length === 0) {
      const id = connected[0].id
      if (!this.nonStandardNotified.has(id)) {
        this.nonStandardNotified.add(id)
        this.handlers.onNonStandard(id)
      }
    }
    const gp = standard[0] ?? null
    if (!gp) {
      if (this.pad) {
        this.pad = null
        this.activated = false
        this.activation = { since: null }
        this.handlers.onStatus(null)
      }
      return null
    }
    if (this.pad?.id !== gp.id) {
      // New pad (or reconnect): re-arm activation; seed edge state so a
      // button already held at connect does not fire a phantom step.
      this.pad = gp
      this.activated = false
      this.activation = { since: null }
      this.prevDpad = mapDpad(gp.buttons)
      this.prevFrame = gp.buttons[0]?.pressed ?? false
      this.handlers.onStatus(gp.id)
    }
    const dpad = mapDpad(gp.buttons)
    const stepFor = (key: 'speedUp' | 'speedDown' | 'lookLeft' | 'lookRight', dir: 1 | -1): number => {
      const held = dpad[key]
      if (!held) {
        this.lastRepeat[key] = 0
        return 0
      }
      if (!this.prevDpad[key] || nowMs - this.lastRepeat[key] >= GAMEPAD_REPEAT_MS) {
        this.lastRepeat[key] = nowMs
        return dir
      }
      return 0
    }
    const speedStep = stepFor('speedUp', 1) + stepFor('speedDown', -1)
    const lookStep = stepFor('lookLeft', 1) + stepFor('lookRight', -1)
    const frame = dpad.frame && !this.prevFrame
    this.prevDpad = dpad
    this.prevFrame = dpad.frame

    if (!this.activated) {
      const anyButton = gp.buttons.some((b) => b.pressed)
      const maxAxis = gp.axes.reduce((m, a) => Math.max(m, Math.abs(a)), 0)
      const act = stepActivation(this.activation, { anyButton, maxAxis }, nowMs)
      this.activation = act.next
      if (act.activated) {
        this.activated = true
        this.hadActivePad = true
        this.handlers.onActivate(gp.id)
      }
    }

    return {
      id: gp.id,
      move: mapMove(gp.axes),
      look: mapLook(gp.axes, this.invertY),
      vertical: mapVertical(gp.buttons),
      speedStep,
      lookStep,
      frame,
    }
  }

  private onConnected = (e: GamepadEvent): void => {
    if (!this.enabled) return
    // The rAF poll would catch it within a frame; poll now so an activated
    // pad (button press) auto-switches without the frame's latency.
    void e
    this.poll(performance.now())
  }

  private onDisconnected = (e: GamepadEvent): void => {
    if (!this.enabled) return
    if (this.pad && e.gamepad.id === this.pad.id) {
      this.pad = null
      this.activated = false
      this.activation = { since: null }
      this.handlers.onStatus(null)
    }
  }
}
