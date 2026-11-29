// OBJ loader sidecar behavior: blob: sources must NOT attempt an MTL fetch
// (no sidecars can resolve from a blob URL — the old code 404'd against
// model:// with a null root and logged a console error). Disk paths should
// still try the companion MTL.
import { test } from 'node:test'
import assert from 'node:assert'
import * as THREE from 'three'
import { objLoader } from '../src/renderer/viewer/loaders/obj'

const CUBE_OBJ = `# cube
v -1 -1 -1
v 1 -1 -1
v 1 1 -1
v -1 1 -1
v -1 -1 1
v 1 -1 1
v 1 1 1
v -1 1 1
f 1 2 3
f 1 3 4
f 5 8 7
f 5 7 6
f 1 5 6
f 1 6 2
f 2 6 7
f 2 7 3
f 3 7 8
f 3 8 4
f 4 8 5
f 4 5 1
`

const CUBE_OBJ_USEMTL = `# cube with material
v -1 -1 -1
v 1 -1 -1
v 1 1 -1
v -1 1 -1
v -1 -1 1
v 1 -1 1
v 1 1 1
v -1 1 1
usemtl Red
f 1 2 3
f 1 3 4
f 5 8 7
f 5 7 6
f 1 5 6
f 1 6 2
f 2 6 7
f 2 7 3
f 3 7 8
f 3 8 4
f 4 8 5
f 4 5 1
`

const enc = (s: string) => new TextEncoder().encode(s).buffer

function makeDeps(readImpl: (p: string) => Promise<ArrayBuffer>) {
  return { manager: new THREE.LoadingManager(), readSourceBuffer: readImpl }
}

test('blob: OBJ sources skip the MTL sidecar fetch entirely', async () => {
  let mtlReads = 0
  const deps = makeDeps(async (p: string) => {
    if (p.endsWith('.mtl')) mtlReads++
    return enc(CUBE_OBJ) // only the main file read should happen
  })
  const result = await objLoader.load('blob:http://localhost/abc123', 'obj', deps as never)
  assert.equal(mtlReads, 0, 'no MTL read may happen for blob: sources')
  assert.ok(result.object.isGroup)
})

test('disk-path OBJ without a sidecar MTL degrades gracefully (no throw)', async () => {
  const deps = makeDeps(async (p: string) => {
    if (p.endsWith('.mtl')) throw new Error('ENOENT: no such file or directory cube.mtl')
    return enc(CUBE_OBJ)
  })
  const result = await objLoader.load('D:/models/cube.obj', 'obj', deps as never)
  let verts = 0
  result.object.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (mesh.isMesh) verts += mesh.geometry?.attributes.position?.count ?? 0
  })
  assert.equal(verts, 36) // OBJLoader emits non-indexed geometry (12 tris × 3)
})

test('disk-path OBJ with an MTL applies materials', async () => {
  const deps = makeDeps(async (p: string) => {
    if (p.endsWith('.obj')) return enc(CUBE_OBJ_USEMTL)
    return enc('newmtl Red\nKd 0.8 0.1 0.1\n')
  })
  const result = await objLoader.load('D:/models/cube.obj', 'obj', deps as never)
  const mats = new Set<string>()
  result.object.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (mesh.isMesh && mesh.material) {
      if (Array.isArray(mesh.material)) mesh.material.forEach((m) => mats.add(m.name))
      else mats.add(mesh.material.name)
    }
  })
  assert.ok(mats.has('Red'), 'MTL material should be applied to the mesh')
})
