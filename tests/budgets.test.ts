import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  checkBudget,
  checkPostLoadBudget,
  POINT_CLOUD_BUDGET,
  SPLAT_BUDGET,
  MESH_BUDGET,
  type ResourceBudget,
} from '../src/renderer/app/formats/budgets'

test('passes when nothing exceeds the budget', () => {
  const budget: ResourceBudget = { maxFileBytes: 100, maxPoints: 10 }
  assert.deepEqual(checkBudget(budget, { fileBytes: 50, headerPoints: 5 }), { ok: true })
})

test('blocks on file size over maxFileBytes', () => {
  const budget: ResourceBudget = { maxFileBytes: 100 }
  const result = checkBudget(budget, { fileBytes: 200 })
  assert.equal(result.ok, false)
  if (!result.ok) {
    assert.equal(result.tier, 'block')
    assert.equal(result.code, 'too-large')
  }
})

test('confirm tier for warnFileBytes (large but loadable)', () => {
  const budget: ResourceBudget = { warnFileBytes: 100, maxFileBytes: 1000 }
  const result = checkBudget(budget, { fileBytes: 200 })
  assert.equal(result.ok, false)
  if (!result.ok) {
    assert.equal(result.tier, 'confirm')
    assert.equal(result.code, 'too-large')
  }
})

test('blocks on header-declared points over maxPoints', () => {
  const budget: ResourceBudget = { maxPoints: 100 }
  const result = checkBudget(budget, { headerPoints: 200 })
  assert.equal(result.ok, false)
  if (!result.ok) {
    assert.equal(result.tier, 'block')
    assert.equal(result.code, 'too-many-points')
  }
})

test('blocks on header-declared triangles over maxTriangles', () => {
  const budget: ResourceBudget = { maxTriangles: 100 }
  const result = checkBudget(budget, { headerTriangles: 200 })
  assert.equal(result.ok, false)
  if (!result.ok) {
    assert.equal(result.code, 'too-many-triangles')
  }
})

test('block severity wins over warn', () => {
  const budget: ResourceBudget = { warnFileBytes: 10, maxFileBytes: 1000, maxPoints: 5 }
  const result = checkBudget(budget, { fileBytes: 50, headerPoints: 100 })
  assert.equal(result.ok, false)
  if (!result.ok) assert.equal(result.code, 'too-many-points')
})

test('category defaults: 8M points, 10M splats, 12M triangles', () => {
  assert.equal(POINT_CLOUD_BUDGET.maxPoints, 8_000_000)
  assert.equal(SPLAT_BUDGET.maxPoints, 10_000_000)
  assert.equal(MESH_BUDGET.maxTriangles, 12_000_000)
})

test('post-load check catches real geometry overruns', () => {
  const budget: ResourceBudget = { maxPoints: 100 }
  const result = checkPostLoadBudget(budget, { points: 500 })
  assert.equal(result.ok, false)
  if (!result.ok) assert.equal(result.code, 'too-many-points')
})

test('post-load check passes within budget', () => {
  const budget: ResourceBudget = { maxPoints: 100, maxTriangles: 100 }
  assert.deepEqual(checkPostLoadBudget(budget, { points: 50, triangles: 50 }), { ok: true })
})
