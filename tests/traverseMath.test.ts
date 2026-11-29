// NAV-2: pure-math asserts for the UE-style traverse camera
// (src/renderer/viewer/controls/traverseMath.ts).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  TRAVERSE_CONFIG,
  applyLookSensitivity,
  applySpeed,
  clampPitch,
  dollyStep,
  focusDollyStep,
  focusOnRay,
  lookDelta,
  moveVector,
  orbitAround,
  orbitDelta,
  pan,
  planarMove,
  stepVelocity,
  type V3,
} from '../src/renderer/viewer/controls/traverseMath'

const EPS = 1e-6
function approx(a: number, b: number, eps = EPS): void {
  assert.ok(Math.abs(a - b) < eps, `expected ${a} ≈ ${b} (±${eps})`)
}
function v3(x: number, y: number, z: number): V3 {
  return { x, y, z }
}
function approxV(v: V3, x: number, y: number, z: number, eps = EPS): void {
  approx(v.x, x, eps)
  approx(v.y, y, eps)
  approx(v.z, z, eps)
}

const DEG = Math.PI / 180

// ---- moveVector -------------------------------------------------------------

test('W/S/A/D are view-relative at yaw=0, pitch=0', () => {
  const keys = new Set<string>()
  keys.add('KeyW')
  approxV(moveVector(keys, 0, 0), 0, 0, -1)
  keys.clear()
  keys.add('KeyS')
  approxV(moveVector(keys, 0, 0), 0, 0, 1)
  keys.clear()
  keys.add('KeyA')
  approxV(moveVector(keys, 0, 0), -1, 0, 0)
  keys.clear()
  keys.add('KeyD')
  approxV(moveVector(keys, 0, 0), 1, 0, 0)
})

test('W/S/A/D track yaw', () => {
  const keys = new Set(['KeyW'])
  // yaw = 90° (left turn): forward points to -X
  approxV(moveVector(keys, 90 * DEG, 0), -1, 0, 0)
  const strafe = new Set(['KeyD'])
  approxV(moveVector(strafe, 90 * DEG, 0), 0, 0, -1)
})

test('W/S include pitch (view-relative, not planar)', () => {
  const fwd = moveVector(new Set(['KeyW']), 0, 30 * DEG)
  approx(fwd.y, Math.sin(30 * DEG))
  approx(fwd.z, -Math.cos(30 * DEG))
  const back = moveVector(new Set(['KeyS']), 0, 30 * DEG)
  approx(back.y, -Math.sin(30 * DEG))
  approx(back.z, Math.cos(30 * DEG))
})

test('A/D stay planar (horizontal) even with pitch', () => {
  const strafe = moveVector(new Set(['KeyD']), 0, 30 * DEG)
  approx(strafe.y, 0)
  approxV(strafe, 1, 0, 0)
})

test('E/Q are world-vertical regardless of yaw/pitch', () => {
  approxV(moveVector(new Set(['KeyE']), 40 * DEG, -20 * DEG), 0, 1, 0)
  approxV(moveVector(new Set(['KeyQ']), 40 * DEG, -20 * DEG), 0, -1, 0)
})

test('arrow keys map to the same movement as WASD', () => {
  const wasd = new Set(['KeyW'])
  const arrows = new Set(['ArrowUp'])
  const a = moveVector(wasd, 10 * DEG, 5 * DEG)
  const b = moveVector(arrows, 10 * DEG, 5 * DEG)
  approxV(b, a.x, a.y, a.z)
  approxV(moveVector(new Set(['ArrowDown']), 0, 0), 0, 0, 1)
  approxV(moveVector(new Set(['ArrowLeft']), 0, 0), -1, 0, 0)
  approxV(moveVector(new Set(['ArrowRight']), 0, 0), 1, 0, 0)
})

test('combined keys sum (diagonal)', () => {
  const v = moveVector(new Set(['KeyW', 'KeyD']), 0, 0)
  approxV(v, 1, 0, -1)
})

// ---- stepVelocity (UE damped model) ----------------------------------------

test('damped velocity converges to its discrete fixed point', () => {
  // UE's discrete model v' = (v + w·T·D·dt)·(1 − D·dt) settles at
  // T·(1 − D·dt) — terminal in the dt → 0 limit, ≈0.83·terminal at 60 fps.
  const T = 5
  const D = TRAVERSE_CONFIG.moveDamping
  const dt = 1 / 60
  const fixed = T * (1 - D * dt)
  const v: V3 = v3(0, 0, 0)
  for (let i = 0; i < 600; i++) stepVelocity(v, v3(0, 0, 1), T, dt) // 10 s
  approx(v.z, fixed, 0.01)
  approx(v.x, 0)
  approx(v.y, 0)
})

test('velocity approaches its fixed point monotonically from rest', () => {
  const v: V3 = v3(0, 0, 0)
  let prev = 0
  const dt = 1 / 60
  for (let i = 0; i < 60; i++) {
    stepVelocity(v, v3(0, 0, 1), 10, dt)
    assert.ok(v.z >= prev - 1e-9, `v.z must not decrease: ${prev} -> ${v.z}`)
    prev = v.z
  }
  assert.ok(prev > 0 && prev < 10)
})

test('velocity decays to rest with no wish', () => {
  const v: V3 = v3(0, 0, 10)
  const dt = 1 / 60
  for (let i = 0; i < 240; i++) stepVelocity(v, v3(0, 0, 0), 0, dt) // 4 s
  assert.ok(Math.abs(v.z) < 0.05, `expected near rest, got ${v.z}`)
})

test('velocity stays bounded under a dt spike and settles back', () => {
  const T = 5
  const D = TRAVERSE_CONFIG.moveDamping
  const dt = 1 / 60
  const v: V3 = v3(0, 0, 0)
  for (let i = 0; i < 600; i++) stepVelocity(v, v3(0, 0, 1), T, dt)
  const settled = v.z
  // One 0.5 s frame spike (the caller clamps dt to maxFrameDt; the model's
  // min(0.75, D·dt) damping ceiling keeps it bounded either way).
  stepVelocity(v, v3(0, 0, 1), T, 0.5)
  assert.ok(Number.isFinite(v.z))
  assert.ok(v.z < T * 2, `spike must stay bounded: ${settled} -> ${v.z}`)
  // And it settles back to the discrete fixed point afterwards.
  for (let i = 0; i < 600; i++) stepVelocity(v, v3(0, 0, 1), T, dt)
  approx(v.z, T * (1 - D * dt), 0.05)
})

test('stepVelocity normalizes raw key sums (wish magnitude is irrelevant)', () => {
  const T = 5
  const D = TRAVERSE_CONFIG.moveDamping
  const dt = 1 / 60
  const v: V3 = v3(0, 0, 0)
  for (let i = 0; i < 600; i++) stepVelocity(v, v3(1, 0, -1), T, dt) // diagonal sum
  // Unit direction (1,0,−1)/√2 at the discrete fixed point T·(1 − D·dt).
  const fixed = (T * (1 - D * dt)) / Math.SQRT2
  approxV(v, fixed, 0, -fixed, 0.01)
})

// ---- applySpeed / applyLookSensitivity --------------------------------------

test('wheel speed steps are monotonic and clamped', () => {
  let m = 1
  let prev = 1
  for (let i = 0; i < 300; i++) {
    m = applySpeed(m, -1) // wheel up
    assert.ok(m >= prev, 'up steps must not decrease')
    prev = m
  }
  approx(m, TRAVERSE_CONFIG.speedMax)
  // At the clamp the value is stable (no drift, no overflow).
  for (let i = 0; i < 100; i++) m = applySpeed(m, -1)
  approx(m, TRAVERSE_CONFIG.speedMax)

  m = 1
  prev = 1
  for (let i = 0; i < 300; i++) {
    m = applySpeed(m, 1) // wheel down
    assert.ok(m <= prev, 'down steps must not increase')
    prev = m
  }
  approx(m, TRAVERSE_CONFIG.speedMin)
  for (let i = 0; i < 100; i++) m = applySpeed(m, 1)
  approx(m, TRAVERSE_CONFIG.speedMin)
})

test('applySpeed with zero delta is a no-op', () => {
  approx(applySpeed(2.3, 0), 2.3)
})

test('applyLookSensitivity steps ×1.1/×0.9 within its clamp', () => {
  approx(applyLookSensitivity(1, -1), 1.1)
  approx(applyLookSensitivity(1, 1), 0.9)
  let m = 1
  for (let i = 0; i < 500; i++) m = applyLookSensitivity(m, -1)
  approx(m, TRAVERSE_CONFIG.lookSensMax)
  m = 1
  for (let i = 0; i < 500; i++) m = applyLookSensitivity(m, 1)
  approx(m, TRAVERSE_CONFIG.lookSensMin)
})

// ---- lookDelta / clampPitch -------------------------------------------------

test('lookDelta: drag right turns right, drag up looks up (unsmoothed)', () => {
  // 0.4.1: browser dy is down-positive; UE's mouse-Y is up-positive.
  const sens = 0.2 * DEG
  const d = lookDelta(10, -5, sens)
  approx(d.yaw, -10 * sens)
  approx(d.pitch, 5 * sens)
  assert.ok(lookDelta(0, 5, sens).pitch < 0, 'drag down looks down')
})

test('pitch clamps to ±89.9°', () => {
  approx(clampPitch(2.0), TRAVERSE_CONFIG.pitchLimit)
  approx(clampPitch(-2.0), -TRAVERSE_CONFIG.pitchLimit)
  approx(clampPitch(0.5), 0.5)
  approx(clampPitch(100 * DEG), TRAVERSE_CONFIG.pitchLimit)
})

// ---- planarMove (LMB) -------------------------------------------------------

test('planar move travels along the horizontal heading and ignores pitch', () => {
  const k = TRAVERSE_CONFIG.dragSecondsPerPx
  const base = 10
  // yaw=0: heading is -Z (drag up = forward)
  approxV(planarMove(-100, 0, base), 0, 0, -100 * k * base)
  // yaw=90°: heading is -X
  approxV(planarMove(-100, 90 * DEG, base), -100 * k * base, 0, 0)
  // Pitch is not even a parameter — the move is planar by construction:
  const m = planarMove(-100, 30 * DEG, base)
  approx(m.y, 0)
  assert.ok(m.x ** 2 + m.z ** 2 > 0)
})

test('planar move direction: drag up moves forward, drag down backward (UE)', () => {
  const forward = planarMove(-1, 0, 1) // browser dy < 0 = drag up; -Z is forward
  assert.ok(forward.z < 0)
  const back = planarMove(1, 0, 1)
  assert.ok(back.z > 0)
})

// ---- pan (MMB / LMB+RMB / Alt+MMB) ------------------------------------------

test('pan: the camera moves with the mouse — drag right = right, drag up = up (UE)', () => {
  const k = TRAVERSE_CONFIG.dragSecondsPerPx
  const base = 10
  for (const worldVertical of [false, true]) {
    const p = pan(100, 0, 0, 0, base, worldVertical)
    approxV(p, 100 * k * base, 0, 0)
    const p2 = pan(0, -100, 0, 0, base, worldVertical) // browser dy < 0 = drag up
    approxV(p2, 0, 100 * k * base, 0)
  }
})

test('pan camera-relative follows the view up under pitch', () => {
  const k = TRAVERSE_CONFIG.dragSecondsPerPx
  const base = 10
  // pitched 30° up: view-up tilts back — a drag up moves less in world Y and
  // drifts toward +Z (behind the -Z-facing camera)
  const p = pan(0, -100, 0, 30 * DEG, base, false)
  approx(p.y, 100 * k * base * Math.cos(30 * DEG), 1e-3)
  approx(p.z, 100 * k * base * Math.sin(30 * DEG), 1e-3)
  assert.ok(Math.abs(p.x) < 1e-9)
})

test('pan world-vertical uses +Y regardless of pitch', () => {
  const k = TRAVERSE_CONFIG.dragSecondsPerPx
  const base = 10
  const p = pan(0, -100, 0, 30 * DEG, base, true)
  approxV(p, 0, 100 * k * base, 0, 1e-3)
})

// ---- dollyStep (wheel, no button) -------------------------------------------

test('dolly step scales with base speed and multiplier', () => {
  approx(dollyStep(10, 1), 10 * TRAVERSE_CONFIG.dollySecondsPerNotch)
  approx(dollyStep(10, 2), 20 * TRAVERSE_CONFIG.dollySecondsPerNotch)
  assert.ok(dollyStep(1, 1) > 0)
})

// ---- orbitAround (Alt+LMB) ---------------------------------------------------

test('orbit around the focus keeps the camera on the sphere, looking at it', () => {
  const focus = v3(0, 0, 0)
  const camera = v3(0, 0, 5) // yaw=0, pitch=0 looks at the origin
  const r = orbitAround(focus, camera, 0, 0, 10 * DEG, 0)
  approx(Math.hypot(r.camera.x, r.camera.y, r.camera.z), 5)
  approx(r.yaw, 10 * DEG)
  approx(r.pitch, 0)
  // The new camera looks back at the focus.
  const dx = focus.x - r.camera.x
  const dy = focus.y - r.camera.y
  const dz = focus.z - r.camera.z
  const len = Math.hypot(dx, dy, dz)
  assert.ok(Math.abs(dx / len - -Math.sin(10 * DEG)) < 1e-6)
})

test('orbit pitch clamps like any other pitch change', () => {
  const r = orbitAround(v3(0, 0, 0), v3(0, 0, 5), 0, 0, 0, 5000)
  approx(r.pitch, TRAVERSE_CONFIG.pitchLimit)
})

test('orbit with a zero-radius focus is a safe no-op on position', () => {
  const cam = v3(1, 2, 3)
  const r = orbitAround(cam, cam, 0, 0, 0.1, 0)
  approxV(r.camera, 1, 2, 3)
})

// ---- focus dolly / focus ray (Alt+RMB / Alt-chord pivot) --------------------

test('orbitDelta: drag right swings the camera right, drag up swings it below (UE)', () => {
  const sens = 0.2 * DEG
  const focus = v3(0, 0, 0)
  const camera = v3(0, 0, 5) // looking -Z at the origin; camera-right is +X
  const right = orbitDelta(50, 0, sens)
  const r = orbitAround(focus, camera, 0, 0, right.yaw, right.pitch)
  assert.ok(r.camera.x > 0, `camera moved right (x=${r.camera.x})`)
  const up = orbitDelta(0, -50, sens) // browser dy < 0 = drag up
  const u = orbitAround(focus, camera, 0, 0, up.yaw, up.pitch)
  assert.ok(u.pitch > 0, 'view pitches up')
  assert.ok(u.camera.y < 0, 'camera swings below the focus')
})

test('focus dolly: drag right/down zooms in, left/up zooms out (UE), never through the focus', () => {
  assert.ok(focusDollyStep(10, 0, 100) < 10, 'drag down zooms in')
  assert.ok(focusDollyStep(10, 100, 0) < 10, 'drag right zooms in')
  assert.ok(focusDollyStep(10, 0, -100) > 10, 'drag up zooms out')
  assert.ok(focusDollyStep(10, -100, 0) > 10, 'drag left zooms out')
  assert.ok(focusDollyStep(1e-6, 0, 10000) >= 1e-4)
  // Exponential: an in-then-out drag of equal size returns to the start.
  approx(focusDollyStep(focusDollyStep(10, 0, 300), 0, -300), 10, 1e-9)
})

test('focusOnRay projects the bounds center onto the view ray', () => {
  const cam = v3(0, 0, 0)
  const fwd = v3(0, 0, -1)
  // center 5 ahead of the camera
  const f = focusOnRay(cam, fwd, 0.1, 100, v3(0, 0, -5))
  approxV(f, 0, 0, -5)
})

test('focusOnRay clamps to the control limits (center behind → min distance)', () => {
  const cam = v3(0, 0, 0)
  const fwd = v3(0, 0, -1)
  const f = focusOnRay(cam, fwd, 0.1, 100, v3(0, 0, 5)) // center behind
  approxV(f, 0, 0, -0.1)
  const f2 = focusOnRay(cam, fwd, 0.1, 2, v3(0, 0, -50)) // beyond max
  approxV(f2, 0, 0, -2)
})

test('focusOnRay without bounds uses a unit distance along the ray', () => {
  const f = focusOnRay(v3(0, 0, 0), v3(0, 0, -1), 0.1, 100)
  approxV(f, 0, 0, -1)
})
