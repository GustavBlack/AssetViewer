// NAV-2: pure motion math for the UE 5.8.2-style traverse (fly) camera.
//
// Plain numbers only — no DOM, no three — so every behaviour is unit-tested
// (tests/traverseMath.test.ts). traverseController.ts is thin glue over
// these; every tunable lives in TRAVERSE_CONFIG.
//
// Conventions (shared with NavigationController): yaw = 0, pitch = 0 looks
// down −Z (three.js forward); positive yaw turns left about +Y; positive
// pitch looks up.

import { TRAVERSE_PITCH_LIMIT, type V3 } from './NavigationController'

export type { V3 }

/** All traverse-feel tunables in one place (plan: "feel pass" target). */
export const TRAVERSE_CONFIG = {
  /** RMB look sensitivity — 0.2°/px, the UE default, applied unsmoothed. */
  lookSensitivity: (0.2 * Math.PI) / 180,
  /** Pitch clamp (±), just short of the pole (UE ±90°). */
  pitchLimit: TRAVERSE_PITCH_LIMIT,
  /** Damped-velocity responsiveness (1/s); UE uses 10 (≈0.1 s ease in/out). */
  moveDamping: 10,
  /** Per-frame velocity damping ceiling (UE: min(0.75, D·dt)). */
  dampMax: 0.75,
  /** Wheel / D-pad fly-speed step (×1.1 up, ×0.9 down, per UE 5.7+). */
  speedStepUp: 1.1,
  speedStepDown: 0.9,
  /** Fly-speed multiplier range (UE absolute 1e-5 … 1e4). */
  speedMin: 1e-5,
  speedMax: 1e4,
  /** Gamepad D-pad ←/→ look-sensitivity multiplier range. */
  lookSensMin: 0.1,
  lookSensMax: 10,
  /**
   * Wheel dolly (no button held): seconds of travel per notch, as a fraction
   * of the current terminal speed. UE dollies 32 units/notch at a 2000 u/s
   * terminal (≈1.6 % of a second); 2 % here.
   */
  dollySecondsPerNotch: 0.02,
  /** LMB planar move / MMB & Alt pans: seconds of travel per pixel. */
  dragSecondsPerPx: 0.005,
  /** Alt+RMB focus dolly: zoom-factor change per pixel of drag. */
  focusDollyFactorPerPx: 0.005,
  /** Gamepad right-stick look rate at full deflection (rad/s). */
  gamepadLookRate: 1.5,
  /** dt clamp (s) — a frame spike must not teleport the camera. */
  maxFrameDt: 0.1,
  /** Velocity magnitude snapped to rest (zero). */
  restEpsilon: 1e-8,
} as const

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

/**
 * Movement keys → wish vector. W/S/A/D (+ arrow keys) are view-relative and
 * include pitch; E/Q are world-vertical. Returns the unnormalized sum so the
 * damped-velocity model can scale it (multiple keys ≈ diagonal).
 */
export function moveVector(keys: ReadonlySet<string>, yaw: number, pitch: number): V3 {
  const v: V3 = { x: 0, y: 0, z: 0 }
  const cp = Math.cos(pitch)
  const fx = -Math.sin(yaw) * cp
  const fy = Math.sin(pitch)
  const fz = -Math.cos(yaw) * cp
  // Horizontal right, unit for any pitch (fwd × up, normalized; the pose
  // clamp keeps pitch < 90°, so this is well-defined).
  const rx = Math.cos(yaw)
  const rz = -Math.sin(yaw)
  if (keys.has('KeyW') || keys.has('ArrowUp')) {
    v.x += fx
    v.y += fy
    v.z += fz
  }
  if (keys.has('KeyS') || keys.has('ArrowDown')) {
    v.x -= fx
    v.y -= fy
    v.z -= fz
  }
  if (keys.has('KeyD') || keys.has('ArrowRight')) {
    v.x += rx
    v.z += rz
  }
  if (keys.has('KeyA') || keys.has('ArrowLeft')) {
    v.x -= rx
    v.z -= rz
  }
  if (keys.has('KeyE')) v.y += 1
  if (keys.has('KeyQ')) v.y -= 1
  return v
}

/**
 * UE damped-velocity model (CameraController.cpp):
 *   v += wish · terminal · D · dt
 *   v −= v · min(0.75, D · dt)
 * Steady state = wish · terminal (≈0.1 s ease in/out at D = 10/s). `wish`
 * is a wish-direction vector — normalized internally, so a raw key sum is
 * fine. `dt` should be clamped by the caller (TRAVERSE_CONFIG.maxFrameDt).
 */
export function stepVelocity(v: V3, wish: V3, terminal: number, dt: number): V3 {
  const D = TRAVERSE_CONFIG.moveDamping
  const wlen = Math.hypot(wish.x, wish.y, wish.z)
  if (wlen > 0) {
    const s = (terminal * D * dt) / wlen
    v.x += wish.x * s
    v.y += wish.y * s
    v.z += wish.z * s
  }
  const f = Math.min(TRAVERSE_CONFIG.dampMax, D * dt)
  v.x *= 1 - f
  v.y *= 1 - f
  v.z *= 1 - f
  return v
}

/** Scene-relative base fly speed: about one bounding-sphere radius per second (NAV-1). */
export function baseFlySpeed(radius: number | undefined): number {
  if (radius === undefined || !Number.isFinite(radius) || radius <= 0) return 5
  return Math.min(50, Math.max(0.5, radius))
}

/**
 * One frame of the fly model: ease the velocity toward `wish` at
 * `fullSpeed × wishMag` (stepVelocity), then move `position` by it. The
 * velocity snaps to rest under `restEpsilon`, so an idle frame leaves the
 * position untouched. Shared by Traverse (keys, gamepad) and the SpaceMouse's
 * fly behaviour, so both have the same speed and the same ease in and out.
 */
export function flyAdvance(
  position: V3,
  velocity: V3,
  wish: V3,
  wishMag: number,
  fullSpeed: number,
  dt: number
): void {
  if (wishMag === 0 || (wish.x === 0 && wish.y === 0 && wish.z === 0)) {
    stepVelocity(velocity, { x: 0, y: 0, z: 0 }, 0, dt)
  } else {
    stepVelocity(velocity, wish, fullSpeed * (wishMag >= 1 ? 1 : wishMag), dt)
  }
  if (velocity.x * velocity.x + velocity.y * velocity.y + velocity.z * velocity.z < TRAVERSE_CONFIG.restEpsilon ** 2) {
    velocity.x = 0
    velocity.y = 0
    velocity.z = 0
  } else {
    position.x += velocity.x * dt
    position.y += velocity.y * dt
    position.z += velocity.z * dt
  }
}

/**
 * Wheel / D-pad speed step: wheel up (delta < 0) → ×1.1, wheel down → ×0.9,
 * clamped to [speedMin, speedMax]. Zero delta is a no-op.
 */
export function applySpeed(mult: number, wheelDelta: number): number {
  if (wheelDelta === 0) return mult
  const next = wheelDelta < 0 ? mult * TRAVERSE_CONFIG.speedStepUp : mult * TRAVERSE_CONFIG.speedStepDown
  return clamp(next, TRAVERSE_CONFIG.speedMin, TRAVERSE_CONFIG.speedMax)
}

/** D-pad ←/→ look-sensitivity step (same ×1.1/×0.9 cadence as the wheel). */
export function applyLookSensitivity(mult: number, wheelDelta: number): number {
  if (wheelDelta === 0) return mult
  const next = wheelDelta < 0 ? mult * TRAVERSE_CONFIG.speedStepUp : mult * TRAVERSE_CONFIG.speedStepDown
  return clamp(next, TRAVERSE_CONFIG.lookSensMin, TRAVERSE_CONFIG.lookSensMax)
}

/**
 * Unsmoothed look deltas (UE applies them directly — no smoothing):
 * drag right turns the view right (yaw decreases); drag up looks up.
 * `dx`/`dy` are browser pixels (dy positive = down). UE's mouse-Y axis is
 * up-positive (SceneViewport.cpp: `MouseDelta.Y -= CursorDelta.Y`), so UE's
 * `pitch += Δy` is `pitch -= dy` here.
 */
export function lookDelta(dx: number, dy: number, sensitivity: number): { yaw: number; pitch: number } {
  return { yaw: -dx * sensitivity, pitch: -dy * sensitivity }
}

/** Clamp a pitch to ±pitchLimit (89.9°) so the heading stays well-defined. */
export function clampPitch(pitch: number): number {
  return clamp(pitch, -TRAVERSE_CONFIG.pitchLimit, TRAVERSE_CONFIG.pitchLimit)
}

/**
 * LMB-drag planar move: Δy travels along the horizontal heading (pitch is
 * ignored — UE moves in the level plane), Δx is handled as yaw by the caller.
 * Drag up (browser dy < 0) moves forward, as in UE. Returns the
 * camera-position delta.
 */
export function planarMove(dyPx: number, yaw: number, baseSpeed: number): V3 {
  const s = -dyPx * TRAVERSE_CONFIG.dragSecondsPerPx * baseSpeed
  return { x: -Math.sin(yaw) * s, y: 0, z: -Math.cos(yaw) * s }
}

/**
 * MMB / LMB+RMB / Alt+MMB pan — camera-position delta. The camera moves
 * with the mouse, as in UE (ViewportPanInteraction.cpp `PanCamera`): drag
 * right moves it right, drag up (browser dy < 0) moves it up.
 * `worldVertical` (LMB+RMB) pans against world +Y; the default pans against
 * the view-up of the current yaw/pitch (UE's camera-relative MMB / Alt+MMB).
 */
export function pan(
  dxPx: number,
  dyPx: number,
  yaw: number,
  pitch: number,
  baseSpeed: number,
  worldVertical = false
): V3 {
  const s = TRAVERSE_CONFIG.dragSecondsPerPx * baseSpeed
  const rx = Math.cos(yaw)
  const rz = -Math.sin(yaw)
  let ux = 0
  let uy = 1
  let uz = 0
  if (!worldVertical) {
    // view up = right × fwd (unit for |fwd| = 1)
    ux = Math.sin(yaw) * Math.sin(pitch)
    uy = Math.cos(pitch)
    uz = Math.cos(yaw) * Math.sin(pitch)
  }
  return {
    x: dxPx * s * rx - dyPx * s * ux,
    y: -dyPx * s * uy,
    z: dxPx * s * rz - dyPx * s * uz,
  }
}

/** Wheel dolly (no button held): distance to travel along the view direction. */
export function dollyStep(baseSpeed: number, mult: number): number {
  return baseSpeed * mult * TRAVERSE_CONFIG.dollySecondsPerNotch
}

/**
 * Alt+LMB orbit about the focus point: the camera stays on the sphere of
 * radius |camera − focus|, always looking at the focus; the returned yaw/pitch
 * is the pose that keeps it so.
 */
export function orbitAround(
  focus: V3,
  camera: V3,
  yaw: number,
  pitch: number,
  yawDelta: number,
  pitchDelta: number
): { camera: V3; yaw: number; pitch: number } {
  const ox = camera.x - focus.x
  const oy = camera.y - focus.y
  const oz = camera.z - focus.z
  const r = Math.hypot(ox, oy, oz)
  const y2 = yaw + yawDelta
  const p2 = clampPitch(pitch + pitchDelta)
  if (r === 0) return { camera: { ...camera }, yaw: y2, pitch: p2 }
  const cp = Math.cos(p2)
  return {
    camera: {
      x: focus.x + r * Math.sin(y2) * cp,
      y: focus.y - r * Math.sin(p2),
      z: focus.z + r * Math.cos(y2) * cp,
    },
    yaw: y2,
    pitch: p2,
  }
}

/**
 * Alt+LMB orbit deltas for `orbitAround`. UE orbits the camera *with* the
 * mouse: drag right turns the view left so the camera swings right around
 * the focus (InputAxisForOrbit applies `-Rot.Yaw`), drag up pitches the view
 * up (camera swings below). Browser pixels (dy positive = down). Note the yaw
 * sense is the opposite of RMB look.
 */
export function orbitDelta(dx: number, dy: number, sensitivity: number): { yaw: number; pitch: number } {
  return { yaw: dx * sensitivity, pitch: -dy * sensitivity }
}

/**
 * Alt+RMB focus dolly: new camera–focus distance after a drag. As in UE
 * (ViewportDollyInteraction.cpp: `dx + dy`), drag right or down zooms in,
 * left or up zooms out. Exponential, so it never crosses the focus and a
 * large drag stays reversible; floored at 1e-4.
 */
export function focusDollyStep(distance: number, dxPx: number, dyPx: number): number {
  const factor = Math.exp(-(dxPx + dyPx) * TRAVERSE_CONFIG.focusDollyFactorPerPx)
  return Math.max(1e-4, distance * factor)
}

/**
 * The Alt-chord focus point: closest approach of the view ray to the bounds
 * center (t ≥ 0), clamped to the orbit control limits; without bounds, a unit
 * distance along the ray. (traverseToOrbit's pivot rule, plan D14.)
 */
export function focusOnRay(
  camera: V3,
  forward: V3,
  minDistance: number,
  maxDistance: number,
  center?: V3 | null
): V3 {
  const fl = Math.hypot(forward.x, forward.y, forward.z)
  const fx = fl > 0 ? forward.x / fl : 0
  const fy = fl > 0 ? forward.y / fl : 0
  const fz = fl > 0 ? forward.z / fl : -1
  let t: number
  if (center) {
    const d = (center.x - camera.x) * fx + (center.y - camera.y) * fy + (center.z - camera.z) * fz
    t = Math.max(d, 0)
  } else {
    t = 1
  }
  t = clamp(t, minDistance, maxDistance)
  return { x: camera.x + fx * t, y: camera.y + fy * t, z: camera.z + fz * t }
}
