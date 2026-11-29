import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  readLasVersion,
  lasTableToPoints,
  type LasLoadOptions,
} from '../src/renderer/viewer/loaders/las'
import { LoadError } from '../src/renderer/app/formats/loadErrors'

/** Build a minimal LAS header with a given version string at offset 24. */
function lasHeader(version: string): ArrayBuffer {
  const buf = new ArrayBuffer(64)
  const view = new DataView(buf)
  // 'LASF' signature
  view.setUint8(0, 0x4c)
  view.setUint8(1, 0x41)
  view.setUint8(2, 0x53)
  view.setUint8(3, 0x46)
  // version: ASCII major at offset 24, minor at offset 25 (LAS spec)
  view.setUint8(24, version.charCodeAt(0))
  view.setUint8(25, version.charCodeAt(2))
  return buf
}

test('readLasVersion extracts version from header', () => {
  assert.equal(readLasVersion(lasHeader('1.2')), '1.2')
  assert.equal(readLasVersion(lasHeader('1.4')), '1.4')
  assert.equal(readLasVersion(new ArrayBuffer(10)), 'unknown')
})

test('lasTableToPoints builds Points and applies classification filter', () => {
  const positions = [0, 0, 0, 1, 0, 0, 2, 0, 0, 3, 0, 0]
  const classification = [2, 2, 6, 6]
  const table = {
    schema: { fields: [{ name: 'Position' }, { name: 'Classification' }] },
    data: {
      Position: { value: positions },
      Classification: { value: classification },
    },
  }

  // No filter: all 4 points
  const all = lasTableToPoints(table as never)
  assert.equal(all.geometry.getAttribute('position').count, 4)

  // Keep classification 6 only: 2 points
  const options: LasLoadOptions = { classificationFilter: new Set([6]) }
  const filtered = lasTableToPoints(table as never, options)
  assert.equal(filtered.geometry.getAttribute('position').count, 2)
})

test('lasTableToPoints applies elevation range filter', () => {
  const positions = [0, 0, 0, 0, 0, 5, 0, 0, 10, 0, 0, 20]
  const table = {
    schema: { fields: [{ name: 'Position' }] },
    data: { Position: { value: positions } },
  }
  const options: LasLoadOptions = { elevationRange: { min: 4, max: 12 } }
  const filtered = lasTableToPoints(table as never, options)
  assert.equal(filtered.geometry.getAttribute('position').count, 2) // z=5, z=10
})

test('lasTableToPoints throws decode-failed on missing position', () => {
  const table = { schema: { fields: [] }, data: {} }
  assert.throws(
    () => lasTableToPoints(table as never),
    (err: unknown) => err instanceof LoadError && err.code === 'decode-failed'
  )
})
