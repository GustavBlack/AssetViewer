// NAV-3: pure mapping asserts for the gamepad navigation layer
// (src/renderer/viewer/controls/gamepadController.ts).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  GAMEPAD_ACTIVATION_AXIS,
  GAMEPAD_ACTIVATION_MS,
  GAMEPAD_DEADZONE,
  filterConnected,
  isStandardMapping,
  mapDpad,
  mapLook,
  mapMove,
  mapVertical,
  radialDeadzone,
  stepActivation,
  type GamepadLike,
} from '../src/renderer/viewer/controls/gamepadController'

function approx(a: number, b: number, eps = 1e-6): void {
  assert.ok(Math.abs(a - b) < eps, `expected ${a} ≈ ${b}`)
}

// ---- radial deadzone ---------------------------------------------------------

test('radial deadzone zeros input inside the radius', () => {
  assert.deepEqual(radialDeadzone(0, 0), { x: 0, y: 0 })
  assert.deepEqual(radialDeadzone(0.1, 0), { x: 0, y: 0 })
  assert.deepEqual(radialDeadzone(0.1, 0.1), { x: 0, y: 0 }) // r ≈ 0.141
  assert.deepEqual(radialDeadzone(GAMEPAD_DEADZONE, 0), { x: 0, y: 0 }) // boundary
})

test('radial deadzone rescales so full travel maps to 1', () => {
  approx(radialDeadzone(1, 0).x, 1)
  approx(radialDeadzone(0, 1).y, 1)
  // mid-travel: (r − dz) / (1 − dz)
  const mid = radialDeadzone(0.7, 0)
  approx(mid.x, (0.7 - 0.2) / 0.8)
})

test('radial deadzone is radial, not per-axis', () => {
  // Each axis alone at 0.18 is inside the 0.2 deadzone...
  assert.deepEqual(radialDeadzone(0.18, 0), { x: 0, y: 0 })
  // ...but the combined magnitude 0.18·√2 ≈ 0.255 is outside — the
  // diagonal passes where per-axis filtering would kill it.
  const d = radialDeadzone(0.18, 0.18)
  assert.ok(d.x > 0 && d.y > 0)
})

test('over-center pads clamp at 1', () => {
  const d = radialDeadzone(1.2, 0)
  approx(d.x, 1)
  const d2 = radialDeadzone(-1.1, -1.1)
  approx(Math.hypot(d2.x, d2.y), 1)
})

// ---- mapping table -----------------------------------------------------------

test('left stick maps to strafe/forward (web up = −1 → forward)', () => {
  assert.deepEqual(mapMove([0, -1, 0, 0]), { x: 0, y: 1 }) // stick up = forward
  assert.deepEqual(mapMove([0, 1, 0, 0]), { x: 0, y: -1 }) // stick down = back
  const right = mapMove([1, 0, 0, 0])
  approx(right.x, 1)
  approx(right.y, 0)
  assert.deepEqual(mapMove([0, 0, 0, 0]), { x: 0, y: 0 })
})

test('right stick maps to look; invertY flips pitch only', () => {
  // stick left → look left (yaw −); uninverted stick up looks up (pitch +)
  const left = mapLook([0, 0, -1, 0], false)
  approx(left.x, -1)
  const up = mapLook([0, 0, 0, -1], false)
  approx(up.y, 1)
  const down = mapLook([0, 0, 0, 1], false)
  approx(down.y, -1)
  // inverted: stick up looks down
  const inv = mapLook([0, 0, 0, -1], true)
  approx(inv.y, -1)
  approx(inv.x, 0)
  // x is unaffected by invertY
  const invX = mapLook([0, 0, -1, 0], true)
  approx(invX.x, -1)
})

test('RT up / LT down are analog vertical', () => {
  const buttons: Array<{ pressed: boolean; value: number }> = Array.from({ length: 17 }, () => ({
    pressed: false,
    value: 0,
  }))
  assert.equal(mapVertical(buttons), 0)
  buttons[7] = { pressed: true, value: 1 }
  assert.equal(mapVertical(buttons), 1) // RT full = world up
  buttons[6] = { pressed: true, value: 0.5 }
  assert.equal(mapVertical(buttons), 0.5) // RT 1.0 − LT 0.5
  buttons[7] = { pressed: true, value: 0.25 }
  assert.equal(mapVertical(buttons), -0.25) // LT dominates = world down
  buttons[6] = { pressed: false, value: 0 }
  assert.equal(mapVertical(buttons), 0.25)
})

test('D-pad and A map to their actions (LB/RB unbound)', () => {
  const buttons: Array<{ pressed: boolean; value: number }> = Array.from({ length: 17 }, (_, i) => ({
    pressed: i === 12 || i === 14,
    value: 0,
  }))
  assert.deepEqual(mapDpad(buttons), {
    speedUp: true, // 12
    speedDown: false,
    lookLeft: true, // 14
    lookRight: false,
    frame: false,
  })
  const frame = Array.from({ length: 17 }, (_, i) => ({ pressed: i === 0, value: i === 0 ? 1 : 0 }))
  assert.equal(mapDpad(frame).frame, true)
  // LB/RB (4/5) never appear in the mapping
  const bumpers = Array.from({ length: 17 }, (_, i) => ({ pressed: i === 4 || i === 5, value: 0 }))
  assert.deepEqual(mapDpad(bumpers), {
    speedUp: false,
    speedDown: false,
    lookLeft: false,
    lookRight: false,
    frame: false,
  })
})

// ---- mapping filter ----------------------------------------------------------

test('only mapping === "standard" is accepted', () => {
  assert.equal(isStandardMapping({ mapping: 'standard' }), true)
  assert.equal(isStandardMapping({ mapping: '' }), false)
  assert.equal(isStandardMapping({ mapping: 'xbox' }), false)
})

test('null slots and stale (disconnected) entries are filtered', () => {
  const good: GamepadLike = {
    id: 'pad',
    mapping: 'standard',
    connected: true,
    axes: [],
    buttons: [],
  }
  const stale: GamepadLike = { ...good, connected: false }
  const out = filterConnected([null, undefined, stale, good, null])
  assert.deepEqual(out, [good])
})

// ---- activation rule ---------------------------------------------------------

test('any button press activates immediately', () => {
  const out = stepActivation({ since: null }, { anyButton: true, maxAxis: 0 }, 0)
  assert.equal(out.activated, true)
})

test('axis > 0.5 activates only after 100 ms held', () => {
  const t0 = 1000
  let state: { since: number | null } = { since: null }
  const at = (now: number, axis: number) => {
    const out = stepActivation(state, { anyButton: false, maxAxis: axis }, now)
    state = out.next
    return out.activated
  }
  assert.equal(at(t0, GAMEPAD_ACTIVATION_AXIS + 0.1), false) // clock starts
  assert.equal(at(t0 + 99, GAMEPAD_ACTIVATION_AXIS + 0.1), false)
  assert.equal(at(t0 + 100, GAMEPAD_ACTIVATION_AXIS + 0.1), true) // = 100 ms
})

test('noisy sub-threshold axes never activate and reset the clock', () => {
  const t0 = 1000
  let state: { since: number | null } = { since: null }
  const out1 = stepActivation(state, { anyButton: false, maxAxis: 0.3 }, t0)
  state = out1.next
  assert.equal(out1.activated, false)
  assert.equal(state.since, null) // clock cleared
  const out2 = stepActivation(state, { anyButton: false, maxAxis: 0.3 }, t0 + 5000)
  assert.equal(out2.activated, false)
})

test('a paused hold re-arms the 100 ms clock', () => {
  const t0 = 1000
  let state = stepActivation({ since: null }, { anyButton: false, maxAxis: 0.6 }, t0).next
  assert.equal(state.since, t0)
  // axis dips below threshold — clock resets
  state = stepActivation(state, { anyButton: false, maxAxis: 0.1 }, t0 + 50).next
  assert.equal(state.since, null)
  // held again from t0+50: activates at t0+150, not t0+100
  state = stepActivation(state, { anyButton: false, maxAxis: 0.6 }, t0 + 50).next
  assert.equal(state.since, t0 + 50)
  const out = stepActivation(state, { anyButton: false, maxAxis: 0.6 }, t0 + 149)
  assert.equal(out.activated, false)
  const out2 = stepActivation(state, { anyButton: false, maxAxis: 0.6 }, t0 + 150)
  assert.equal(out2.activated, true)
})

// ---- full mapping composition ------------------------------------------------

test('a synthetic standard pad maps end to end', () => {
  const pad: GamepadLike = {
    id: 'Test Pad',
    mapping: 'standard',
    connected: true,
    // LS pushed forward half (up = −1), RS left a third, RT full
    axes: [0, -0.5, -1 / 3, 0, 0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, (_, i) => ({
      pressed: i === 7,
      value: i === 7 ? 1 : 0,
    })),
  }
  const move = mapMove(pad.axes)
  approx(move.y, (0.5 - 0.2) / 0.8) // rescaled forward
  approx(move.x, 0)
  const look = mapLook(pad.axes, false)
  // |−1/3| ≈ 0.333 > 0.2 deadzone → rescaled left
  approx(look.x, -((1 / 3 - 0.2) / 0.8))
  assert.equal(mapVertical(pad.buttons), 1)
  const dpad = mapDpad(pad.buttons)
  assert.deepEqual(dpad, {
    speedUp: false,
    speedDown: false,
    lookLeft: false,
    lookRight: false,
    frame: false,
  })
})

test('activation constants are exported and sane', () => {
  assert.ok(GAMEPAD_ACTIVATION_AXIS > 0.3 && GAMEPAD_ACTIVATION_AXIS <= 0.7)
  assert.ok(GAMEPAD_ACTIVATION_MS >= 80 && GAMEPAD_ACTIVATION_MS <= 200)
  assert.ok(GAMEPAD_DEADZONE > 0.1 && GAMEPAD_DEADZONE < 0.35)
})
