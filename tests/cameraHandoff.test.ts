// NAV-1: CameraHandoff pure math (src/renderer/viewer/controls/
// NavigationController.ts). Plain numbers, no DOM, no three — pitch clamping,
// view-direction preservation across orbit↔traverse, the closest-approach
// orbit pivot, and the distance-fallback ladder.

import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  TRAVERSE_PITCH_LIMIT,
  orbitToTraverse,
  traverseForward,
  traverseToOrbit,
} from '../src/renderer/viewer/controls/NavigationController'

const EPS = 1e-9

function approx(a: number, b: number, eps = EPS): void {
  assert.ok(Math.abs(a - b) < eps, `expected ${a} ≈ ${b} (eps ${eps})`)
}

// ---- orbitToTraverse: direction preservation --------------------------------

test('straight -Z view becomes yaw 0 / pitch 0 and preserves position', () => {
  const p = orbitToTraverse({ x: 0, y: 0, z: 5 }, { x: 0, y: 0, z: 0 })
  approx(p.yaw, 0)
  approx(p.pitch, 0)
  approx(p.position.x, 0)
  approx(p.position.y, 0)
  approx(p.position.z, 5)
})

test('a general orbit pose round-trips its exact view direction', () => {
  const position = { x: 3, y: 2, z: 5 }
  const target = { x: 1, y: 0, z: 0 }
  const p = orbitToTraverse(position, target)
  const fwd = traverseForward(p.yaw, p.pitch)
  const dx = target.x - position.x
  const dy = target.y - position.y
  const dz = target.z - position.z
  const len = Math.hypot(dx, dy, dz)
  approx(fwd.x, dx / len, 1e-6)
  approx(fwd.y, dy / len, 1e-6)
  approx(fwd.z, dz / len, 1e-6)
})

test('the returned position is a copy (no shared reference)', () => {
  const pos = { x: 1, y: 2, z: 3 }
  const p = orbitToTraverse(pos, { x: 0, y: 0, z: 0 })
  p.position.x = 99
  assert.equal(pos.x, 1)
})

// ---- orbitToTraverse: pitch clamp ------------------------------------------

test('a +Z-upward view clamps pitch to +89.9°', () => {
  const p = orbitToTraverse({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 })
  approx(p.pitch, TRAVERSE_PITCH_LIMIT, 1e-6)
  assert.ok(Math.abs(TRAVERSE_PITCH_LIMIT - (89.9 * Math.PI) / 180) < 1e-9)
})

test('a downward view clamps pitch to -89.9°', () => {
  const p = orbitToTraverse({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 })
  approx(p.pitch, -TRAVERSE_PITCH_LIMIT, 1e-6)
})

test('a degenerate (coincident) pose yields yaw 0 / pitch 0', () => {
  const p = orbitToTraverse({ x: 1, y: 1, z: 1 }, { x: 1, y: 1, z: 1 })
  approx(p.yaw, 0)
  approx(p.pitch, 0)
})

// ---- traverseForward: convention -------------------------------------------

test('forward at yaw 0 / pitch 0 is the three.js -Z axis', () => {
  const f = traverseForward(0, 0)
  approx(f.x, 0)
  approx(f.y, 0)
  approx(f.z, -1)
})

test('forward is unit length for an arbitrary pose', () => {
  const f = traverseForward(0.7, 0.3)
  approx(Math.hypot(f.x, f.y, f.z), 1, 1e-9)
})

// ---- traverseToOrbit: closest-approach pivot --------------------------------

test('orbit target lands at the closest approach of the ray to the bounds centre', () => {
  // Ray from (0,0,10) toward (0,0,-1); bounds centre off to the side.
  const pos = { x: 0, y: 0, z: 10 }
  const fwd = { x: 0, y: 0, z: -1 }
  const bounds = { center: { x: 5, y: 0, z: 0 }, radius: 1 }
  const out = traverseToOrbit(pos, fwd, { minDistance: 1, maxDistance: 100 }, bounds)
  // Closest point on the ray to (5,0,0) is (0,0,0) at distance 10.
  approx(out.target.x, 0)
  approx(out.target.y, 0)
  approx(out.target.z, 0)
  approx(out.distance, 10)
})

test('the pivot never retreats behind the camera (t clamped to >= 0)', () => {
  // Centre is behind the camera; the ray points the other way.
  const pos = { x: 0, y: 0, z: 0 }
  const fwd = { x: 0, y: 0, z: 1 }
  const bounds = { center: { x: 0, y: 0, z: -4 }, radius: 1 }
  const out = traverseToOrbit(pos, fwd, { minDistance: 1, maxDistance: 100 }, bounds)
  approx(out.distance, 1) // minDistance clamp of t=0
  approx(out.target.z, 1)
})

test('the pivot distance is clamped to the orbit limits', () => {
  const pos = { x: 0, y: 0, z: 0 }
  const fwd = { x: 0, y: 0, z: 1 }
  const bounds = { center: { x: 0, y: 0, z: 500 }, radius: 1 }
  const out = traverseToOrbit(pos, fwd, { minDistance: 1, maxDistance: 100 }, bounds)
  approx(out.distance, 100) // clamped down from 500
})

// ---- traverseToOrbit: distance-fallback ladder -----------------------------

test('without bounds the last orbit distance is used when finite and positive', () => {
  const pos = { x: 0, y: 0, z: 10 }
  const fwd = { x: 0, y: 0, z: -1 }
  const out = traverseToOrbit(pos, fwd, { minDistance: 1, maxDistance: 100 }, undefined, 4)
  approx(out.distance, 4)
  approx(out.target.z, 6)
})

test('a non-finite last distance falls through to the bounds radius', () => {
  const pos = { x: 0, y: 0, z: 0 }
  const fwd = { x: 0, y: 0, z: 1 }
  const bounds = { center: { x: NaN, y: NaN, z: NaN }, radius: 7 }
  const out = traverseToOrbit(pos, fwd, { minDistance: 1, maxDistance: 100 }, bounds, Infinity)
  approx(out.distance, 7)
  approx(out.target.z, 7)
})

test('the last orbit distance wins over the radius when the centre is valid', () => {
  // Valid centre → closest approach (not the last-distance or radius paths).
  const pos = { x: 0, y: 0, z: 0 }
  const fwd = { x: 0, y: 0, z: 1 }
  const bounds = { center: { x: 0, y: 0, z: 3 }, radius: 7 }
  const out = traverseToOrbit(pos, fwd, { minDistance: 1, maxDistance: 100 }, bounds, 4)
  approx(out.distance, 3) // closest approach at t=3
})

test('with nothing usable the distance is the clamped unit fallback', () => {
  const pos = { x: 0, y: 0, z: 0 }
  const fwd = { x: 0, y: 0, z: 1 }
  const out = traverseToOrbit(pos, fwd, { minDistance: 2, maxDistance: 100 })
  approx(out.distance, 2) // clamp(1, 2, 100)
  approx(out.target.z, 2)
})

test('a zero-length forward falls back to the +Z convention', () => {
  const pos = { x: 0, y: 0, z: 0 }
  const out = traverseToOrbit(pos, { x: 0, y: 0, z: 0 }, { minDistance: 1, maxDistance: 100 }, undefined, 5)
  approx(out.target.z, 5)
})
