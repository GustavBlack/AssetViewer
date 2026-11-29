// 0.4.1: TraverseController glue asserts — the camera must be oriented from
// the yaw/pitch pose (0.4.0 mutated the pose but never rotated the camera).
// update() touches no DOM, so a fake canvas/camera/controls is enough.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TraverseController } from '../src/renderer/viewer/controls/traverseController'
import { traverseForward } from '../src/renderer/viewer/controls/NavigationController'

const DEG = Math.PI / 180
const EPS = 1e-9

function makeRig(yaw: number, pitch: number) {
  const looks: Array<[number, number, number]> = []
  const camera = {
    position: { x: 1, y: 2, z: 3 },
    lookAt(x: number, y: number, z: number) {
      looks.push([x, y, z])
    },
  }
  const controls = {
    enabled: false,
    enableDamping: true,
    target: { x: 0, y: 0, z: 0 },
    minDistance: 0.1,
    maxDistance: 100,
    update() {},
  }
  const pose = { yaw, pitch }
  const ctrl = new TraverseController({} as HTMLCanvasElement, camera, controls, pose)
  ctrl.active = true // enable() wires DOM listeners; update() needs only `active`
  return { ctrl, camera, pose, looks }
}

function assertLooksAlong(
  look: [number, number, number],
  position: { x: number; y: number; z: number },
  yaw: number,
  pitch: number
): void {
  const f = traverseForward(yaw, pitch)
  assert.ok(Math.abs(look[0] - (position.x + f.x)) < EPS, `x: ${look[0]}`)
  assert.ok(Math.abs(look[1] - (position.y + f.y)) < EPS, `y: ${look[1]}`)
  assert.ok(Math.abs(look[2] - (position.z + f.z)) < EPS, `z: ${look[2]}`)
}

test('an idle traverse frame orients the camera along the pose', () => {
  const { ctrl, camera, looks } = makeRig(30 * DEG, -10 * DEG)
  ctrl.update(1 / 60)
  assert.equal(looks.length, 1)
  assertLooksAlong(looks[0], camera.position, 30 * DEG, -10 * DEG)
  // Idle: position unchanged.
  assert.deepEqual(camera.position, { x: 1, y: 2, z: 3 })
})

test('a pose change (look / fit / handoff) is visible on the next frame', () => {
  const { ctrl, camera, pose, looks } = makeRig(0, 0)
  ctrl.update(1 / 60)
  pose.yaw = 90 * DEG
  pose.pitch = 45 * DEG
  ctrl.update(1 / 60)
  assertLooksAlong(looks[1], camera.position, 90 * DEG, 45 * DEG)
})

// ---- pointer state machine (chords, locked deltas) --------------------------

// releaseLock() reads document.pointerLockElement; node has no DOM.
;(globalThis as { document?: unknown }).document ??= { pointerLockElement: null }

interface FakePointer {
  pointerId?: number
  button?: number
  buttons: number
  altKey?: boolean
  clientX?: number
  clientY?: number
  movementX?: number
  movementY?: number
  coalesced?: Array<{ movementX: number; movementY: number; clientX?: number; clientY?: number }>
}

function ev(p: FakePointer): PointerEvent {
  return {
    pointerId: 1,
    isPrimary: true,
    button: 0,
    altKey: false,
    clientX: 0,
    clientY: 0,
    movementX: 0,
    movementY: 0,
    ...p,
    getCoalescedEvents: () => p.coalesced ?? [],
  } as unknown as PointerEvent
}

function pointerRig() {
  const rig = makeRig(0, 0)
  const canvas = {
    setPointerCapture() {},
    releasePointerCapture() {},
    hasPointerCapture: () => false,
  }
  ;(rig.ctrl as unknown as { canvas: unknown }).canvas = canvas
  const h = rig.ctrl as unknown as {
    onPointerDown(e: PointerEvent): void
    onPointerMove(e: PointerEvent): void
    onPointerUp(e: PointerEvent): void
    onMouseDown(e: MouseEvent): void
    onMouseUp(e: MouseEvent): void
    kind: string
    pointerLocked: boolean
  }
  return { ...rig, h }
}

// Real press: pointerdown then the compatibility mousedown (both, same button).
function press(h: ReturnType<typeof pointerRig>['h'], button: number, buttons: number): void {
  h.onPointerDown(ev({ button, buttons }))
  h.onMouseDown(ev({ button, buttons }))
}

test('REGRESSION (0.4.1 field log): a locked move reporting buttons=0 does not end the drag', () => {
  // Recorded in the shipped 0.4.1 build with a real mouse:
  //   pointerdown buttons=1 → pointerlockchange LOCK → pointermove buttons=0 LOCK
  // Chromium's raw-input (unadjustedMovement) moves carry no button state.
  const sens = (0.2 * Math.PI) / 180
  for (const [button, mask, kind] of [
    [2, 2, 'look'],
    [0, 1, 'lmb'],
  ] as const) {
    const { h, pose, camera } = pointerRig()
    press(h, button, mask)
    h.pointerLocked = true
    h.onPointerMove(ev({ buttons: 0, movementX: 10, movementY: -5, coalesced: [{ movementX: 10, movementY: -5 }] }))
    assert.equal(h.kind, kind, `still dragging (${kind})`)
    if (kind === 'look') {
      assert.ok(Math.abs(pose.yaw - -10 * sens) < EPS, 'the locked move was applied as look')
    } else {
      assert.ok(camera.position.z < 3, 'drag up moved the camera forward (-Z)')
    }
    // ...and the button is only released by a real release event.
    h.onPointerUp(ev({ button, buttons: 0 }))
    h.onMouseUp(ev({ button, buttons: 0 }))
    assert.equal(h.kind, 'none')
  }
})

test('a second drag after release works the same as the first', () => {
  const { h, pose } = pointerRig()
  for (let i = 0; i < 2; i++) {
    press(h, 2, 2)
    h.pointerLocked = true
    h.onPointerMove(ev({ buttons: 0, movementX: 10 }))
    assert.equal(h.kind, 'look', `drag ${i + 1} active`)
    h.onPointerUp(ev({ button: 2, buttons: 0 }))
    h.onMouseUp(ev({ button: 2, buttons: 0 }))
    h.pointerLocked = false
    assert.equal(h.kind, 'none')
  }
  assert.ok(pose.yaw < 0, 'both drags turned the view')
})

test('LMB+RMB chord (second press arrives as mousedown only) → world pan and back', () => {
  const { h } = pointerRig()
  press(h, 2, 2)
  assert.equal(h.kind, 'look')
  h.onMouseDown(ev({ button: 0, buttons: 3 })) // no pointerdown for a chord
  assert.equal(h.kind, 'panWorld')
  h.onMouseUp(ev({ button: 0, buttons: 2 })) // LMB released mid-drag — no pointerup
  assert.equal(h.kind, 'look')
  h.onPointerUp(ev({ button: 2, buttons: 0 }))
  h.onMouseUp(ev({ button: 2, buttons: 0 }))
  assert.equal(h.kind, 'none')
})

test('releasing the first button of a chord falls back to the one still held', () => {
  const { h } = pointerRig()
  press(h, 0, 1)
  assert.equal(h.kind, 'lmb')
  h.onMouseDown(ev({ button: 2, buttons: 3 }))
  assert.equal(h.kind, 'panWorld')
  h.onMouseUp(ev({ button: 0, buttons: 2 })) // LMB (the first) released
  assert.equal(h.kind, 'look')
})

test('a release outside the canvas (window mouseup) ends the drag', () => {
  const { h } = pointerRig()
  press(h, 2, 2)
  h.onMouseUp(ev({ button: 2, buttons: 0 }))
  assert.equal(h.kind, 'none')
})

test('locked look counts coalesced movement once (no double count)', () => {
  const sens = (0.2 * Math.PI) / 180
  for (const coalesced of [
    [{ movementX: 10, movementY: 0 }], // a copy of the dispatched event
    [{ movementX: 4, movementY: 0 }, { movementX: 6, movementY: 0 }],
    [], // no coalesced list → use the event itself
  ]) {
    const { h, pose } = pointerRig()
    press(h, 2, 2)
    h.pointerLocked = true
    h.onPointerMove(ev({ buttons: 0, movementX: 10, coalesced }))
    assert.ok(Math.abs(pose.yaw - -10 * sens) < EPS, `yaw ${pose.yaw} for ${coalesced.length} coalesced`)
  }
})

test('an inactive controller never touches the camera', () => {
  const { ctrl, looks } = makeRig(0, 0)
  ctrl.active = false
  ctrl.update(1 / 60)
  assert.equal(looks.length, 0)
})

// ---- 0.5.0: the object transform gizmo owns an LMB press that lands on it ----

test('an LMB press over the transform gizmo starts no traverse drag', () => {
  const rig = pointerRig()
  let overGizmo = true
  ;(rig.ctrl as unknown as { hooks: { blockPointer?: () => boolean } }).hooks.blockPointer = () => overGizmo
  const start = { ...rig.camera.position }

  press(rig.h, 0, 1)
  assert.equal(rig.h.kind, 'none', 'no drag while the gizmo has the press')
  rig.h.onPointerMove(ev({ buttons: 1, clientX: 40, clientY: -30 }))
  assert.deepEqual(rig.camera.position, start, 'the camera did not move')
  rig.h.onPointerUp(ev({ button: 0, buttons: 0 }))
  rig.h.onMouseUp(ev({ button: 0, buttons: 0 }))

  // RMB look is never blocked — the gizmo only reacts to the left button.
  press(rig.h, 2, 2)
  assert.equal(rig.h.kind, 'look')
  rig.h.onPointerUp(ev({ button: 2, buttons: 0 }))
  rig.h.onMouseUp(ev({ button: 2, buttons: 0 }))

  // Away from the gizmo the left button drives Traverse as before.
  overGizmo = false
  press(rig.h, 0, 1)
  assert.equal(rig.h.kind, 'lmb')
})
