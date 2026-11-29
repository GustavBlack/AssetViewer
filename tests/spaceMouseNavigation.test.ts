// 0.6.0: SpaceMouse capture end to end, without a browser:
//   - the camera handoffs orbit → spacemouse → orbit and traverse → spacemouse
//     → traverse, in tests/cameraHandoff.test.ts style (plain numbers);
//   - one owner of the camera per frame;
//   - the device controller with a fake `navigator.hid`: the structural gate,
//     device selection, capture / release, and the state the HUD shows.

import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  NavigationManager,
  OrbitMode,
  traverseForward,
  type NavContext,
  type NavigationMode,
  type OrbitControlsShim,
  type V3,
} from '../src/renderer/viewer/controls/NavigationController'
import {
  SpaceMouseController,
  SpaceMouseMode,
  type HidConnectionEventLike,
  type HidDeviceLike,
  type HidInputReportEventLike,
  type HidLike,
} from '../src/renderer/viewer/controls/spaceMouseController'
import { SPACEMOUSE_CONFIG, zeroInput, type NavInput } from '../src/renderer/viewer/controls/spaceMouseMath'
import type { HidCollectionLike } from '../src/renderer/viewer/controls/spaceMouseReport'
import { BUTTON_FIT } from '../src/renderer/viewer/controls/spaceMouseReport'
import {
  C631_COLLECTIONS,
  MOUSE_COLLECTIONS,
  axesReport,
  buttonsReport,
} from './helpers/spaceMouseFixtures'

const EPS = 1e-9
function approx(a: number, b: number, eps = EPS): void {
  assert.ok(Math.abs(a - b) < eps, `expected ${a} ≈ ${b} (eps ${eps})`)
}

// ===== A scene of plain numbers ==============================================

interface Rig {
  ctx: NavContext
  manager: NavigationManager
  mode: SpaceMouseMode
  traverse: FakeTraverse
  rec: { updateCalls: number; dampingFlushes: number }
  /** Unit view direction the camera was last pointed along. */
  viewDirection(): V3
}

/** A traverse mode that only records; the pose bridge is what matters. */
class FakeTraverse implements NavigationMode {
  readonly name = 'traverse'
  enabled = 0
  disabled = 0
  updates = 0
  enable(): void {
    this.enabled++
  }
  disable(): void {
    this.disabled++
  }
  update(): void {
    this.updates++
  }
}

function makeRig(position: [number, number, number], target: [number, number, number], pivot: V3 | null = null): Rig {
  const rec = { updateCalls: 0, dampingFlushes: 0 }
  const camera = {
    position: { x: position[0], y: position[1], z: position[2] },
    looked: { x: target[0], y: target[1], z: target[2] },
    lookAt(x: number, y: number, z: number) {
      this.looked = { x, y, z }
    },
  }
  const controlState = {
    enabled: true,
    enableDamping: true,
    target: { x: target[0], y: target[1], z: target[2] },
    minDistance: 0.1,
    maxDistance: 1000,
  }
  const controls: OrbitControlsShim = {
    get enabled() {
      return controlState.enabled
    },
    set enabled(v) {
      controlState.enabled = v
    },
    get enableDamping() {
      return controlState.enableDamping
    },
    set enableDamping(v) {
      controlState.enableDamping = v
    },
    get target() {
      return controlState.target
    },
    minDistance: controlState.minDistance,
    maxDistance: controlState.maxDistance,
    // Like OrbitControls: update() points the camera at the target.
    update() {
      rec.updateCalls++
      if (!controlState.enableDamping) rec.dampingFlushes++
      camera.lookAt(controlState.target.x, controlState.target.y, controlState.target.z)
    },
  }
  const ctx: NavContext = {
    camera,
    controls,
    traversePose: { yaw: 0, pitch: 0 },
    bounds: { center: { x: 0, y: 0, z: 0 }, radius: 2 },
  }
  const mode = new SpaceMouseMode({ flySpeed: () => 3, pickPivot: () => pivot })
  const traverse = new FakeTraverse()
  const manager = new NavigationManager([new OrbitMode(), traverse, mode], ctx)
  return {
    ctx,
    manager,
    mode,
    traverse,
    rec,
    viewDirection() {
      const p = camera.position
      const d = { x: camera.looked.x - p.x, y: camera.looked.y - p.y, z: camera.looked.z - p.z }
      const len = Math.hypot(d.x, d.y, d.z)
      return { x: d.x / len, y: d.y / len, z: d.z / len }
    },
  }
}

const input = (partial: Partial<NavInput>): NavInput => ({ ...zeroInput(), ...partial })
const copy = (v: V3): V3 => ({ x: v.x, y: v.y, z: v.z })

function assertSameVector(a: V3, b: V3, what: string, eps = EPS): void {
  // `<=`, so eps = 0 asserts bit-for-bit equality.
  assert.ok(Math.abs(a.x - b.x) <= eps && Math.abs(a.y - b.y) <= eps && Math.abs(a.z - b.z) <= eps, `${what}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`)
}

/** The orbit view as the camera would be pointed by OrbitControls. */
function orbitDirection(rig: Rig): V3 {
  const p = rig.ctx.camera.position
  const t = rig.ctx.controls.target
  const d = { x: t.x - p.x, y: t.y - p.y, z: t.z - p.z }
  const len = Math.hypot(d.x, d.y, d.z)
  return { x: d.x / len, y: d.y / len, z: d.z / len }
}

// ===== orbit → spacemouse → orbit ============================================

test('capture from Orbit does not move or turn the camera', () => {
  const rig = makeRig([3, 2, 5], [1, 0, 0])
  const position = copy(rig.ctx.camera.position)
  const direction = orbitDirection(rig)

  assert.equal(rig.manager.capture('spacemouse'), true)
  assert.equal(rig.manager.activeName, 'spacemouse')
  assert.equal(rig.manager.baseName, 'orbit')
  assert.equal(rig.manager.capturing, true)
  assert.equal(rig.mode.behaviour, 'orbit')
  assertSameVector(rig.ctx.camera.position, position, 'position', 0)
  assertSameVector(rig.viewDirection(), direction, 'view direction')

  // Idle frames with the cap at rest change nothing.
  for (let i = 0; i < 30; i++) rig.manager.update(1 / 60)
  assertSameVector(rig.ctx.camera.position, position, 'position after idle frames', 0)
  assertSameVector(rig.viewDirection(), direction, 'direction after idle frames')
})

test('release to Orbit keeps position and view direction; the target lies on the view ray', () => {
  const rig = makeRig([3, 2, 5], [1, 0, 0], { x: 0.5, y: 0.2, z: -0.3 })
  rig.manager.capture('spacemouse')
  rig.mode.setInput(input({ yaw: 0.8, pitch: -0.4, right: 0.5, forward: 0.3 }))
  for (let i = 0; i < 45; i++) rig.manager.update(1 / 60)

  const position = copy(rig.ctx.camera.position)
  const direction = rig.viewDirection()
  assert.equal(rig.manager.release(), true)
  assert.equal(rig.manager.activeName, 'orbit')
  assert.equal(rig.manager.capturing, false)
  assertSameVector(rig.ctx.camera.position, position, 'position', 0)
  assertSameVector(orbitDirection(rig), direction, 'orbit view = the view the SpaceMouse left')
  assertSameVector(rig.viewDirection(), direction, 'after the reseating update()')
  // Orbit's next frame leaves it there too.
  rig.manager.update(1 / 60)
  assertSameVector(rig.ctx.camera.position, position, 'position after an orbit frame', 0)
  assertSameVector(rig.viewDirection(), direction, 'direction after an orbit frame')
  assert.equal(rig.ctx.captureOrigin, null)
  assert.equal(rig.ctx.capturePivot, null)
})

test('orbit → spacemouse → orbit, ten times with motion in between: never a jump', () => {
  const rig = makeRig([3, 2, 5], [1, 0, 0], { x: 0.2, y: 0.4, z: 0.1 })
  const moves = [
    input({ yaw: 1 }),
    input({ pitch: 0.6 }),
    input({ right: -0.7, up: 0.3 }),
    input({ forward: 0.9 }),
    input({ yaw: -0.5, pitch: -0.5, forward: -0.4 }),
  ]
  for (let cycle = 0; cycle < 10; cycle++) {
    let position = copy(rig.ctx.camera.position)
    let direction = orbitDirection(rig)
    rig.manager.capture('spacemouse')
    assertSameVector(rig.ctx.camera.position, position, `cycle ${cycle}: capture position`, 0)
    assertSameVector(rig.viewDirection(), direction, `cycle ${cycle}: capture direction`)

    rig.mode.setInput(moves[cycle % moves.length])
    for (let i = 0; i < 20; i++) rig.manager.update(1 / 60)

    position = copy(rig.ctx.camera.position)
    direction = rig.viewDirection()
    rig.manager.release()
    assertSameVector(rig.ctx.camera.position, position, `cycle ${cycle}: release position`, 0)
    assertSameVector(orbitDirection(rig), direction, `cycle ${cycle}: release direction`)
    rig.manager.update(1 / 60)
  }
})

test('the pivot is picked once as the capture starts, not per frame', () => {
  let picks = 0
  const rig = makeRig([3, 2, 5], [1, 0, 0])
  const mode = new SpaceMouseMode({
    flySpeed: () => 3,
    pickPivot: () => {
      picks++
      return { x: 0.5, y: 0.5, z: 0.5 }
    },
  })
  const manager = new NavigationManager([new OrbitMode(), new FakeTraverse(), mode], rig.ctx)
  manager.capture('spacemouse')
  mode.setInput(input({ yaw: 1 }))
  for (let i = 0; i < 120; i++) manager.update(1 / 60)
  assert.equal(picks, 1)
  assert.deepEqual(rig.ctx.capturePivot, { x: 0.5, y: 0.5, z: 0.5 })
})

test('no pick: the capture turns about the orbit target the user was using', () => {
  const rig = makeRig([3, 2, 5], [1, 0.5, -0.25])
  rig.manager.capture('spacemouse')
  assert.deepEqual(rig.ctx.capturePivot, { x: 1, y: 0.5, z: -0.25 })
  // Turning about it and coming back puts the orbit target exactly there again.
  rig.mode.setInput(input({ yaw: 1, pitch: 0.3 }))
  for (let i = 0; i < 60; i++) rig.manager.update(1 / 60)
  rig.manager.release()
  assertSameVector(rig.ctx.controls.target, { x: 1, y: 0.5, z: -0.25 }, 'orbit target', 1e-9)
})

// ===== traverse → spacemouse → traverse ======================================

test('capture from Traverse keeps the pose; release hands the same pose back', () => {
  const rig = makeRig([3, 2, 5], [1, 0, 0])
  rig.manager.setNavigationMode('traverse')
  const pose = { ...rig.ctx.traversePose }
  const position = copy(rig.ctx.camera.position)

  rig.manager.capture('spacemouse')
  assert.equal(rig.manager.baseName, 'traverse')
  assert.equal(rig.mode.behaviour, 'fly')
  assert.deepEqual(rig.ctx.traversePose, pose)
  assertSameVector(rig.ctx.camera.position, position, 'position', 0)
  assertSameVector(rig.viewDirection(), traverseForward(pose.yaw, pose.pitch), 'view direction')
  assert.equal(rig.traverse.disabled, 1)

  rig.manager.release()
  assert.equal(rig.manager.activeName, 'traverse')
  assert.deepEqual(rig.ctx.traversePose, pose)
  assertSameVector(rig.ctx.camera.position, position, 'position', 0)
  assert.equal(rig.traverse.enabled, 2)
})

test('traverse → spacemouse → traverse, ten times with flight in between: never a jump', () => {
  const rig = makeRig([3, 2, 5], [1, 0, 0])
  rig.manager.setNavigationMode('traverse')
  const moves = [input({ forward: 1 }), input({ yaw: 1 }), input({ right: 0.6, up: -0.4 }), input({ pitch: -0.8, forward: 0.5 })]
  for (let cycle = 0; cycle < 10; cycle++) {
    let pose = { ...rig.ctx.traversePose }
    let position = copy(rig.ctx.camera.position)
    rig.manager.capture('spacemouse')
    assert.deepEqual(rig.ctx.traversePose, pose, `cycle ${cycle}: pose at capture`)
    assertSameVector(rig.ctx.camera.position, position, `cycle ${cycle}: position at capture`, 0)

    rig.mode.setInput(moves[cycle % moves.length])
    for (let i = 0; i < 20; i++) rig.manager.update(1 / 60)

    pose = { ...rig.ctx.traversePose }
    position = copy(rig.ctx.camera.position)
    const direction = rig.viewDirection()
    rig.manager.release()
    assert.deepEqual(rig.ctx.traversePose, pose, `cycle ${cycle}: pose at release`)
    assertSameVector(rig.ctx.camera.position, position, `cycle ${cycle}: position at release`, 0)
    assertSameVector(traverseForward(pose.yaw, pose.pitch), direction, `cycle ${cycle}: direction at release`)
  }
})

test('fly: pushing forward moves along the view and eases in and out like Traverse', () => {
  const rig = makeRig([0, 0, 5], [0, 0, 0])
  rig.manager.setNavigationMode('traverse')
  rig.manager.capture('spacemouse')
  rig.mode.setInput(input({ forward: 1 }))
  const z: number[] = []
  for (let i = 0; i < 60; i++) {
    rig.manager.update(1 / 60)
    z.push(rig.ctx.camera.position.z)
  }
  assert.ok(z[59] < z[0], 'moved toward −Z (the view direction)')
  approx(rig.ctx.camera.position.x, 0)
  approx(rig.ctx.camera.position.y, 0)
  // Ease-in: the first step is smaller than a later one.
  assert.ok(Math.abs(z[1] - z[0]) < Math.abs(z[40] - z[39]))
  // Steady speed: what Traverse's own velocity model settles at for a 3 u/s
  // fly speed (stepVelocity at 60 fps: terminal x (1 − D·dt) = 2.5).
  approx((z[58] - z[59]) * 60, 2.5, 0.01)
  // Release the cap: it coasts to a stop, then stays.
  rig.mode.setInput(zeroInput())
  for (let i = 0; i < 240; i++) rig.manager.update(1 / 60)
  const rest = rig.ctx.camera.position.z
  for (let i = 0; i < 30; i++) rig.manager.update(1 / 60)
  assert.equal(rig.ctx.camera.position.z, rest)
})

test('fly: an input past 1 (a raised sensitivity) flies faster than Traverse, in proportion', () => {
  const steady = (forward: number): number => {
    const rig = makeRig([0, 0, 5], [0, 0, 0])
    rig.manager.setNavigationMode('traverse')
    rig.manager.capture('spacemouse')
    rig.mode.setInput(input({ forward }))
    let prev = 0
    let now = 0
    for (let i = 0; i < 60; i++) {
      prev = rig.ctx.camera.position.z
      rig.manager.update(1 / 60)
      now = rig.ctx.camera.position.z
    }
    return (prev - now) * 60
  }
  approx(steady(1), 2.5, 0.01)
  approx(steady(3), 7.5, 0.03)
  approx(steady(0.4), 1.0, 0.01)
})

// ===== one owner per frame ====================================================

test('during a capture Orbit is never updated; only the active mode moves the camera', () => {
  const rig = makeRig([3, 2, 5], [1, 0, 0])
  const before = rig.rec.updateCalls
  rig.manager.capture('spacemouse')
  // The switch flushes Orbit's damping once.
  assert.equal(rig.rec.updateCalls, before + 1)
  assert.equal(rig.rec.dampingFlushes, 1)
  assert.equal(rig.ctx.controls.enabled, false)

  rig.mode.setInput(input({ yaw: 1, forward: 0.5 }))
  for (let i = 0; i < 100; i++) rig.manager.update(1 / 60)
  assert.equal(rig.rec.updateCalls, before + 1, 'no controls.update() while the SpaceMouse owns the camera')
  assert.equal(rig.traverse.updates, 0)

  rig.manager.release()
  assert.equal(rig.rec.updateCalls, before + 2, 'one reseating update on the way back')
  assert.equal(rig.ctx.controls.enabled, true)
})

test('capture and release are idempotent; unknown modes are ignored', () => {
  const rig = makeRig([3, 2, 5], [1, 0, 0])
  assert.equal(rig.manager.release(), false)
  assert.equal(rig.manager.capture('no-such-mode'), false)
  assert.equal(rig.manager.capturing, false)
  assert.equal(rig.manager.capture('spacemouse'), true)
  assert.equal(rig.manager.capture('spacemouse'), false)
  assert.equal(rig.manager.release(), true)
  assert.equal(rig.manager.release(), false)
})

test('an explicit mode switch during a capture hands back first, then switches', () => {
  const rig = makeRig([3, 2, 5], [1, 0, 0])
  rig.manager.capture('spacemouse')
  rig.mode.setInput(input({ yaw: 1 }))
  for (let i = 0; i < 20; i++) rig.manager.update(1 / 60)
  const position = copy(rig.ctx.camera.position)
  const direction = rig.viewDirection()

  rig.manager.setNavigationMode('traverse')
  assert.equal(rig.manager.capturing, false)
  assert.equal(rig.manager.activeName, 'traverse')
  assertSameVector(rig.ctx.camera.position, position, 'position', 0)
  assertSameVector(traverseForward(rig.ctx.traversePose.yaw, rig.ctx.traversePose.pitch), direction, 'pose direction')

  // Switching to the mode it came from just ends the capture.
  rig.manager.setNavigationMode('orbit')
  rig.manager.capture('spacemouse')
  rig.manager.setNavigationMode('orbit')
  assert.equal(rig.manager.capturing, false)
  assert.equal(rig.manager.activeName, 'orbit')
})

// ===== the device controller, with a fake navigator.hid =======================

class FakeDevice implements HidDeviceLike {
  opened = false
  openCalls = 0
  closeCalls = 0
  failOpen = false
  private listeners = new Set<(event: HidInputReportEventLike) => void>()
  constructor(
    readonly vendorId: number,
    readonly productId: number,
    readonly productName: string,
    readonly collections: readonly HidCollectionLike[]
  ) {}
  async open(): Promise<void> {
    this.openCalls++
    if (this.failOpen) throw new Error('access denied')
    this.opened = true
  }
  async close(): Promise<void> {
    this.closeCalls++
    this.opened = false
  }
  addEventListener(_type: 'inputreport', listener: (event: HidInputReportEventLike) => void): void {
    this.listeners.add(listener)
  }
  removeEventListener(_type: 'inputreport', listener: (event: HidInputReportEventLike) => void): void {
    this.listeners.delete(listener)
  }
  get listenerCount(): number {
    return this.listeners.size
  }
}

class FakeHid implements HidLike {
  devices: FakeDevice[] = []
  getDevicesCalls = 0
  private listeners = new Map<string, Set<(event: HidConnectionEventLike) => void>>()
  async getDevices(): Promise<HidDeviceLike[]> {
    this.getDevicesCalls++
    return this.devices
  }
  addEventListener(type: 'connect' | 'disconnect', listener: (event: HidConnectionEventLike) => void): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set())
    this.listeners.get(type)!.add(listener)
  }
  removeEventListener(type: 'connect' | 'disconnect', listener: (event: HidConnectionEventLike) => void): void {
    this.listeners.get(type)?.delete(listener)
  }
  emit(type: 'connect' | 'disconnect', device: FakeDevice): void {
    for (const listener of this.listeners.get(type) ?? []) listener({ device })
  }
  get listenerCount(): number {
    let n = 0
    for (const set of this.listeners.values()) n += set.size
    return n
  }
}

const spaceMouse = () => new FakeDevice(0x256f, 0xc631, 'SpaceMouse Pro Wireless', C631_COLLECTIONS)
const settle = () => new Promise((resolve) => setImmediate(resolve))

function makeController(hid: FakeHid | null) {
  const log: Array<string | null> = []
  const allowed: boolean[] = []
  const controller = new SpaceMouseController(hid, {
    onStatus: (name) => log.push(name),
    allow: (enabled) => {
      allowed.push(enabled)
    },
  })
  return { controller, log, allowed }
}

test('structural gate: while disabled, navigator.hid is never touched', async () => {
  const hid = new FakeHid()
  hid.devices = [spaceMouse()]
  const { controller, allowed } = makeController(hid)
  // Sampling and capture stepping on a disabled controller do nothing.
  controller.sample(0, 1 / 60)
  assert.equal(controller.stepCapture(true, 0), null)
  await settle()
  assert.equal(hid.getDevicesCalls, 0)
  assert.equal(hid.listenerCount, 0)
  assert.equal(hid.devices[0].openCalls, 0)
  assert.deepEqual(allowed, [], 'main was never told to allow HID access')
  assert.equal(controller.wheelGuard(0), false)
})

test('enable: main is told first, then the 6DOF device — and only it — is opened', async () => {
  const hid = new FakeHid()
  const receiverMouse = new FakeDevice(0x256f, 0xc652, 'Universal Receiver', MOUSE_COLLECTIONS)
  const logitechPad = new FakeDevice(0x046d, 0xc21d, 'Logitech Gamepad F310', C631_COLLECTIONS)
  const xbox = new FakeDevice(0x045e, 0x028e, 'Xbox Controller', C631_COLLECTIONS)
  const mouse = spaceMouse()
  hid.devices = [xbox, logitechPad, receiverMouse, mouse]
  const { controller, log, allowed } = makeController(hid)

  await controller.enable()
  assert.deepEqual(allowed, [true])
  assert.equal(hid.getDevicesCalls, 1)
  assert.equal(mouse.openCalls, 1)
  assert.equal(xbox.openCalls, 0, 'a gamepad never feeds the SpaceMouse path, whatever it reports')
  assert.equal(logitechPad.openCalls, 0, 'a Logitech pad shares the vendor id but is not a listed product')
  assert.equal(receiverMouse.openCalls, 0, 'a 3Dconnexion interface that is not 6DOF is left alone')
  assert.equal(controller.deviceName, 'SpaceMouse Pro Wireless')
  assert.deepEqual(log, ['SpaceMouse Pro Wireless'])
  assert.equal(hid.listenerCount, 2, 'connect + disconnect')
})

test('no device: only the connect/disconnect listeners remain, and a later plug-in is picked up', async () => {
  const hid = new FakeHid()
  const { controller, log } = makeController(hid)
  await controller.enable()
  assert.equal(controller.deviceName, null)
  assert.equal(hid.listenerCount, 2)

  const mouse = spaceMouse()
  hid.emit('connect', mouse)
  await settle()
  assert.equal(mouse.openCalls, 1)
  assert.deepEqual(log, ['SpaceMouse Pro Wireless'])
})

test('disable: the device is closed, listeners are removed, main is told', async () => {
  const hid = new FakeHid()
  const mouse = spaceMouse()
  hid.devices = [mouse]
  const { controller, log, allowed } = makeController(hid)
  await controller.enable()
  await controller.disable()
  assert.equal(mouse.closeCalls, 1)
  assert.equal(mouse.listenerCount, 0)
  assert.equal(hid.listenerCount, 0)
  assert.deepEqual(allowed, [true, false])
  assert.deepEqual(log, ['SpaceMouse Pro Wireless', null])
  assert.equal(controller.deviceName, null)
})

test('off then on in quick succession: the device is closed, then opened again', async () => {
  const hid = new FakeHid()
  const mouse = spaceMouse()
  hid.devices = [mouse]
  const { controller, log, allowed } = makeController(hid)
  await controller.enable()

  // Neither call is awaited before the next: the Settings switch flipped twice.
  const off = controller.disable()
  const on = controller.enable()
  assert.equal(controller.enabled, true, 'the flag follows the last call at once')
  await Promise.all([off, on])

  assert.equal(mouse.closeCalls, 1)
  assert.equal(mouse.openCalls, 2)
  assert.equal(mouse.opened, true)
  assert.equal(mouse.listenerCount, 1)
  assert.equal(controller.deviceName, 'SpaceMouse Pro Wireless')
  assert.deepEqual(allowed, [true, false, true])
  assert.deepEqual(log, ['SpaceMouse Pro Wireless', null, 'SpaceMouse Pro Wireless'])
  assert.equal(hid.listenerCount, 2)

  // And on-then-off before anything ran ends closed, with nothing left behind.
  const hid2 = new FakeHid()
  const mouse2 = spaceMouse()
  hid2.devices = [mouse2]
  const second = makeController(hid2)
  const a = second.controller.enable()
  const b = second.controller.disable()
  await Promise.all([a, b])
  assert.equal(second.controller.enabled, false)
  assert.equal(mouse2.opened, false)
  assert.equal(hid2.listenerCount, 0)
  assert.equal(second.controller.deviceName, null)
  assert.deepEqual(second.allowed, [true, false])
})

test('a device that cannot be opened is skipped without an error', async () => {
  const hid = new FakeHid()
  const broken = spaceMouse()
  broken.failOpen = true
  const good = spaceMouse()
  hid.devices = [broken, good]
  const { controller } = makeController(hid)
  await controller.enable()
  assert.equal(good.openCalls, 1)
  assert.equal(controller.deviceName, 'SpaceMouse Pro Wireless')
})

test('no WebHID at all: enabling is harmless', async () => {
  const { controller, log } = makeController(null)
  await controller.enable()
  assert.equal(controller.deviceName, null)
  assert.deepEqual(log, [])
  assert.equal(controller.stepCapture(true, 0), null)
})

/** Run frames at 60 Hz from `t`, returning the capture events seen. */
function frames(controller: SpaceMouseController, t0: number, count: number, allowed = true): Array<string | null> {
  const events: Array<string | null> = []
  for (let i = 0; i < count; i++) {
    const t = t0 + i * (1000 / 60)
    controller.sample(t, 1 / 60)
    events.push(controller.stepCapture(allowed, t))
  }
  return events
}

test('HUD state: capturing is true exactly from deflection until the cap has rested', async () => {
  const hid = new FakeHid()
  hid.devices = [spaceMouse()]
  const { controller } = makeController(hid)
  await controller.enable()
  assert.equal(controller.capturing, false)

  // Noise inside the deadzone does not capture.
  controller.feed(1, axesReport([3, -4, 2, 5, -3, 1]), 0)
  assert.deepEqual(frames(controller, 0, 10).filter(Boolean), [])
  assert.equal(controller.capturing, false)

  // Deflect: capture on the next frame.
  controller.feed(1, axesReport([0, -200, 0, 0, 0, 0]), 200)
  const captureEvents = frames(controller, 200, 30)
  assert.equal(captureEvents[0], 'capture')
  assert.deepEqual(captureEvents.slice(1).filter(Boolean), [])
  assert.equal(controller.capturing, true)

  // Back to rest: stays captured through the ease-out and the rest time, then releases once.
  controller.feed(1, axesReport([0, 0, 0, 0, 0, 0]), 700)
  const releaseEvents = frames(controller, 700, 60)
  const releaseIndex = releaseEvents.indexOf('release')
  assert.ok(releaseIndex > 0)
  assert.ok(releaseIndex * (1000 / 60) >= SPACEMOUSE_CONFIG.restMs, 'not before the rest time')
  assert.deepEqual(releaseEvents.filter(Boolean), ['release'])
  assert.equal(controller.capturing, false)
})

test('a deflection produces camera-sense input, eased in', async () => {
  const hid = new FakeHid()
  hid.devices = [spaceMouse()]
  const { controller } = makeController(hid)
  await controller.enable()
  // Pushed away to full travel (the fraction of the declared ±350 the cap reaches).
  const fullCounts = Math.round(350 * SPACEMOUSE_CONFIG.fullDeflection)
  controller.feed(1, axesReport([0, -fullCounts, 0, 0, 0, 0]), 0)
  const first = controller.sample(0, 1 / 60).input.forward
  let last = first
  for (let i = 1; i < 20; i++) last = controller.sample(i * 16.7, 1 / 60).input.forward
  assert.ok(first > 0 && first < 0.5, 'eased in, not a step')
  approx(last, 1, 0.01)
})

test('sensitivity scales what the camera gets, at once, and never who has the camera', async () => {
  const hid = new FakeHid()
  hid.devices = [spaceMouse()]
  const { controller } = makeController(hid)
  await controller.enable()
  const fullCounts = Math.round(350 * SPACEMOUSE_CONFIG.fullDeflection)
  controller.feed(1, axesReport([0, -fullCounts, -fullCounts, 0, 0, 0]), 0)
  let frame = controller.sample(0, 1 / 60)
  for (let i = 1; i < 20; i++) frame = controller.sample(i * 16.7, 1 / 60)
  const base = frame.input

  // Mid-gesture, no settling: the very next frame carries the new gains.
  controller.setTuning({ speed: 2, up: 3, forward: 0.5 })
  const tuned = controller.sample(20 * 16.7, 1 / 60).input
  // (0.01: the low-pass is still closing the last fraction of a percent.)
  approx(tuned.forward, base.forward * 2 * 0.5, 0.01)
  approx(tuned.up, base.up * 2 * 3, 0.01)
  assert.deepEqual(controller.getTuning(), { speed: 2, curve: 1.5, right: 1, up: 3, forward: 0.5, turn: 1, tilt: 1 })

  // The lowest sensitivity on every axis still captures on a light push.
  const quiet = makeController(hid)
  hid.devices = [spaceMouse()]
  await quiet.controller.enable()
  quiet.controller.setTuning({ speed: 0.2, right: 0.2, up: 0.2, forward: 0.2, turn: 0.2, tilt: 0.2 })
  quiet.controller.feed(1, axesReport([0, -40, 0, 0, 0, 0]), 0)
  assert.equal(frames(quiet.controller, 0, 5)[0], 'capture')

  // Out of range clamps; the curve reshapes mid-travel and leaves full travel alone.
  controller.setTuning({ speed: 1, up: 1, forward: 1, curve: 99 })
  assert.equal(controller.getTuning().curve, 3)
})

test('the window not focused: the cap moves nothing here', async () => {
  const hid = new FakeHid()
  hid.devices = [spaceMouse()]
  const { controller } = makeController(hid)
  await controller.enable()
  controller.feed(1, axesReport([200, 0, 0, 0, 0, 100]), 0)
  assert.deepEqual(frames(controller, 0, 60, false).filter(Boolean), [])
  assert.equal(controller.capturing, false)
})

test('mouse takeover: disarmed until the cap has rested', async () => {
  const hid = new FakeHid()
  hid.devices = [spaceMouse()]
  const { controller } = makeController(hid)
  await controller.enable()
  controller.feed(1, axesReport([200, 0, 0, 0, 0, 0]), 0)
  frames(controller, 0, 5)
  assert.equal(controller.capturing, true)

  controller.disarm()
  assert.equal(controller.capturing, false)
  // Hand still on the deflected cap: no re-capture.
  assert.deepEqual(frames(controller, 100, 60).filter(Boolean), [])
  // Rest, then move again: captures.
  controller.feed(1, axesReport([0, 0, 0, 0, 0, 0]), 1200)
  frames(controller, 1200, 30)
  controller.feed(1, axesReport([200, 0, 0, 0, 0, 0]), 1800)
  assert.equal(frames(controller, 1800, 2)[0], 'capture')
})

test('unplugging mid-deflection zeroes the input and ends the capture', async () => {
  const hid = new FakeHid()
  const mouse = spaceMouse()
  hid.devices = [mouse]
  const { controller, log } = makeController(hid)
  await controller.enable()
  controller.feed(1, axesReport([0, 0, -300, 0, 0, 0]), 0)
  frames(controller, 0, 5)
  assert.equal(controller.capturing, true)

  hid.devices = []
  hid.emit('disconnect', mouse)
  await settle()
  assert.deepEqual(log, ['SpaceMouse Pro Wireless', null])
  const after = controller.sample(100, 1 / 60)
  assert.deepEqual(after.input, zeroInput())
  assert.equal(controller.stepCapture(true, 100), 'release')
  assert.equal(controller.capturing, false)
})

test('a lost "back at rest" report is treated as rest after the stale time', async () => {
  const hid = new FakeHid()
  hid.devices = [spaceMouse()]
  const { controller } = makeController(hid)
  await controller.enable()
  controller.feed(1, axesReport([250, 0, 0, 0, 0, 0]), 0)
  frames(controller, 0, 3)
  assert.equal(controller.capturing, true)
  // No further reports at all.
  const events = frames(controller, 50, 90)
  assert.ok(events.includes('release'))
  assert.deepEqual(controller.sample(5000, 1 / 60).input, zeroInput())
})

test('FIT button: one fit per press, reported on the frame after it goes down', async () => {
  const hid = new FakeHid()
  hid.devices = [spaceMouse()]
  const { controller } = makeController(hid)
  await controller.enable()
  assert.equal(controller.sample(0, 1 / 60).fit, false)
  controller.feed(3, buttonsReport([BUTTON_FIT]), 10)
  assert.equal(controller.sample(16, 1 / 60).fit, true)
  assert.equal(controller.sample(32, 1 / 60).fit, false, 'held: no repeat')
  controller.feed(3, buttonsReport([]), 40)
  assert.equal(controller.sample(48, 1 / 60).fit, false)
  controller.feed(3, buttonsReport([BUTTON_FIT, 13]), 60)
  assert.equal(controller.sample(64, 1 / 60).fit, true)
  // Other buttons alone do nothing.
  controller.feed(3, buttonsReport([1, 13, 27]), 80)
  assert.equal(controller.sample(96, 1 / 60).fit, false)
})

test('wheel guard follows the raw cap state, and is off without a device', async () => {
  const hid = new FakeHid()
  hid.devices = [spaceMouse()]
  const { controller } = makeController(hid)
  await controller.enable()
  assert.equal(controller.wheelGuard(0), false)
  // Even a deflection inside the deadzone guards: the driver emulates from raw motion.
  controller.feed(1, axesReport([0, 0, 0, 12, 0, 0]), 100)
  assert.equal(controller.wheelGuard(100), true)
  controller.feed(1, axesReport([0, 0, 0, 0, 0, 0]), 300)
  assert.equal(controller.wheelGuard(300 + SPACEMOUSE_CONFIG.wheelGuardMs - 1), true)
  assert.equal(controller.wheelGuard(300 + SPACEMOUSE_CONFIG.wheelGuardMs + 201), false)
  await controller.disable()
  assert.equal(controller.wheelGuard(0), false)
})

test('the virtual device stands in for hardware (QA)', () => {
  const { controller, log } = makeController(null)
  controller.enabled = true
  controller.attachVirtualDevice()
  assert.deepEqual(log, ['Virtual SpaceMouse'])
  controller.feed(1, axesReport([0, 0, 0, 0, 0, 300]), 0)
  assert.equal(frames(controller, 0, 2)[0], 'capture')
})
