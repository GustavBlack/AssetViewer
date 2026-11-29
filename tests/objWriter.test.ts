// First-party OBJ writer: material assignment (`usemtl`), texture map
// keywords, and face indexing are the 0.3.3 export-fidelity contract.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { buildObjScenePackage } from '../src/renderer/viewer/export/objWriter'

function makeMesh(opts?: {
  name?: string
  material?: THREE.Material | THREE.Material[]
  groups?: boolean
  uv?: boolean
}): THREE.Mesh {
  const geometry = new THREE.BoxGeometry(1, 1, 1)
  if (opts?.uv === false) {
    geometry.deleteAttribute('uv')
  }
  if (opts?.groups) {
    // three.js BoxGeometry already has 6 material groups (one per side)
    const materials: THREE.MeshStandardMaterial[] = []
    for (let i = 0; i < 6; i++) materials.push(new THREE.MeshStandardMaterial({ name: `side${i}` }))
    return new THREE.Mesh(geometry, materials)
  }
  const mat = opts?.material ?? new THREE.MeshStandardMaterial({ name: 'steel', color: 0x224488 })
  return new THREE.Mesh(geometry, mat as THREE.Material)
}

test('emits usemtl sections matching MTL newmtl names', () => {
  const scene = new THREE.Scene()
  const mesh = makeMesh({ name: 'Body' })
  scene.add(mesh)

  const { obj, mtl } = buildObjScenePackage(scene)
  const usemtl = obj.match(/^usemtl (.+)$/gm) ?? []
  const newmtl = mtl.match(/^newmtl (.+)$/gm) ?? []

  assert.ok(usemtl.length > 0, 'OBJ must reference materials via usemtl')
  assert.equal(newmtl.length, 1)
  assert.ok(usemtl.every((u) => newmtl.includes(u.replace('usemtl ', 'newmtl '))),
    'every usemtl name must exist as newmtl in the MTL')
  assert.ok(mtl.includes(`newmtl ${'steel'}`))
})

test('face vertices carry v/vt/vn indices after material headers', () => {
  const scene = new THREE.Scene()
  scene.add(makeMesh({}))
  const { obj } = buildObjScenePackage(scene)
  const lines = obj.split('\n')

  const usemtlLine = lines.findIndex((l) => l.startsWith('usemtl'))
  assert.ok(usemtlLine >= 0)
  const faceLine = lines.slice(usemtlLine).find((l) => l.startsWith('f '))
  // BoxGeometry here has uv attribute -> v/vt/vn triplets
  assert.ok(/f \d+\/\d+\/\d+ \d+\/\d+\/\d+ \d+\/\d+\/\d+/.test(faceLine!), faceLine)
})

test('multi-material mesh gets one usemtl span per material group', () => {
  const scene = new THREE.Scene()
  scene.add(makeMesh({ groups: true }))
  const { obj, mtl } = buildObjScenePackage(scene)

  const usemtl = obj.match(/^usemtl .+$/gm) ?? []
  assert.equal(usemtl.length, 6) // BoxGeometry = 6 groups
  const newmtl = new Set((mtl.match(/^newmtl .+$/gm) ?? []))
  for (const u of usemtl) {
    assert.ok(newmtl.has(u.replace('usemtl ', 'newmtl ')), `missing newmtl for ${u}`)
  }
})

test('two meshes sharing one material emit one newmtl, many usemtl', () => {
  const scene = new THREE.Scene()
  const shared = new THREE.MeshStandardMaterial({ name: 'shared' })
  scene.add(makeMesh({ material: shared }), makeMesh({ material: shared }))
  const { obj, mtl } = buildObjScenePackage(scene)

  assert.equal((mtl.match(/^newmtl /gm) ?? []).length, 1)
  assert.equal((obj.match(/^usemtl /gm) ?? []).length, 2)
})

test('geometry without uv emits v//vn faces', () => {
  const scene = new THREE.Scene()
  scene.add(makeMesh({ uv: false }))
  const { obj } = buildObjScenePackage(scene)
  const face = (obj.match(/^f .+$/gm) ?? [])[0] ?? ''
  assert.ok(/f \d+\/\/\d+ \d+\/\/\d+ \d+\/\/\d+/.test(face), face)
})

test('mtl is empty when no materials exist (headless geometry only)', () => {
  const geometry = new THREE.BoxGeometry(1, 1, 1)
  const bare = new THREE.Mesh(geometry)
  bare.material = undefined as unknown as THREE.Material // strips the ctor default
  const scene = new THREE.Scene()
  scene.add(bare)
  const { mtl, obj } = buildObjScenePackage(scene)
  assert.equal(mtl, '')
  assert.ok(!obj.includes('usemtl'))
})

test('MTL references texture files for color and normal maps (Maya-compatible keywords)', () => {
  // Node-safe textures: no canvas needed — the writer only keys on the
  // texture object identity in the textures map, never touches .image.
  const colorTex = new THREE.Texture()
  const normalTex = new THREE.Texture()
  colorTex.name = 'colorTex'
  normalTex.name = 'normalTex'

  const textures = new Map<THREE.Texture, { relativePath: string }>([
    [colorTex, { relativePath: 'textures/texture_0.png' }],
    [normalTex, { relativePath: 'textures/texture_1.png' }],
  ])

  const scene = new THREE.Scene()
  const mat = new THREE.MeshStandardMaterial({
    name: 'textured',
    map: colorTex,
    normalMap: normalTex,
    opacity: 0.85,
  })
  scene.add(makeMesh({ material: mat }))

  const { mtl } = buildObjScenePackage(scene, textures)
  assert.ok(mtl.includes('map_Kd textures/texture_0.png'))
  assert.ok(mtl.includes('norm textures/texture_1.png'), 'normal map must be wired via `norm`')
  assert.ok(mtl.includes('d 0.850000'))
})

test('MTL wires AO and alpha maps when present', () => {
  const aoTex = new THREE.Texture()
  const alphaTex = new THREE.Texture()
  const textures = new Map<THREE.Texture, { relativePath: string }>([
    [aoTex, { relativePath: 'textures/texture_2.png' }],
    [alphaTex, { relativePath: 'textures/texture_3.png' }],
  ])
  const scene = new THREE.Scene()
  const mat = new THREE.MeshStandardMaterial({ name: 'baked' })
  // three type defs expose these as Texture | null on MeshStandardMaterial.
  Object.assign(mat, { aoMap: aoTex, alphaMap: alphaTex })
  scene.add(makeMesh({ material: mat }))

  const { mtl } = buildObjScenePackage(scene, textures)
  assert.ok(mtl.includes('map_Ka textures/texture_2.png'))
  assert.ok(mtl.includes('map_d textures/texture_3.png'))
})

test('world transforms are baked into vertices', () => {
  const scene = new THREE.Scene()
  const mesh = makeMesh({})
  mesh.position.set(10, 0, 0)
  mesh.updateMatrixWorld(true)
  scene.add(mesh)

  const { obj } = buildObjScenePackage(scene)
  const xs = (obj.match(/^v (-?[\d.]+)/gm) ?? []).map((l) => parseFloat(l.replace('v ', '')))
  const maxX = Math.max(...xs)
  assert.ok(maxX > 10, `expected baked position near x=10.5, got max ${maxX}`)
})
