import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseOff } from '../src/renderer/viewer/loaders/niche'
import { LoadError } from '../src/renderer/app/formats/loadErrors'

const OFF_CUBE = [
  'OFF',
  '# simple tetrahedron',
  '4 4 6',
  '0 0 0',
  '1 0 0',
  '0 1 0',
  '0 0 1',
  '4 0 1 2 3',
  '3 0 1 2',
  '3 1 2 3',
  '3 0 2 3',
  '3 0 1 3',
].join('\n')

test('parseOff builds indexed geometry with normals', () => {
  const geo = parseOff(OFF_CUBE)
  assert.equal(geo.getAttribute('position').count, 4)
  assert.ok(geo.index)
  // First face is a quad (4 vertices) -> 2 triangles; 3 triangle faces -> 3
  assert.equal(geo.index.count, 2 * 3 + 3 * 3)
})

test('parseOff rejects non-OFF content with sniff-mismatch', () => {
  assert.throws(
    () => parseOff('not an off file'),
    (err: unknown) => err instanceof LoadError && err.code === 'sniff-mismatch'
  )
})
