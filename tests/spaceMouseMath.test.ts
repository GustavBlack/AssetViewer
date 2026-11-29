// 0.6.0: SpaceMouse input shaping, the capture state machine and the
// Orbit-capture motion (src/renderer/viewer/controls/spaceMouseMath.ts).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  SPACEMOUSE_CONFIG,
  SPACEMOUSE_TUNING_DEFAULTS,
  SPACEMOUSE_TUNING_RANGE,
  applyTuning,
  disarmCapture,
  dominanceGains,
  flyWish,
  initialCaptureState,
  inputActive,
  mapAxes,
  orbitCaptureStep,
  sanitizeTuning,
  shapeInput,
  shapeVector,
  shapedCeiling,
  smoothInput,
  stepCapture,
  wheelGuardActive,
  zeroInput,
  type CaptureState,
  type NavInput,
} from '../src/renderer/viewer/controls/spaceMouseMath'
import { TRAVERSE_PITCH_LIMIT, traverseForward } from '../src/renderer/viewer/controls/NavigationController'

function approx(a: number, b: number, eps = 1e-9): void {
  assert.ok(Math.abs(a - b) < eps, `expected ${a} ≈ ${b} (eps ${eps})`)
}

const input = (partial: Partial<NavInput>): NavInput => ({ ...zeroInput(), ...partial })

// ---- axis mapping ------------------------------------------------------------

test('device axes map to camera sense; roll is dropped', () => {
  // X right, Y toward the user, Z down; Rx tilt back +, Rz clockwise +.
  assert.deepEqual(mapAxes([1, 0, 0, 0, 0, 0]), input({ right: 1 }))
  assert.deepEqual(mapAxes([0, -1, 0, 0, 0, 0]), input({ forward: 1 }), 'push away = forward')
  assert.deepEqual(mapAxes([0, 1, 0, 0, 0, 0]), input({ forward: -1 }), 'pull = back')
  assert.deepEqual(mapAxes([0, 0, -1, 0, 0, 0]), input({ up: 1 }), 'pull up = lift')
  assert.deepEqual(mapAxes([0, 0, 0, 1, 0, 0]), input({ pitch: 1 }), 'tilt back = look up')
  assert.deepEqual(mapAxes([0, 0, 0, 0, 0, 1]), input({ yaw: -1 }), 'twist clockwise = turn right')
  assert.deepEqual(mapAxes([0, 0, 0, 0, 1, 0]), zeroInput(), 'roll is ignored')
})

// ---- deadzone and curve ------------------------------------------------------

test('inside the deadzone the output is exactly zero', () => {
  const dz = SPACEMOUSE_CONFIG.deadzone
  assert.deepEqual(shapeVector(dz * 0.9, 0, 0), [0, 0, 0])
  assert.deepEqual(shapeVector(dz * 0.5, dz * 0.5, dz * 0.5), [0, 0, 0])
  assert.deepEqual(shapeVector(0, 0, 0), [0, 0, 0])
})

test('full travel maps to magnitude 1 and the direction is kept', () => {
  const full = SPACEMOUSE_CONFIG.fullDeflection
  const [x, y, z] = shapeVector(full, 0, 0)
  approx(x, 1)
  assert.equal(y, 0)
  assert.equal(z, 0)
  const d = shapeVector(0.6 * full, 0, 0.8 * full)
  approx(Math.hypot(...d), 1)
  approx(d[0] / d[2], 0.6 / 0.8)
})

test('full travel is where the cap stops, not the end of the declared range', () => {
  // Held against the stop, the tuned unit read 220–260 of the declared 350
  // (plannedUpdates/0.6.0/spike/capture-2026-11-20-gestures.log).
  for (const counts of [220, 245, 260]) {
    const out = shapeVector(counts / 350, 0, 0)[0]
    assert.ok(out > 0.8 && out < 1.15, `${counts} counts → ${out}`)
  }
})

test('past full travel the output keeps rising, up to the declared range', () => {
  const ceiling = shapedCeiling()
  assert.ok(ceiling > 1.5 && ceiling < 2)
  approx(shapeVector(1, 0, 0)[0], ceiling)
  // Beyond the declared range, and on a diagonal, nothing exceeds a straight full-range push.
  approx(Math.hypot(...shapeVector(2, 0, 0)), ceiling)
  approx(Math.hypot(...shapeVector(1, 1, 1)), ceiling)
})

test('the curve is monotonic and finer near rest', () => {
  let prev = 0
  for (let r = 0.07; r <= 1; r += 0.01) {
    const out = shapeVector(r, 0, 0)[0]
    assert.ok(out >= prev, `monotonic at ${r}`)
    prev = out
  }
  // Half of full travel gives well under half output (exponent > 1).
  assert.ok(shapeVector(SPACEMOUSE_CONFIG.fullDeflection / 2, 0, 0)[0] < 0.4)
})

test('the curve exponent changes the response between rest and full travel only', () => {
  const dz = SPACEMOUSE_CONFIG.deadzone
  const full = SPACEMOUSE_CONFIG.fullDeflection
  const half = (dz + full) / 2
  approx(shapeVector(half, 0, 0, dz, 1)[0], 0.5) // linear
  assert.ok(shapeVector(half, 0, 0, dz, 3)[0] < shapeVector(half, 0, 0, dz, 1.5)[0])
  for (const exponent of [1, 1.5, 3]) {
    approx(shapeVector(full, 0, 0, dz, exponent)[0], 1)
    assert.deepEqual(shapeVector(dz, 0, 0, dz, exponent), [0, 0, 0])
  }
})

// ---- dominance ---------------------------------------------------------------

test('a group with a small share is muted, a balanced move keeps most of both', () => {
  assert.deepEqual(dominanceGains(1, 0), { translation: 1, rotation: 0 })
  assert.deepEqual(dominanceGains(0, 1), { translation: 0, rotation: 1 })
  assert.deepEqual(dominanceGains(0, 0), { translation: 1, rotation: 1 })
  const balanced = dominanceGains(0.5, 0.5)
  assert.equal(balanced.translation, balanced.rotation)
  assert.ok(balanced.translation > 0.7 && balanced.translation < 0.8)
  const g = dominanceGains(0.8, 0.2) // rotation holds 20% of the total: under the low mark
  assert.equal(g.translation, 1)
  assert.equal(g.rotation, 0)
  const mid = dominanceGains(0.62, 0.38)
  assert.ok(mid.rotation > 0 && mid.rotation < 1)
})

test('recorded coupling: a push that also registers as tilt mostly moves', () => {
  // From the capture: pushing the cap away gave y = −147 with rx = −120 (of 350).
  const shaped = shapeInput([0, -147 / 350, 0, -120 / 350, 0, 0])
  assert.ok(shaped.forward > 0, 'moves forward')
  // Raw, the tilt is 82% of the push; shaped, it is a small fraction of it.
  assert.ok(Math.abs(shaped.pitch) < shaped.forward * 0.2, `pitch ${shaped.pitch} vs forward ${shaped.forward}`)
  // A pure tilt of the same size is passed through in full.
  const tilt = shapeInput([0, 0, 0, -120 / 350, 0, 0])
  assert.ok(Math.abs(tilt.pitch) > Math.abs(shaped.pitch) * 2)
})

test('the Curve setting does not move the point where a coupled axis is muted', () => {
  // The same recorded push at each end of the curve range: the tilt's share of
  // its own unmuted size is the same, so the mute is decided by the hand alone.
  const coupled = [0, -147 / 350, 0, -120 / 350, 0, 0]
  const alone = [0, 0, 0, -120 / 350, 0, 0]
  const kept = (exponent: number): number => shapeInput(coupled, exponent).pitch / shapeInput(alone, exponent).pitch
  approx(kept(1), kept(3))
  approx(kept(1), kept(SPACEMOUSE_CONFIG.exponent))
  assert.ok(kept(1) > 0 && kept(1) < 0.5)
})

test('shapeInput: rest is exactly zero and roll alone produces nothing', () => {
  assert.deepEqual(shapeInput([0, 0, 0, 0, 0, 0]), zeroInput())
  assert.deepEqual(shapeInput([0.01, -0.02, 0.01, 0.02, 0.01, -0.01]), zeroInput(), 'sensor noise')
  assert.deepEqual(shapeInput([0, 0, 0, 0, 0.9, 0]), zeroInput(), 'pure roll')
})

// ---- smoothing ---------------------------------------------------------------

test('smoothing eases toward the target and settles exactly at rest', () => {
  const target = input({ forward: 1 })
  let current = zeroInput()
  const seen: number[] = []
  for (let i = 0; i < 30; i++) {
    current = smoothInput(current, target, 1 / 60)
    seen.push(current.forward)
  }
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i] >= seen[i - 1], 'no overshoot, no jitter')
  assert.ok(seen[2] < 0.75, 'not instant')
  assert.ok(seen[29] > 0.99, 'reaches the target')

  // Release: decays monotonically and lands on exactly zero.
  const decay: number[] = []
  for (let i = 0; i < 60; i++) {
    current = smoothInput(current, zeroInput(), 1 / 60)
    decay.push(current.forward)
  }
  for (let i = 1; i < decay.length; i++) assert.ok(decay[i] <= decay[i - 1])
  assert.equal(decay[59], 0)
  assert.equal(inputActive(current), false)
})

test('smoothing is frame-rate independent to first order', () => {
  const target = input({ yaw: 1 })
  let a = zeroInput()
  for (let i = 0; i < 6; i++) a = smoothInput(a, target, 1 / 60)
  let b = zeroInput()
  for (let i = 0; i < 12; i++) b = smoothInput(b, target, 1 / 120)
  approx(a.yaw, b.yaw, 1e-9)
})

// ---- capture state machine ---------------------------------------------------

const REST = { atRest: true, active: false, allowed: true }
const DEFLECTED = { atRest: false, active: true, allowed: true }

test('deflecting the cap captures; the camera is handed back after the rest time', () => {
  let state: CaptureState = initialCaptureState()
  let r = stepCapture(state, REST, 0)
  assert.equal(r.event, null)
  r = stepCapture(r.state, DEFLECTED, 16)
  assert.equal(r.event, 'capture')
  assert.equal(r.state.captured, true)
  state = r.state

  // Held: stays captured, no repeated events.
  for (let t = 32; t < 500; t += 16) {
    r = stepCapture(state, DEFLECTED, t)
    assert.equal(r.event, null)
    state = r.state
  }

  // Released: the smoothed input trails, then rests; release only after restMs.
  r = stepCapture(state, { atRest: true, active: true, allowed: true }, 500)
  assert.equal(r.event, null, 'still easing out')
  state = r.state
  r = stepCapture(state, REST, 520)
  assert.equal(r.event, null)
  state = r.state
  r = stepCapture(state, REST, 520 + SPACEMOUSE_CONFIG.restMs - 1)
  assert.equal(r.event, null)
  r = stepCapture(r.state, REST, 520 + SPACEMOUSE_CONFIG.restMs)
  assert.equal(r.event, 'release')
  assert.equal(r.state.captured, false)
  assert.equal(r.state.armed, true)
})

test('a brief pass through rest does not end the capture', () => {
  let r = stepCapture(initialCaptureState(), DEFLECTED, 0)
  r = stepCapture(r.state, REST, 100)
  r = stepCapture(r.state, REST, 150)
  assert.equal(r.event, null)
  // Deflected again before the rest time: the rest clock restarts.
  r = stepCapture(r.state, DEFLECTED, 180)
  assert.equal(r.state.restSince, null)
  r = stepCapture(r.state, REST, 200)
  r = stepCapture(r.state, REST, 200 + SPACEMOUSE_CONFIG.restMs - 1)
  assert.equal(r.event, null)
  assert.equal(r.state.captured, true)
})

test('no capture while it is not allowed (window unfocused, mouse in use)', () => {
  let r = stepCapture(initialCaptureState(), { ...DEFLECTED, allowed: false }, 0)
  assert.equal(r.event, null)
  assert.equal(r.state.captured, false)
  // Allowed again while still deflected: it captures then.
  r = stepCapture(r.state, DEFLECTED, 16)
  assert.equal(r.event, 'capture')
})

test('losing permission mid-capture releases at once and needs a rest to re-arm', () => {
  let r = stepCapture(initialCaptureState(), DEFLECTED, 0)
  r = stepCapture(r.state, { ...DEFLECTED, allowed: false }, 16)
  assert.equal(r.event, 'release')
  assert.equal(r.state.armed, false)
  // Still deflected and allowed again: must NOT grab the camera back.
  r = stepCapture(r.state, DEFLECTED, 32)
  assert.equal(r.event, null)
  assert.equal(r.state.captured, false)
  // Back to rest, then deflected: captures.
  r = stepCapture(r.state, REST, 48)
  assert.equal(r.state.armed, true)
  r = stepCapture(r.state, DEFLECTED, 64)
  assert.equal(r.event, 'capture')
})

test('after a mouse takeover the cap must rest before it can capture again', () => {
  let state = disarmCapture()
  assert.deepEqual(state, { captured: false, armed: false, restSince: null })
  for (let t = 0; t < 2000; t += 16) {
    const r = stepCapture(state, DEFLECTED, t)
    assert.equal(r.event, null, 'a hand resting on a deflected cap does not re-capture')
    state = r.state
  }
  state = stepCapture(state, REST, 2000).state
  assert.equal(stepCapture(state, DEFLECTED, 2016).event, 'capture')
})

// ---- wheel guard -------------------------------------------------------------

test('wheel events are dropped while the cap is off rest and briefly after', () => {
  const guard = SPACEMOUSE_CONFIG.wheelGuardMs
  assert.equal(wheelGuardActive(true, 1000, 1000), true)
  assert.equal(wheelGuardActive(true, null, 0), true)
  assert.equal(wheelGuardActive(false, 1000, 1000 + guard - 1), true)
  assert.equal(wheelGuardActive(false, 1000, 1000 + guard), false, 'a real wheel passes once the cap has rested')
  assert.equal(wheelGuardActive(false, null, 5000), false, 'never deflected: never guarded')
})

// ---- orbit-capture motion ----------------------------------------------------

/** Where `point` sits in the camera's view: right, up, depth. */
function inView(pose: { position: { x: number; y: number; z: number }; yaw: number; pitch: number }, point: { x: number; y: number; z: number }) {
  const f = traverseForward(pose.yaw, pose.pitch)
  const r = { x: Math.cos(pose.yaw), y: 0, z: -Math.sin(pose.yaw) }
  const u = { x: r.y * f.z - r.z * f.y, y: r.z * f.x - r.x * f.z, z: r.x * f.y - r.y * f.x }
  const d = { x: point.x - pose.position.x, y: point.y - pose.position.y, z: point.z - pose.position.z }
  return {
    right: d.x * r.x + d.y * r.y + d.z * r.z,
    up: d.x * u.x + d.y * u.y + d.z * u.z,
    depth: d.x * f.x + d.y * f.y + d.z * f.z,
  }
}

const startPose = () => ({ position: { x: 3, y: 2, z: 5 }, yaw: 0.4, pitch: -0.25 })

test('turning keeps the pivot at the same place in the view, wherever it is', () => {
  // On-axis and off-axis pivots; yaw only, pitch only, both.
  for (const pivot of [{ x: 1.2, y: 0.6, z: 0.4 }, { x: -2, y: 1.5, z: -1 }, { x: 0, y: 0, z: 0 }]) {
    for (const turn of [input({ yaw: 1 }), input({ pitch: -0.7 }), input({ yaw: -0.6, pitch: 0.5 })]) {
      const pose = startPose()
      const before = inView(pose, pivot)
      const distance = Math.hypot(pose.position.x - pivot.x, pose.position.y - pivot.y, pose.position.z - pivot.z)
      for (let i = 0; i < 90; i++) orbitCaptureStep(pose, pivot, turn, 1 / 60, 0.1)
      const after = inView(pose, pivot)
      approx(after.right, before.right, 1e-9)
      approx(after.up, before.up, 1e-9)
      approx(after.depth, before.depth, 1e-9)
      approx(Math.hypot(pose.position.x - pivot.x, pose.position.y - pivot.y, pose.position.z - pivot.z), distance, 1e-9)
    }
  }
})

test('twist clockwise turns the camera right; tilt back looks up', () => {
  const pivot = { x: 0, y: 0, z: 0 }
  const pose = startPose()
  orbitCaptureStep(pose, pivot, mapAxes([0, 0, 0, 0, 0, 1]), 0.1, 0.1) // +Rz
  assert.ok(pose.yaw < 0.4, 'yaw decreases = turn right')
  const p2 = startPose()
  orbitCaptureStep(p2, pivot, mapAxes([0, 0, 0, 1, 0, 0]), 0.1, 0.1) // +Rx
  assert.ok(p2.pitch > -0.25, 'pitch increases = look up')
})

test('pitch stops at the limit and the pivot stays put there', () => {
  const pivot = { x: 0, y: 0, z: 0 }
  const pose = startPose()
  const before = inView(pose, pivot)
  for (let i = 0; i < 600; i++) orbitCaptureStep(pose, pivot, input({ pitch: 1 }), 1 / 60, 0.1)
  approx(pose.pitch, TRAVERSE_PITCH_LIMIT)
  const after = inView(pose, pivot)
  approx(after.depth, before.depth, 1e-6)
  approx(after.right, before.right, 1e-6)
})

test('pan moves the camera along its right and up axes; the pivot stays in the world', () => {
  const pivot = { x: 1, y: 0.5, z: 0 }
  const pose = startPose()
  const before = inView(pose, pivot)
  orbitCaptureStep(pose, pivot, input({ right: 1 }), 0.1, 0.1)
  const after = inView(pose, pivot)
  assert.ok(after.right < before.right, 'camera moved right, so the pivot shifts left in view')
  approx(after.depth, before.depth)
  approx(after.up, before.up)
  assert.equal(pose.yaw, 0.4)
  assert.equal(pose.pitch, -0.25)
})

test('dolly approaches the pivot at a rate that scales with distance and never passes it', () => {
  const pose = { position: { x: 0, y: 0, z: 10 }, yaw: 0, pitch: 0 }
  const pivot = { x: 0, y: 0, z: 0 }
  orbitCaptureStep(pose, pivot, input({ forward: 1 }), 0.1, 0.1)
  approx(pose.position.z, 10 - 10 * SPACEMOUSE_CONFIG.dollyRate * 0.1)
  for (let i = 0; i < 2000; i++) orbitCaptureStep(pose, pivot, input({ forward: 1 }), 1 / 60, 0.1)
  approx(pose.position.z, 0.1, 1e-9) // stops the minimum distance short of the pivot
  // Pulling back leaves again.
  const near = pose.position.z
  orbitCaptureStep(pose, pivot, input({ forward: -1 }), 0.1, 0.1)
  assert.ok(pose.position.z > near)
})

test('zero input leaves the pose bit-for-bit unchanged', () => {
  const pose = startPose()
  for (let i = 0; i < 100; i++) orbitCaptureStep(pose, { x: 1, y: 1, z: 1 }, zeroInput(), 1 / 60, 0.1)
  assert.deepEqual(pose, startPose())
})

// ---- fly wish ----------------------------------------------------------------

test('fly wish: forward follows the view (pitch included), strafe is level, lift is world up', () => {
  const out = { x: 0, y: 0, z: 0 }
  const yaw = 0.3
  const pitch = 0.5
  let mag = flyWish(input({ forward: 1 }), yaw, pitch, out)
  const f = traverseForward(yaw, pitch)
  approx(out.x, f.x)
  approx(out.y, f.y)
  approx(out.z, f.z)
  approx(mag, 1)

  mag = flyWish(input({ right: 0.5 }), yaw, pitch, out)
  assert.equal(out.y, 0, 'strafe has no vertical part')
  approx(Math.hypot(out.x, out.z), 0.5)
  approx(mag, 0.5)

  flyWish(input({ up: 1 }), yaw, pitch, out)
  approx(out.x, 0)
  approx(out.y, 1)
  approx(out.z, 0)

  assert.equal(flyWish(zeroInput(), yaw, pitch, out), 0)
  // Not capped: a sensitivity above 1 has to reach the fly model.
  approx(flyWish(input({ forward: 2.5 }), yaw, pitch, out), 2.5)
})

// ---- sensitivity settings ----------------------------------------------------

test('each sensitivity scales its own motion, and Speed scales all of them', () => {
  const full = input({ right: 1, up: 1, forward: 1, yaw: 1, pitch: 1 })
  assert.deepEqual(applyTuning(full, { ...SPACEMOUSE_TUNING_DEFAULTS }), full, 'defaults change nothing')
  const tuned = applyTuning(full, { speed: 2, curve: 1.5, right: 0.5, up: 3, forward: 1, turn: 0.25, tilt: 4 })
  assert.deepEqual(tuned, { right: 1, up: 6, forward: 2, yaw: 0.5, pitch: 8 })
  assert.deepEqual(applyTuning(zeroInput(), { ...SPACEMOUSE_TUNING_DEFAULTS, speed: 5 }), zeroInput())
})

test('sensitivities outside their range clamp; unusable ones default', () => {
  const range = SPACEMOUSE_TUNING_RANGE
  const out = sanitizeTuning({ speed: 99, right: 0, curve: 0.2, up: Number.NaN, turn: 2 })
  assert.equal(out.speed, range.gainMax)
  assert.equal(out.right, range.gainMin)
  assert.equal(out.curve, range.curveMin)
  assert.equal(out.up, SPACEMOUSE_TUNING_DEFAULTS.up)
  assert.equal(out.turn, 2)
  assert.deepEqual(sanitizeTuning({}), { ...SPACEMOUSE_TUNING_DEFAULTS })
  assert.equal(sanitizeTuning({ curve: 10 }).curve, range.curveMax)
})

test('a raised sensitivity raises the top speed of Orbit-capture', () => {
  const pivot = { x: 0, y: 0, z: 0 }
  const travel = (speed: number): number => {
    const pose = { position: { x: 0, y: 0, z: 10 }, yaw: 0, pitch: 0 }
    const tuned = applyTuning(input({ right: 1 }), { ...SPACEMOUSE_TUNING_DEFAULTS, speed })
    orbitCaptureStep(pose, pivot, tuned, 0.1, 0.1)
    return pose.position.x
  }
  approx(travel(3), travel(1) * 3)
  approx(travel(0.5), travel(1) * 0.5)
})
