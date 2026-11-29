// NAV-1: NavigationManager arbitration (src/renderer/viewer/controls/
// NavigationController.ts). Fake controls + a no-op traverse mode prove the
// seam's contract:
//   - while Traverse is active, `controls.update()` is never called by the
//     manager (Traverse owns the camera);
//   - switching back to Orbit reproduces the pre-switch pose (view direction);
//   - damping is flushed on every orbit->traverse switch (enableDamping
//     toggles false->true around a single update()).

import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  NavigationManager,
  OrbitMode,
  type NavContext,
  type NavigationMode,
  type OrbitControlsShim,
} from '../src/renderer/viewer/controls/NavigationController'

const EPS = 1e-9
function approx(a: number, b: number, eps = 1e-6): void {
  assert.ok(Math.abs(a - b) < eps, `expected ${a} ≈ ${b}`)
}

/** A recording stand-in for OrbitControls. */
function fakeControls(position: [number, number, number], target: [number, number, number]) {
  const rec = { updateCalls: 0, dampingFlushes: 0, enabledHistory: [true] as boolean[] }
  const state = {
    position: { x: position[0], y: position[1], z: position[2] },
    target: { x: target[0], y: target[1], z: target[2] },
    enabled: true,
    enableDamping: true,
    minDistance: 1,
    maxDistance: 100,
  }

  const controls: OrbitControlsShim = {
    get enabled() {
      return state.enabled
    },
    set enabled(v: boolean) {
      state.enabled = v
      rec.enabledHistory.push(v)
    },
    get enableDamping() {
      return state.enableDamping
    },
    set enableDamping(v: boolean) {
      state.enableDamping = v
    },
    get target() {
      return state.target
    },
    get minDistance() {
      return state.minDistance
    },
    set minDistance(v: number) {
      state.minDistance = v
    },
    get maxDistance() {
      return state.maxDistance
    },
    set maxDistance(v: number) {
      state.maxDistance = v
    },
    update(): void {
      rec.updateCalls++
      if (state.enableDamping === false) rec.dampingFlushes++
    },
  }
  return { controls, rec }
}

/** A traverse mode that never touches the controls (proves the seam). */
class FakeTraverse implements NavigationMode {
  readonly name = 'traverse'
  constructor(private readonly pose: { yaw: number; pitch: number }) {}
  enable(): void {}
  disable(): void {}
  update(): void {
    // Intentionally does not call controls.update() — the whole point.
    void this.pose
  }
}

function makeCtx(position: [number, number, number], target: [number, number, number]) {
  const { controls, rec } = fakeControls(position, target)
  const ctx: NavContext = {
    camera: { position: { x: position[0], y: position[1], z: position[2] }, lookAt() {} },
    controls,
    traversePose: { yaw: 0, pitch: 0 },
  }
  return { ctx, controls, rec }
}

// ---- basic routing ----------------------------------------------------------

test('while Traverse is active the manager never calls controls.update()', () => {
  const { ctx, controls, rec } = makeCtx([0, 0, 10], [0, 0, 0])
  void controls
  const mgr = new NavigationManager([new OrbitMode(), new FakeTraverse(ctx.traversePose)], ctx)
  assert.equal(mgr.activeName, 'orbit')
  const before = rec.updateCalls
  mgr.update(1 / 60) // one frame in orbit
  assert.equal(rec.updateCalls, before + 1) // orbit frame → update

  mgr.setNavigationMode('traverse')
  const afterSwitch = rec.updateCalls
  mgr.update(1 / 60)
  mgr.update(1 / 60)
  assert.equal(rec.updateCalls, afterSwitch) // traverse frames never call update()
})

// ---- damping flush on orbit->traverse --------------------------------------

test('switching to Traverse flushes damping (enableDamping toggles around an update)', () => {
  const { ctx, rec } = makeCtx([3, 2, 5], [0, 0, 0])
  const mgr = new NavigationManager([new OrbitMode(), new FakeTraverse(ctx.traversePose)], ctx)
  const flushesBefore = rec.dampingFlushes
  mgr.setNavigationMode('traverse')
  assert.equal(rec.dampingFlushes, flushesBefore + 1)
  assert.equal(ctx.controls.enableDamping, true) // restored to the app's value
})

// ---- pose restore on traverse->orbit ---------------------------------------

test('returning to Orbit reproduces the pre-switch view direction', () => {
  // Camera at (0,0,10) looking at origin: a clean, well-defined direction.
  const { ctx, rec } = makeCtx([0, 0, 10], [0, 0, 0])
  const mgr = new NavigationManager([new OrbitMode(), new FakeTraverse(ctx.traversePose)], ctx)
  mgr.setNavigationMode('traverse')

  // Simulate the traverse mode flying the camera while keeping the heading.
  ctx.camera.position.x = 4
  ctx.camera.position.y = 4
  ctx.camera.position.z = 10

  mgr.setNavigationMode('orbit')
  // The orbit target must sit on the view ray from the new position, so the
  // direction (position -> target) is unchanged: it still points at (4,4,0).
  const dx = ctx.controls.target.x - ctx.camera.position.x
  const dy = ctx.controls.target.y - ctx.camera.position.y
  const dz = ctx.controls.target.z - ctx.camera.position.z
  const len = Math.hypot(dx, dy, dz)
  approx(dx / len, 0)
  approx(dy / len, 0)
  approx(dz / len, -1)
  // And the orbit was re-enabled.
  assert.equal(ctx.controls.enabled, true)
  void rec
})

// ---- enabled gating ---------------------------------------------------------

test('traverse disables the OrbitControls handlers; orbit re-enables them', () => {
  const { ctx, rec } = makeCtx([0, 0, 10], [0, 0, 0])
  const mgr = new NavigationManager([new OrbitMode(), new FakeTraverse(ctx.traversePose)], ctx)
  mgr.setNavigationMode('traverse')
  assert.equal(ctx.controls.enabled, false)
  mgr.setNavigationMode('orbit')
  assert.equal(ctx.controls.enabled, true)
  void rec
})

// ---- no-op switching --------------------------------------------------------

test('setting the already-active mode is a no-op', () => {
  const { ctx, rec } = makeCtx([0, 0, 10], [0, 0, 0])
  const mgr = new NavigationManager([new OrbitMode(), new FakeTraverse(ctx.traversePose)], ctx)
  const calls = rec.updateCalls
  mgr.setNavigationMode('orbit')
  assert.equal(mgr.activeName, 'orbit')
  assert.equal(rec.updateCalls, calls)
})

test('an unknown mode name is ignored', () => {
  const { ctx } = makeCtx([0, 0, 10], [0, 0, 0])
  const mgr = new NavigationManager([new OrbitMode(), new FakeTraverse(ctx.traversePose)], ctx)
  mgr.setNavigationMode('nonsense')
  assert.equal(mgr.activeName, 'orbit')
})

// ---- regression pins (ViewerApp integration) -------------------------------

test('while Orbit is active the manager leaves control settings untouched', () => {
  const { ctx, rec } = makeCtx([3, 2, 5], [0, 0, 0])
  const mgr = new NavigationManager([new OrbitMode(), new FakeTraverse(ctx.traversePose)], ctx)
  // Construction + steady orbit: settings are never written.
  assert.equal(ctx.controls.enableDamping, true)
  assert.equal(ctx.controls.enabled, true)
  assert.equal(ctx.controls.minDistance, 1)
  assert.equal(ctx.controls.maxDistance, 100)
  // Exactly one controls.update() per orbit frame — the same cadence three's
  // rAF loop uses today, so autoRotate and damping advance unchanged.
  const calls = rec.updateCalls
  mgr.update(1 / 60)
  mgr.update(1 / 60)
  assert.equal(rec.updateCalls, calls + 2)
  // A full traverse round-trip ends with the orbit settings pristine.
  mgr.setNavigationMode('traverse')
  mgr.setNavigationMode('orbit')
  assert.equal(ctx.controls.enableDamping, true)
  assert.equal(ctx.controls.enabled, true)
  assert.equal(ctx.controls.minDistance, 1)
  assert.equal(ctx.controls.maxDistance, 100)
})
