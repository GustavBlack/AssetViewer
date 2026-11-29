import { test } from 'node:test'
import assert from 'node:assert'
import * as THREE from 'three'
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js'
import { plyLoader } from '../src/renderer/viewer/loaders/ply'
import { exportPLY } from '../src/renderer/viewer/export/ply'

// PLYExporter schedules its callback via requestAnimationFrame — polyfill for Node.
globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) =>
  setTimeout(() => cb(0), 0)) as typeof requestAnimationFrame

const MESH_PLY = `ply
format ascii 1.0
element vertex 3
property float x
property float y
property float z
element face 1
property list uchar int vertex_indices
end_header
0 0 0
1 0 0
0 1 0
3 0 1 2
`

const POINTS_PLY = `ply
format ascii 1.0
element vertex 3
property float x
property float y
property float z
end_header
0 0 0
1 0 0
0 1 0
`

const SPLAT_PLY = `ply
format binary_little_endian 1.0
element vertex 4
property float x
property float y
property float z
property float f_dc_0
property float f_dc_1
property float f_dc_2
property float opacity
property float scale_0
property float scale_1
property float scale_2
property float rot_0
property float rot_1
property float rot_2
property float rot_3
end_header
`

function depsFor(text: string) {
  const buffer = new TextEncoder().encode(text).buffer
  return {
    manager: new THREE.LoadingManager(),
    readSourceBuffer: async () => buffer,
    listUsdSidecars: async () => ({}),
  }
}

test('plyLoader loads mesh PLY as a mesh', async () => {
  const result = await plyLoader.load('x.ply', 'ply', depsFor(MESH_PLY))
  assert.equal(result.kind, 'mesh')
  assert.ok(result.object.children[0] instanceof THREE.Mesh)
})

test('plyLoader loads vertex-only PLY as a point-cloud', async () => {
  const result = await plyLoader.load('x.ply', 'ply', depsFor(POINTS_PLY))
  assert.equal(result.kind, 'point-cloud')
  assert.ok(result.object.children[0] instanceof THREE.Points)
})

test('plyLoader routes Gaussian-splat PLY to the splat pipeline (0.3.0)', async () => {
  const result = await plyLoader.load('x.ply', 'ply', depsFor(SPLAT_PLY))
  assert.equal(result.kind, 'gaussian-splat')
  assert.ok(result.object.userData.splatData, 'splat payload must be attached')
})

test('PLY exporter produces binary PLY that round-trips', async () => {
  const loader = new PLYLoader()
  const geo = loader.parse(new TextEncoder().encode(MESH_PLY).buffer)
  const group = new THREE.Group()
  group.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial()))

  const data = await exportPLY(group)
  assert.ok(data.byteLength > 0)

  const geo2 = loader.parse(data)
  assert.equal(geo2.attributes.position.count, 3)
})
