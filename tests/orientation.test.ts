import { test } from 'node:test'
import assert from 'node:assert'
import * as THREE from 'three'
import { OrientationController } from '../src/renderer/viewer/orientation'

function assertQuatNear(actual: THREE.Quaternion, expected: THREE.Quaternion, message: string) {
  const angle = 2 * Math.acos(Math.min(1, Math.abs(actual.dot(expected))))
  assert.ok(angle < 1e-6, message + ': angle delta ' + angle)
}

test('identity by default', () => {
  const c = new OrientationController()
  assertQuatNear(c.quaternion, new THREE.Quaternion(), 'default should be identity')
})

test('four X+ steps return to identity', () => {
  const c = new OrientationController()
  for (let i = 0; i < 4; i++) c.applyAxisStep('x', 1)
  assertQuatNear(c.quaternion, new THREE.Quaternion(), '4x X+ should be identity')
})

test('four Y- steps return to identity', () => {
  const c = new OrientationController()
  for (let i = 0; i < 4; i++) c.applyAxisStep('y', -1)
  assertQuatNear(c.quaternion, new THREE.Quaternion(), '4x Y- should be identity')
})

test('z-up preset maps +Z to +Y', () => {
  const c = new OrientationController()
  c.setPreset('z-up')
  const up = new THREE.Vector3(0, 0, 1).applyQuaternion(c.quaternion)
  assert.ok(up.distanceTo(new THREE.Vector3(0, 1, 0)) < 1e-6, '+Z should map to +Y, got ' + up.toArray())
})

test('z-down preset maps -Z to +Y', () => {
  const c = new OrientationController()
  c.setPreset('z-down')
  const up = new THREE.Vector3(0, 0, -1).applyQuaternion(c.quaternion)
  assert.ok(up.distanceTo(new THREE.Vector3(0, 1, 0)) < 1e-6, '-Z should map to +Y, got ' + up.toArray())
})

test('x-up preset maps +X to +Y', () => {
  const c = new OrientationController()
  c.setPreset('x-up')
  const up = new THREE.Vector3(1, 0, 0).applyQuaternion(c.quaternion)
  assert.ok(up.distanceTo(new THREE.Vector3(0, 1, 0)) < 1e-6, '+X should map to +Y, got ' + up.toArray())
})

test('steps compose after a preset and reset returns to identity', () => {
  const c = new OrientationController()
  c.setPreset('z-up')
  c.applyAxisStep('y', 1)
  c.applyAxisStep('z', -1)
  c.reset()
  assertQuatNear(c.quaternion, new THREE.Quaternion(), 'after reset should be identity')
})

test('preset reapplies deterministically', () => {
  const c = new OrientationController()
  c.setPreset('z-up')
  const first = c.quaternion.clone()
  c.reset()
  c.setPreset('z-up')
  assertQuatNear(c.quaternion, first, 'preset should be deterministic')
})

test('upMapping describes the current convention', () => {
  const c = new OrientationController()
  assert.strictEqual(c.upMapping, 'up: +Y → +Y')
  c.setPreset('z-up')
  assert.strictEqual(c.upMapping, 'up: +Z → +Y')
  c.setPreset('z-down')
  assert.strictEqual(c.upMapping, 'up: -Z → +Y')
  c.setPreset('x-up')
  assert.strictEqual(c.upMapping, 'up: +X → +Y')
})
