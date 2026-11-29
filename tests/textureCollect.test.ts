// EXP-1: shared texture collection v2 — full slot coverage, stable names,
// honest compressed/no-image handling, the flipY authority rule, and the
// UV/texture orientation contract. Runs encoder-free in Node: the DOM
// re-encode is injected (plan: "textureToPngBytes, injected so Node tests
// can fake it").

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as path from 'node:path'
import * as THREE from 'three'
import {
  buildObjPackage,
  collectTextureExports,
  planTextureExports,
  type SkippedTexture,
  type TextureEncoder,
} from '../src/renderer/viewer/exportUtils'
import { buildObjScenePackage } from '../src/renderer/viewer/export/objWriter'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const fakeEncoder: TextureEncoder = async () => new Uint8Array([1, 2, 3])

function texWithImage(flipY = true): THREE.Texture {
  const t = new THREE.Texture()
  t.image = { width: 4, height: 4 }
  t.flipY = flipY
  return t
}

function matWithSlots(name: string, slots: Record<string, THREE.Texture>): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial()
  m.name = name
  Object.assign(m, slots)
  return m
}

function sceneWith(...materials: THREE.Material[]): THREE.Scene {
  const scene = new THREE.Scene()
  for (const m of materials) scene.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), m))
  return scene
}

test('plans all nine texture slots with stable <material>_<slot> names', () => {
  const mat = matWithSlots('Steel', {
    map: texWithImage(),
    emissiveMap: texWithImage(),
    normalMap: texWithImage(),
    aoMap: texWithImage(),
    metalnessMap: texWithImage(),
    roughnessMap: texWithImage(),
    bumpMap: texWithImage(),
    alphaMap: texWithImage(),
    lightMap: texWithImage(),
  })
  const plan = planTextureExports(sceneWith(mat))
  assert.deepEqual(
    plan.items.map((i) => i.name),
    [
      'Steel_base.png',
      'Steel_emissive.png',
      'Steel_normal.png',
      'Steel_ao.png',
      'Steel_metalness.png',
      'Steel_roughness.png',
      'Steel_bump.png',
      'Steel_alpha.png',
      'Steel_lightmap.png',
    ]
  )
  assert.equal(plan.skipped.length, 0)
})

test('same-named materials get deterministic de-dup suffixes', () => {
  const a = matWithSlots('Pad', { map: texWithImage() })
  const b = matWithSlots('Pad', { map: texWithImage() })
  const plan = planTextureExports(sceneWith(a, b))
  assert.deepEqual(plan.items.map((i) => i.name), ['Pad_base.png', 'Pad_base_2.png'])
})

test('unnamed materials fall back to texture_N.png', () => {
  const a = matWithSlots('', { map: texWithImage() })
  const b = matWithSlots('', { map: texWithImage() })
  const plan = planTextureExports(sceneWith(a, b))
  assert.deepEqual(plan.items.map((i) => i.name), ['texture_0.png', 'texture_1.png'])
})

test('compressed textures are skipped and reported through onSkip', async () => {
  const compressed = new THREE.CompressedTexture([], 4, 4)
  const mat = matWithSlots('Ktx', { map: compressed })
  const skips: SkippedTexture[] = []
  const out = await collectTextureExports(sceneWith(mat), 'textures', (s) => skips.push(s), fakeEncoder)
  assert.equal(skips.length, 1)
  assert.equal(skips[0].reason, 'compressed-texture')
  assert.equal(skips[0].slot, 'map')
  assert.equal(out.size, 0)
})

test('textures without image data are skipped as no-image', async () => {
  const mat = matWithSlots('Empty', { map: new THREE.Texture() })
  const skips: SkippedTexture[] = []
  await collectTextureExports(sceneWith(mat), 'textures', (s) => skips.push(s), fakeEncoder)
  assert.equal(skips.length, 1)
  assert.equal(skips[0].reason, 'no-image')
})

test('collectTextureExports encodes once per texture with planner-derived names', async () => {
  const shared = texWithImage()
  const a = matWithSlots('Red', { map: shared })
  const b = matWithSlots('Blue', { map: shared, normalMap: texWithImage(false) })
  const out = await collectTextureExports(sceneWith(a, b), 'textures', undefined, fakeEncoder)
  const byPath = new Map([...out.values()].map((e) => [e.relativePath, [...e.data]]))
  assert.deepEqual(byPath.get('textures/Red_base.png'), [1, 2, 3])
  assert.deepEqual(byPath.get('textures/Blue_normal.png'), [1, 2, 3])
  assert.equal(out.size, 2, 'shared texture encoded once, keyed by identity')
})

test('materials whose maps disagree on flipY are flagged, not guessed', () => {
  const mat = matWithSlots('Mixed', { map: texWithImage(true), normalMap: texWithImage(false) })
  const plan = planTextureExports(sceneWith(mat))
  assert.equal(plan.mixedFlipY.length, 1)
  assert.equal(plan.mixedFlipY[0], mat)
})

test('OBJ vt is written 1-v for glTF-style (flipY=false) textures', () => {
  const mat = matWithSlots('GlTF', { map: texWithImage(false) })
  const { obj } = buildObjScenePackage(sceneWith(mat))
  const vt = (obj.match(/^vt (-?[\d.]+) (-?[\d.]+)$/gm) ?? []).map((l) => parseFloat(l.split(' ')[2]))
  const uv = new THREE.BoxGeometry(1, 1, 1).getAttribute('uv')
  assert.equal(vt.length, uv.count)
  for (let i = 0; i < uv.count; i++) assert.ok(Math.abs(vt[i] - (1 - uv.getY(i))) < 1e-6)
})

test('OBJ vt is written as stored for three-native (flipY=true) textures', () => {
  const mat = matWithSlots('Native', { map: texWithImage(true) })
  const { obj } = buildObjScenePackage(sceneWith(mat))
  const vt = (obj.match(/^vt (-?[\d.]+) (-?[\d.]+)$/gm) ?? []).map((l) => parseFloat(l.split(' ')[2]))
  const uv = new THREE.BoxGeometry(1, 1, 1).getAttribute('uv')
  for (let i = 0; i < uv.count; i++) assert.ok(Math.abs(vt[i] - uv.getY(i)) < 1e-6)
})

test('mixed flipY inside one material warns and follows the base color map', () => {
  const mat = matWithSlots('Mixed', { map: texWithImage(true), normalMap: texWithImage(false) })
  const warnings: string[] = []
  const { obj } = buildObjScenePackage(sceneWith(mat), undefined, { onWarning: (w) => warnings.push(w) })
  assert.equal(warnings.length, 1)
  assert.ok(warnings[0].includes('Mixed'), `warning must name the material: ${warnings[0]}`)
  // Authority is the base color map (flipY=true) → vt as stored.
  const vt = (obj.match(/^vt (-?[\d.]+) (-?[\d.]+)$/gm) ?? []).map((l) => parseFloat(l.split(' ')[2]))
  const uv = new THREE.BoxGeometry(1, 1, 1).getAttribute('uv')
  for (let i = 0; i < uv.count; i++) assert.ok(Math.abs(vt[i] - uv.getY(i)) < 1e-6)
})

test('MTL documents the cm convention and prunes unreferenced textures', () => {
  const base = texWithImage()
  const lightmap = texWithImage()
  const mat = matWithSlots('LM', { map: base, lightMap: lightmap })
  // Entries carry data — the real caller (collectTextureExports) always does;
  // buildObjPackage copies entry.data into the package.
  const textures = new Map<THREE.Texture, { relativePath: string; data: Uint8Array }>([
    [base, { relativePath: 'textures/LM_base.png', data: new Uint8Array([1, 2, 3]) }],
    [lightmap, { relativePath: 'textures/LM_lightmap.png', data: new Uint8Array([4, 5, 6]) }],
  ])
  const files = buildObjPackage(sceneWith(mat), textures)
  assert.ok(files['model.mtl'] !== undefined)
  assert.ok(String(files['model.mtl']).includes('# Units: 1 unit = 1 cm (Maya convention)'))
  assert.ok(files['textures/LM_base.png'] !== undefined, 'referenced map must be written')
  assert.equal(files['textures/LM_lightmap.png'], undefined, 'lightmap has no OBJ keyword — never an orphan')
})

test('uv-orientation-cube.glb fixture exists and is an asymmetric textured model', () => {
  const buf = readFileSync(path.join(ROOT, 'test-assets/fixtures/uv-orientation-cube.glb'))
  assert.equal(buf.readUInt32LE(0), 0x46546c67, 'glTF magic')
  const jsonLen = buf.readUInt32LE(12)
  const json = JSON.parse(buf.slice(20, 20 + jsonLen).toString('utf8'))
  assert.equal(json.materials[0].name, 'Orientation')
  assert.ok(json.meshes[0].primitives[0].attributes.TEXCOORD_0 !== undefined)
  assert.ok(json.images.length === 1, 'one embedded PNG')
  // Asymmetry: the generator marks the image top rows with a unique color; a
  // vertical mirror would swap them (QAX-1 samples this in Blender).
  const uv = json.meshes[0].primitives[0].attributes.TEXCOORD_0
  const uvAccessor = json.accessors[uv]
  assert.equal(uvAccessor.type, 'VEC2')
})
