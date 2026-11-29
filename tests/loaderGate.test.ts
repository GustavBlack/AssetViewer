import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runLoadPipeline, countGeometry } from '../src/renderer/viewer/loaders/pipeline'
import { registerAllLoaders } from '../src/renderer/viewer/loaders'
import { LoadError } from '../src/renderer/app/formats/loadErrors'
import { MESH_BUDGET, SPLAT_BUDGET } from '../src/renderer/app/formats/budgets'
import type { LoaderDeps } from '../src/renderer/viewer/loaders/loaderRegistry'

// Register all built-in loaders (pipeline dispatches through the registry).
registerAllLoaders()

const glbMagic = 'glTF'
function makeGlb(): ArrayBuffer {
  const bytes = new Uint8Array(64)
  for (let i = 0; i < glbMagic.length; i++) bytes[i] = glbMagic.charCodeAt(i)
  return bytes.buffer
}

function makeDeps(buffer: ArrayBuffer): LoaderDeps {
  return {
    manager: {} as LoaderDeps['manager'],
    readSourceBuffer: async () => buffer,
    listUsdSidecars: async () => ({}),
  }
}

test('pipeline blocks unsupported extensions', async () => {
  await assert.rejects(
    () =>
      runLoadPipeline({
        sourcePath: 'test.xyz',
        ext: 'xyz',
        deps: makeDeps(new ArrayBuffer(10)),
        budget: MESH_BUDGET,
      }),
    (err: unknown) => err instanceof LoadError && err.code === 'unsupported-format'
  )
})

test('pipeline blocks sniff mismatches', async () => {
  const notAGlb = new TextEncoder().encode('<html>not a glb</html>').buffer as ArrayBuffer
  await assert.rejects(
    () =>
      runLoadPipeline({
        sourcePath: 'fake.glb',
        ext: 'glb',
        deps: makeDeps(notAGlb),
        budget: MESH_BUDGET,
      }),
    (err: unknown) => err instanceof LoadError && err.code === 'sniff-mismatch'
  )
})

test('pipeline blocks oversize files', async () => {
  const budget = { ...MESH_BUDGET, maxFileBytes: 10 }
  await assert.rejects(
    () =>
      runLoadPipeline({
        sourcePath: 'big.glb',
        ext: 'glb',
        deps: makeDeps(makeGlb()),
        budget,
      }),
    (err: unknown) => err instanceof LoadError && err.code === 'too-large'
  )
})

test('pipeline wraps loader errors as decode-failed', async () => {
  // A GLB file that passes the gate but has no real content: the loader will
  // throw and the pipeline must wrap it in a LoadError.
  await assert.rejects(
    () =>
      runLoadPipeline({
        sourcePath: 'broken.glb',
        ext: 'glb',
        deps: makeDeps(makeGlb()),
        budget: MESH_BUDGET,
      }),
    (err: unknown) => err instanceof LoadError
  )
})

test('pipeline splat budget blocks undersized splat files', async () => {
  // Splat sniff requires >= 32 bytes; a tiny splat file must be rejected.
  await assert.rejects(
    () =>
      runLoadPipeline({
        sourcePath: 'tiny.splat',
        ext: 'splat',
        deps: makeDeps(new ArrayBuffer(16)),
        budget: SPLAT_BUDGET,
      }),
    (err: unknown) => err instanceof LoadError
  )
})

test('countGeometry counts mesh triangles and point clouds', () => {
  const positions = { count: 12 }
  const mesh = {
    isMesh: true,
    geometry: { attributes: { position: positions }, index: { count: 18 } },
  }
  const cloud = {
    isPoints: true,
    geometry: { attributes: { position: { count: 500 } } },
  }
  const root = { traverse: (cb: (o: unknown) => void) => { cb(mesh); cb(cloud) } }
  const result = countGeometry(root as never)
  assert.equal(result.triangles, 6) // index count 18 / 3
  assert.equal(result.points, 512)
})
