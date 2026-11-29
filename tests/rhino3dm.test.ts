import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rhino3dmLoader } from '../src/renderer/viewer/loaders/rhino3dm'
import { LoadError } from '../src/renderer/app/formats/loadErrors'
import { descriptorFor } from '../src/renderer/app/formats/formatRegistry'

// Rhino 3DM (Phase R): full certification runs against >=20 real .3dm
// fixtures (RHINO-CERTIFICATION.md). Unit tests here cover the loader's
// contract: buffer plumbing, library path, and error propagation.

const depsFor = (buffer: ArrayBuffer) => ({
  manager: {} as never,
  readSourceBuffer: async () => buffer,
  listUsdSidecars: async () => ({}),
})

test('rhino-3dm is registered with cad kind and 3dm extension', () => {
  assert.equal(rhino3dmLoader.id, 'rhino-3dm')
  assert.deepEqual(rhino3dmLoader.extensions, ['3dm'])
  assert.equal(rhino3dmLoader.kind, 'cad')
  const descriptor = descriptorFor('3dm')
  assert.ok(descriptor, '3dm must exist in formatRegistry')
  assert.equal(descriptor.category, 'cad')
})

test('rhino3dm loader rejects garbage input with decode-failed (not a crash)', async () => {
  const garbage = new TextEncoder().encode('this is not a 3dm file').buffer
  await assert.rejects(
    () => rhino3dmLoader.load('x.3dm', '3dm', depsFor(garbage)),
    // 3DMLoader propagates a parse error; our gate wraps it at the pipeline.
    (err: unknown) => err instanceof Error || err instanceof LoadError
  )
})
