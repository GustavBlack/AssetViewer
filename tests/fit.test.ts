// Pure camera-fit math for 0.3.3 framing/distance fixes.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  measureBox,
  fitDistance,
  computeCameraLimits,
  frameCamera,
} from '../src/renderer/viewer/fit'

test('measureBox: unit cube', () => {
  const m = measureBox({ x: -0.5, y: -0.5, z: -0.5 }, { x: 0.5, y: 0.5, z: 0.5 })
  assert.equal(m.maxDim, 1)
  assert.ok(Math.abs(m.halfDiagonal - Math.sqrt(3) / 2) < 1e-12)
})

test('measureBox: flat plane has correct maxDim', () => {
  const m = measureBox({ x: -10, y: 0, z: -10 }, { x: 10, y: 0, z: 10 })
  assert.equal(m.maxDim, 20)
  assert.ok(Math.abs(m.halfDiagonal - Math.sqrt(400 + 400) / 2) < 1e-12)
})

test('fitDistance: vertical FOV dominates for portrait aspect', () => {
  // aspect < 1 → horizontal FOV is narrower → horizontal distance larger.
  const portrait = fitDistance(1, 45, 0.5, 1)
  const square = fitDistance(1, 45, 1, 1)
  assert.ok(portrait > square)
})

test('fitDistance: portrait windows need horizontal-FOV distance (the old bug)', () => {
  // Narrow window: old code used vertical FOV only, so a portrait-framed
  // model clipped left/right. Horizontal FOV is narrower here and must win.
  const portrait = fitDistance(10, 45, 0.5, 1)
  const verticalOnly = 10 / Math.tan((45 * Math.PI) / 360)
  assert.ok(portrait > verticalOnly, `portrait=${portrait} must exceed vertical-only=${verticalOnly}`)
})

test('fitDistance: padding scales distance linearly', () => {
  const d1 = fitDistance(1, 45, 1, 1)
  const d2 = fitDistance(1, 45, 1, 2)
  assert.ok(Math.abs(d2 - d1 * 2) < 1e-9)
})

test('fitDistance: degenerate input falls back to sane default', () => {
  assert.equal(fitDistance(0, 45, 1, 1), 10)
  assert.equal(fitDistance(NaN, 45, 1, 1), 10)
})

test('computeCameraLimits: huge asset gets a huge ceiling (user complaint #1)', () => {
  const tiny = computeCameraLimits(0.01)
  const huge = computeCameraLimits(5000)
  assert.equal(huge.maxDistance, 100000) // r*20, not fixed 200
  assert.ok(tiny.maxDistance < 1)
  assert.ok(huge.far > huge.maxDistance * 10, 'far plane must exceed zoom ceiling')
  assert.ok(tiny.near > 0 && tiny.near <= tiny.minDistance)
})

test('computeCameraLimits: clamp caps applied', () => {
  const limits = computeCameraLimits(1e-6)
  assert.ok(limits.near >= 1e-4) // floor from Math.max(r/1000, 1e-4)
  assert.ok(limits.minDistance >= 1e-3)
})

test('frameCamera: preserves viewing direction (user complaint #2)', () => {
  // Camera sits +X of target; framing must keep it +X, not teleport to a
  // fixed (0.5, 0.3, 1) offset.
  const target = { x: 0, y: 0, z: 0 }
  const out = frameCamera({
    radius: Math.sqrt(3) / 2, // unit-cube half diagonal
    target,
    cameraPosition: { x: 42, y: 0, z: 0 },
    fovYDegrees: 45,
    aspect: 1.6,
    padding: 1,
  })
  const dir = { x: out.position.x - target.x, y: out.position.y - target.y, z: out.position.z - target.z }
  assert.ok(dir.x > 0)
  assert.ok(Math.abs(dir.y) < 1e-9)
  assert.ok(Math.abs(dir.z) < 1e-9)
  // Distance matches fitDistance exactly.
  const expected = fitDistance(Math.sqrt(3) / 2, 45, 1.6, 1)
  assert.ok(Math.abs(Math.hypot(dir.x, dir.y, dir.z) - expected) < 1e-9)
})

test('frameCamera: degenerate direction falls back to classic 3/4 view', () => {
  const out = frameCamera({
    radius: 1,
    target: { x: 5, y: 5, z: 5 },
    cameraPosition: { x: 5, y: 5, z: 5 }, // zero-length direction
    fovYDegrees: 45,
    aspect: 1.6,
  })
  const dir = { x: out.position.x - 5, y: out.position.y - 5, z: out.position.z - 5 }
  // ratio 0.5 : 0.35 : 1.0
  assert.ok(Math.abs(dir.x / dir.z - 0.5) < 1e-9)
  assert.ok(Math.abs(dir.y / dir.z - 0.35) < 1e-9)
})

test('frameCamera: works off-center (target not at origin)', () => {
  const target = { x: -100, y: 2000, z: 3 }
  const out = frameCamera({
    radius: 2,
    target,
    cameraPosition: { x: -90, y: 2000, z: 3 },
    fovYDegrees: 45,
    aspect: 1.6,
  })
  const d = Math.hypot(out.position.x - target.x, out.position.y - target.y, out.position.z - target.z)
  const expected = fitDistance(2, 45, 1.6, 1.15)
  assert.ok(Math.abs(d - expected) < 1e-9)
})
