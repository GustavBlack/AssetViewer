import { test } from 'node:test'
import assert from 'node:assert'
import * as THREE from 'three'
import { buildGltfLoader } from '../src/renderer/viewer/loaders/gltf'

function makeManager(): THREE.LoadingManager {
  return new THREE.LoadingManager()
}

test('buildGltfLoader wires Draco + Meshopt unconditionally', () => {
  const loader = buildGltfLoader(makeManager())
  assert.ok(loader.dracoLoader, 'Draco loader must be wired')
  assert.ok(loader.meshoptDecoder, 'Meshopt decoder must be wired')
  assert.equal(loader.ktx2Loader, null, 'KTX2 must not be wired without a renderer')
})

test('buildGltfLoader wires KTX2 when a renderer is provided', () => {
  const stub = {
    isWebGPURenderer: false,
    capabilities: { isWebGL2: true },
    extensions: { has: () => false },
  } as unknown as THREE.WebGLRenderer
  const loader = buildGltfLoader(makeManager(), stub)
  assert.ok(loader.ktx2Loader, 'KTX2 loader must be wired when a renderer exists')
})
