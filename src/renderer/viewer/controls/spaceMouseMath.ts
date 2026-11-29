// 0.6.0: SpaceMouse input → camera motion. Pure (no DOM, no three), so the
// feel and the capture rules are unit-tested (tests/spaceMouseMath.test.ts).
//
// Pipeline, once per rendered frame:
//
//   raw counts ─ normalise ─ deadzone + curve ─ dominance ─ low-pass ─ gains ─ NavInput
//                                                              │
//                                           stepCapture ───────┘ (take / hand
//                                                                  back the camera)
//
// The gains are the user's sensitivity settings (SpaceMouseTuning). They come
// last, after the capture decision, so a low sensitivity never changes when the
// cap takes or hands back the camera, and a slider change is felt at once.
//
// The cap reports a level, not a movement: how far it is deflected right now.
// Each frame the active mode integrates that level over the frame time, once.
// Nothing is queued between frames, so a deflection can never be applied twice.
//
// Conventions shared with NavigationController / traverseMath: yaw = 0 and
// pitch = 0 look down −Z; positive yaw turns left about +Y; positive pitch
// looks up.

import { traverseForward, type V3 } from './NavigationController'
import { clampPitch } from './traverseMath'
import { AXIS } from './spaceMouseReport'

/** Every SpaceMouse tunable in one place. */
export const SPACEMOUSE_CONFIG = {
  /** Deflection (of the declared range) ignored around rest, per vector. */
  deadzone: 0.06,
  /**
   * Deflection (of the declared range) that counts as full travel: output 1.
   * The descriptor declares ±350 counts, but that is the format's range, not
   * where the cap stops. On the unit this was tuned on, a push, lift or tilt
   * held against the stop reads 220–260 (capture in plannedUpdates/0.6.0/
   * spike/), so scaling by 350 left a full push at 40–55% of every rate below.
   * A unit that does read higher keeps going past 1; the declared range is the
   * only ceiling.
   */
  fullDeflection: 0.7,
  /**
   * Default response curve: output = deflection ^ exponent. Above 1 = finer
   * near rest. The user's setting (SpaceMouseTuning.curve) replaces it.
   */
  exponent: 1.5,
  /** Low-pass time constant (s). Smooths the take-up and the settle on release. */
  smoothing: 0.05,
  /**
   * Dominance. The cap couples its axes: on the unit this was tuned on, a
   * straight push also registers as up to 80% as much tilt (capture in
   * plannedUpdates/0.6.0/spike/). A group — translation or rotation — whose
   * share of the total deflection is under `dominanceLow` is muted, above
   * `dominanceHigh` it is untouched, and it fades in between. A deliberately
   * combined move (both groups deflected about equally) keeps about three
   * quarters of each.
   */
  dominanceLow: 0.3,
  dominanceHigh: 0.6,
  /** A group's share is taken of (deflection past the deadzone) ^ this. */
  dominanceExponent: 1.8,
  /** Filtered magnitude under which the input counts as zero. */
  activeEpsilon: 1e-3,
  /** The camera is handed back after the cap has rested this long (ms). */
  restMs: 200,
  /** Wheel events are dropped while the cap is off rest and this long after (ms). */
  wheelGuardMs: 250,
  /** No report for this long while deflected = the "back at rest" report was lost (ms). */
  staleMs: 400,
  /** Orbit-capture: rotation about the pivot at full deflection (rad/s). */
  orbitRate: 1.6,
  /** Orbit-capture: pan speed at full deflection, in pivot distances per second. */
  panRate: 0.9,
  /** Orbit-capture: dolly speed at full deflection, in pivot distances per second. */
  dollyRate: 1.2,
  /** Fly-capture: look rate at full deflection (rad/s) — Traverse's gamepad look rate. */
  lookRate: 1.5,
} as const

/**
 * Camera-sense input: the cap is the camera. Pushing it right moves the camera
 * right, lifting it lifts the camera, pushing it away moves the camera forward;
 * twisting it turns the camera, tilting it pitches the camera. 1 is full travel
 * at sensitivity 1; a harder push or a higher sensitivity goes past it.
 * Roll is not here: it is ignored in both capture behaviours, because Orbit
 * and Traverse both keep the horizon level and a rolled camera could not be
 * handed back to them without a jump.
 */
export interface NavInput {
  right: number
  up: number
  forward: number
  /** Positive turns left (the pose's yaw sign). */
  yaw: number
  /** Positive looks up. */
  pitch: number
}

export function zeroInput(): NavInput {
  return { right: 0, up: 0, forward: 0, yaw: 0, pitch: 0 }
}

/**
 * Device axes → camera sense. 3Dconnexion's frame is X right, Y toward the
 * user, Z down, with right-handed rotations:
 *   push right (+X)                 camera right
 *   push away (−Y)                  camera forward
 *   pull up (−Z)                    camera up
 *   twist clockwise from above (+Rz)  camera turns right  (yaw −)
 *   tilt back, top toward user (+Rx)  camera looks up     (pitch +)
 *   tilt sideways (Ry)              roll — ignored
 */
export function mapAxes(axes: readonly number[]): NavInput {
  // `0 - x` rather than `-x`: no negative zero in the result.
  return {
    right: axes[AXIS.X] ?? 0,
    forward: 0 - (axes[AXIS.Y] ?? 0),
    up: 0 - (axes[AXIS.Z] ?? 0),
    yaw: 0 - (axes[AXIS.RZ] ?? 0),
    pitch: axes[AXIS.RX] ?? 0,
  }
}

/**
 * Radial deadzone with rescale, then the response curve, on a 3-vector.
 * Inside the deadzone → zero; at `full` → magnitude 1; direction kept. Past
 * `full` the output keeps rising, up to what one axis at the end of the
 * declared range gives (so a diagonal push cannot exceed a straight one).
 */
export function shapeVector(
  x: number,
  y: number,
  z: number,
  deadzone: number = SPACEMOUSE_CONFIG.deadzone,
  exponent: number = SPACEMOUSE_CONFIG.exponent,
  full: number = SPACEMOUSE_CONFIG.fullDeflection
): [number, number, number] {
  const r = Math.hypot(x, y, z)
  if (r <= deadzone) return [0, 0, 0]
  const span = Math.max(full - deadzone, 1e-6)
  const t = Math.min(r - deadzone, 1 - deadzone) / span
  const s = Math.pow(t, exponent) / r
  return [x * s, y * s, z * s]
}

/** The largest magnitude `shapeVector` returns for a curve exponent. */
export function shapedCeiling(
  exponent: number = SPACEMOUSE_CONFIG.exponent,
  deadzone: number = SPACEMOUSE_CONFIG.deadzone,
  full: number = SPACEMOUSE_CONFIG.fullDeflection
): number {
  return Math.pow((1 - deadzone) / Math.max(full - deadzone, 1e-6), exponent)
}

function smoothstep(lo: number, hi: number, v: number): number {
  if (v <= lo) return 0
  if (v >= hi) return 1
  const t = (v - lo) / (hi - lo)
  return t * t * (3 - 2 * t)
}

/** Gains for the translation and rotation groups (see `dominanceLow`). */
export function dominanceGains(
  translation: number,
  rotation: number,
  low: number = SPACEMOUSE_CONFIG.dominanceLow,
  high: number = SPACEMOUSE_CONFIG.dominanceHigh
): { translation: number; rotation: number } {
  const total = translation + rotation
  if (total <= 0) return { translation: 1, rotation: 1 }
  return {
    translation: smoothstep(low, high, translation / total),
    rotation: smoothstep(low, high, rotation / total),
  }
}

/**
 * Normalised device axes (−1..1 each) → the shaped camera-sense target for
 * this frame: deadzone, curve and dominance, before smoothing and before the
 * sensitivity gains. Roll is not passed on and takes no part in the shaping.
 */
export function shapeInput(normalized: readonly number[], exponent: number = SPACEMOUSE_CONFIG.exponent): NavInput {
  const mapped = mapAxes(normalized)
  const dz = SPACEMOUSE_CONFIG.deadzone
  const [right, up, forward] = shapeVector(mapped.right, mapped.up, mapped.forward, dz, exponent)
  const [yaw, pitch] = shapeVector(mapped.yaw, mapped.pitch, 0, dz, exponent)
  // Which group leads is a fact about the hand, not about the response curve:
  // it is judged on the deflection past the deadzone with a fixed exponent, so
  // the Curve setting does not move the point where a coupled axis is muted.
  const k = SPACEMOUSE_CONFIG.dominanceExponent
  const gains = dominanceGains(
    Math.pow(Math.max(0, Math.hypot(mapped.right, mapped.up, mapped.forward) - dz), k),
    Math.pow(Math.max(0, Math.hypot(mapped.yaw, mapped.pitch) - dz), k)
  )
  return {
    right: right * gains.translation,
    up: up * gains.translation,
    forward: forward * gains.translation,
    yaw: yaw * gains.rotation,
    pitch: pitch * gains.rotation,
  }
}

// ===== Sensitivity: the user's settings ======================================

/**
 * What Settings → Navigation → SpaceMouse adjusts. Every gain is a multiplier
 * on the speed that axis produces (1 = the rates in SPACEMOUSE_CONFIG at full
 * travel); `curve` is the response exponent.
 */
export interface SpaceMouseTuning {
  /** All five axes. */
  speed: number
  /** Response curve exponent: 1 = linear, higher = finer near rest. */
  curve: number
  /** Slide the cap sideways. */
  right: number
  /** Lift or press the cap. */
  up: number
  /** Push or pull the cap. */
  forward: number
  /** Twist the cap. */
  turn: number
  /** Tilt the cap forward or back. */
  tilt: number
}

export const SPACEMOUSE_TUNING_DEFAULTS: Readonly<SpaceMouseTuning> = Object.freeze({
  speed: 1,
  curve: SPACEMOUSE_CONFIG.exponent,
  right: 1,
  up: 1,
  forward: 1,
  turn: 1,
  tilt: 1,
})

/** The ranges the settings accept (the store validates against the same). */
export const SPACEMOUSE_TUNING_RANGE = Object.freeze({ gainMin: 0.2, gainMax: 5, curveMin: 1, curveMax: 3 })

export const SPACEMOUSE_TUNING_KEYS = ['speed', 'curve', 'right', 'up', 'forward', 'turn', 'tilt'] as const

/** `tuning` with every field finite and inside its range; anything else defaults. */
export function sanitizeTuning(tuning: Partial<SpaceMouseTuning>): SpaceMouseTuning {
  const range = SPACEMOUSE_TUNING_RANGE
  const out = { ...SPACEMOUSE_TUNING_DEFAULTS }
  for (const key of SPACEMOUSE_TUNING_KEYS) {
    const value = tuning[key]
    if (typeof value !== 'number' || !Number.isFinite(value)) continue
    out[key] =
      key === 'curve'
        ? Math.min(range.curveMax, Math.max(range.curveMin, value))
        : Math.min(range.gainMax, Math.max(range.gainMin, value))
  }
  return out
}

/** The filtered input, scaled by the user's sensitivities. */
export function applyTuning(input: NavInput, tuning: SpaceMouseTuning): NavInput {
  return {
    right: input.right * tuning.speed * tuning.right,
    up: input.up * tuning.speed * tuning.up,
    forward: input.forward * tuning.speed * tuning.forward,
    yaw: input.yaw * tuning.speed * tuning.turn,
    pitch: input.pitch * tuning.speed * tuning.tilt,
  }
}

const INPUT_KEYS = ['right', 'up', 'forward', 'yaw', 'pitch'] as const

/** One low-pass step of `current` toward `target`; snaps to rest when both are there. */
export function smoothInput(
  current: NavInput,
  target: NavInput,
  dt: number,
  tau: number = SPACEMOUSE_CONFIG.smoothing
): NavInput {
  const k = tau > 0 ? 1 - Math.exp(-Math.max(dt, 0) / tau) : 1
  const out = zeroInput()
  for (const key of INPUT_KEYS) {
    const next = current[key] + (target[key] - current[key]) * k
    out[key] = target[key] === 0 && Math.abs(next) < SPACEMOUSE_CONFIG.activeEpsilon ? 0 : next
  }
  return out
}

export function inputMagnitude(input: NavInput): number {
  return Math.hypot(input.right, input.up, input.forward, input.yaw, input.pitch)
}

export function inputActive(input: NavInput): boolean {
  return inputMagnitude(input) > SPACEMOUSE_CONFIG.activeEpsilon
}

// ===== Capture: who has the camera ==========================================

export interface CaptureState {
  /** The SpaceMouse owns the camera. */
  captured: boolean
  /**
   * The cap may take the camera. Cleared when the mouse (or a mode switch)
   * takes over mid-deflection, and set again once the cap has been at rest:
   * a hand still resting on a deflected cap must not grab the camera back.
   */
  armed: boolean
  /** When the cap came to rest during a capture (ms), or null. */
  restSince: number | null
}

export function initialCaptureState(): CaptureState {
  return { captured: false, armed: true, restSince: null }
}

export interface CaptureInput {
  /** The shaped target is zero: the cap is inside its deadzone. */
  atRest: boolean
  /** The smoothed input is still non-zero (it trails the cap by ~50 ms). */
  active: boolean
  /** Capture is permitted now: feature on, window focused, mouse not in use. */
  allowed: boolean
}

export type CaptureEvent = 'capture' | 'release' | null

export function stepCapture(
  prev: CaptureState,
  input: CaptureInput,
  nowMs: number,
  restMs: number = SPACEMOUSE_CONFIG.restMs
): { state: CaptureState; event: CaptureEvent } {
  if (!prev.captured) {
    const armed = prev.armed || input.atRest
    if (armed && input.allowed && !input.atRest) {
      return { state: { captured: true, armed: true, restSince: null }, event: 'capture' }
    }
    return { state: { captured: false, armed, restSince: null }, event: null }
  }

  if (!input.allowed) {
    // Focus lost, feature turned off, or the mouse is down: hand back at once,
    // and wait for the cap to rest before it may capture again.
    return { state: { captured: false, armed: input.atRest, restSince: null }, event: 'release' }
  }
  if (input.atRest && !input.active) {
    const restSince = prev.restSince ?? nowMs
    if (nowMs - restSince >= restMs) {
      return { state: { captured: false, armed: true, restSince: null }, event: 'release' }
    }
    return { state: { captured: true, armed: true, restSince }, event: null }
  }
  return { state: { captured: true, armed: true, restSince: null }, event: null }
}

/** The mouse or an explicit mode switch took the camera. */
export function disarmCapture(): CaptureState {
  return { captured: false, armed: false, restSince: null }
}

/** Driver-emulated wheel events are dropped while this is true (plan D13). */
export function wheelGuardActive(
  rawNonZero: boolean,
  lastNonZeroMs: number | null,
  nowMs: number,
  guardMs: number = SPACEMOUSE_CONFIG.wheelGuardMs
): boolean {
  if (rawNonZero) return true
  return lastNonZeroMs !== null && nowMs - lastNonZeroMs < guardMs
}

// ===== Orbit-capture: target-camera motion about a pivot =====================

export interface CapturePose {
  position: V3
  yaw: number
  pitch: number
}

/** Horizontal right for a yaw (unit, any pitch) — as in traverseMath. */
function rightOf(yaw: number): V3 {
  return { x: Math.cos(yaw), y: 0, z: -Math.sin(yaw) }
}

function cross(a: V3, b: V3): V3 {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x }
}

/** Rotate `v` about the unit axis `k` by `angle` (Rodrigues). */
function rotateAbout(v: V3, k: V3, angle: number): V3 {
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  const kxv = cross(k, v)
  const kdv = k.x * v.x + k.y * v.y + k.z * v.z
  return {
    x: v.x * c + kxv.x * s + k.x * kdv * (1 - c),
    y: v.y * c + kxv.y * s + k.y * kdv * (1 - c),
    z: v.z * c + kxv.z * s + k.z * kdv * (1 - c),
  }
}

/**
 * One frame of Orbit-capture (3Dconnexion's "Target Camera" sense): the cap is
 * the camera, and the camera turns about `pivot`.
 *
 *  - Twist / tilt: the camera's heading changes and its position swings about
 *    the pivot by the same rotation — yaw about world up, pitch about the
 *    camera's (horizontal) right axis. The pivot therefore keeps its place on
 *    screen, wherever on screen it is. Pitch clamps at Traverse's limit.
 *  - Push sideways / lift: the camera pans; the pivot stays in the world.
 *  - Push away / pull: the camera dollies along its view direction.
 *  Pan and dolly scale with the distance to the pivot, so the picture moves
 *  at the same rate close up and far away. A dolly toward the pivot stops
 *  `minDistance` short of it (measured along the view), as Orbit's zoom stops
 *  at its minimum distance; the same value keeps the speed scale off zero.
 */
export function orbitCaptureStep(
  pose: CapturePose,
  pivot: V3,
  input: NavInput,
  dt: number,
  minDistance: number
): void {
  const cfg = SPACEMOUSE_CONFIG
  const p = pose.position

  // Rotation about the pivot.
  const dyaw = input.yaw * cfg.orbitRate * dt
  const newPitch = clampPitch(pose.pitch + input.pitch * cfg.orbitRate * dt)
  const dpitch = newPitch - pose.pitch
  if (dyaw !== 0 || dpitch !== 0) {
    let offset: V3 = { x: p.x - pivot.x, y: p.y - pivot.y, z: p.z - pivot.z }
    if (dyaw !== 0) offset = rotateAbout(offset, { x: 0, y: 1, z: 0 }, dyaw)
    // Pitch about the right axis of the already-turned heading.
    if (dpitch !== 0) offset = rotateAbout(offset, rightOf(pose.yaw + dyaw), dpitch)
    p.x = pivot.x + offset.x
    p.y = pivot.y + offset.y
    p.z = pivot.z + offset.z
    pose.yaw += dyaw
    pose.pitch = newPitch
  }

  // Translation, in the camera's frame.
  if (input.right !== 0 || input.up !== 0 || input.forward !== 0) {
    const distance = Math.max(Math.hypot(p.x - pivot.x, p.y - pivot.y, p.z - pivot.z), minDistance)
    const forward = traverseForward(pose.yaw, pose.pitch)
    const right = rightOf(pose.yaw)
    const up = cross(right, forward)
    const pan = distance * cfg.panRate * dt
    let dolly = input.forward * distance * cfg.dollyRate * dt
    if (dolly > 0) {
      // How far ahead the pivot is, along the view.
      const depth = (pivot.x - p.x) * forward.x + (pivot.y - p.y) * forward.y + (pivot.z - p.z) * forward.z
      if (depth > 0) dolly = Math.min(dolly, Math.max(0, depth - minDistance))
    }
    p.x += right.x * input.right * pan + up.x * input.up * pan + forward.x * dolly
    p.y += right.y * input.right * pan + up.y * input.up * pan + forward.y * dolly
    p.z += right.z * input.right * pan + up.z * input.up * pan + forward.z * dolly
  }
}

/**
 * Fly-capture's wish for this frame: camera-relative move (forward follows the
 * view direction, pitch included; strafe is horizontal; lift is world up, like
 * Traverse's E / Q). Writes the unnormalised wish into `out` and returns the
 * magnitude that scales the terminal speed: 1 is Traverse's own fly speed, and
 * a harder push or a sensitivity above 1 goes past it.
 */
export function flyWish(input: NavInput, yaw: number, pitch: number, out: V3): number {
  const forward = traverseForward(yaw, pitch)
  const right = rightOf(yaw)
  out.x = right.x * input.right + forward.x * input.forward
  out.y = input.up + forward.y * input.forward
  out.z = right.z * input.right + forward.z * input.forward
  return Math.hypot(input.right, input.up, input.forward)
}
