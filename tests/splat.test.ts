import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  splatCountFromFileSize,
  validateSplatBuffer,
  SPLAT_RECORD_BYTES,
} from '../src/renderer/viewer/loaders/splat'
import { LoadError } from '../src/renderer/app/formats/loadErrors'

test('.splat count math: 32 bytes per splat', () => {
  assert.equal(splatCountFromFileSize(0), 0)
  assert.equal(splatCountFromFileSize(32), 1)
  assert.equal(splatCountFromFileSize(3200), 100)
  assert.equal(splatCountFromFileSize(33), 1) // truncated remainder tolerated
  assert.equal(SPLAT_RECORD_BYTES, 32)
})

test('validateSplatBuffer accepts well-sized buffers', () => {
  const buffer = new ArrayBuffer(32 * 10)
  assert.equal(validateSplatBuffer(buffer), 10)
})

test('validateSplatBuffer rejects too-small files', () => {
  assert.throws(
    () => validateSplatBuffer(new ArrayBuffer(16)),
    (err: unknown) => err instanceof LoadError && err.code === 'decode-failed'
  )
})

test('validateSplatBuffer tolerates a truncated final record', () => {
  // 2.5 splats: floor -> 2, no throw.
  const buffer = new ArrayBuffer(32 * 2 + 16)
  assert.equal(validateSplatBuffer(buffer), 2)
})
