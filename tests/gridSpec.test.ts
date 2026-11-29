// 0.6.0: the ground grid's extent (src/renderer/viewer/gridSpec.ts).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  GRID_BASE_CELL,
  GRID_CELLS_MAX,
  GRID_CELLS_MIN,
  GRID_SCALE_MAX,
  GRID_SCALE_MIN,
  gridSpec,
  gridUnit,
} from '../src/renderer/viewer/gridSpec'

function approx(a: number, b: number): void {
  assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)), `expected ${a} ≈ ${b}`)
}

test('the defaults reproduce the plate the app drew before 0.6.0', () => {
  // THREE.GridHelper(20, 40): 20 units across, 40 cells of 0.5.
  for (const radius of [null, undefined, 1, 3, 5]) {
    const spec = gridSpec(40, 1, radius)
    assert.equal(spec.divisions, 40)
    approx(spec.cell, 0.5)
    approx(spec.size, 20)
    assert.equal(spec.unit, 1)
  }
  assert.equal(GRID_BASE_CELL, 0.5)
})

test('world size = cells x cell, cell = 0.5 x scale x unit', () => {
  const spec = gridSpec(12, 2.5, 3)
  assert.equal(spec.divisions, 12)
  approx(spec.cell, 1.25)
  approx(spec.size, 15)
  const big = gridSpec(40, 1, 50)
  assert.equal(big.unit, 10)
  approx(big.cell, 5)
  approx(big.size, 200)
})

test('the unit is a power of ten that follows the scene radius', () => {
  assert.equal(gridUnit(0.7), 1)
  assert.equal(gridUnit(6.99), 1)
  assert.equal(gridUnit(7), 10)
  assert.equal(gridUnit(69), 10)
  assert.equal(gridUnit(70), 100)
  approx(gridUnit(0.69), 0.1)
  approx(gridUnit(0.07), 0.1)
  approx(gridUnit(0.05), 0.01)
  approx(gridUnit(0.0007), 0.001)
})

test('at the defaults the plate is 1.4x to 14x the asset diameter at any size', () => {
  for (const radius of [0.0003, 0.004, 0.05, 0.69, 0.7, 2, 6.9, 7, 45, 300, 12000]) {
    const ratio = gridSpec(40, 1, radius).size / (2 * radius)
    assert.ok(ratio > 1.4 && ratio <= 14.3, `radius ${radius}: plate is ${ratio.toFixed(2)}x the diameter`)
  }
})

test('no scene, or a degenerate radius, means unit 1', () => {
  for (const radius of [null, undefined, 0, -3, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(gridUnit(radius), 1)
  }
})

test('inputs are clamped to the field ranges and rounded', () => {
  assert.equal(gridSpec(0, 1).divisions, GRID_CELLS_MIN)
  assert.equal(gridSpec(1e6, 1).divisions, GRID_CELLS_MAX)
  assert.equal(gridSpec(7.6, 1).divisions, 8)
  approx(gridSpec(40, 0).cell, 0.5)
  approx(gridSpec(40, 1e9).cell, GRID_BASE_CELL * GRID_SCALE_MAX)
  approx(gridSpec(40, 0.001).cell, GRID_BASE_CELL * GRID_SCALE_MIN)
  assert.equal(gridSpec(Number.NaN, Number.NaN).divisions, 40)
})
