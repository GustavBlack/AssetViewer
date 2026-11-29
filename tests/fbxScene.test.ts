// FBX-2 — scene serializer round-trip tests.
// Export an in-memory three scene → FBXExporter.parseAsync → re-import through
// three's FBXLoader → assert geometry, world transforms, node names, normals,
// UVs, vertex colors, and the OO hierarchy. Plain Node: no DOM, no textures
// (those arrive with FBX-3).
// Golden structure is anchored on tests/helpers/fbxReader.ts (FBX-1).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js'
import { FBXExporter } from '../src/renderer/viewer/export/fbx/FBXExporter.js'
import { FBX_FOOT_ID } from '../src/renderer/viewer/export/fbx/container.js'
import { FBX_CREATION_TIME, FBX_FILE_ID } from '../src/renderer/viewer/export/fbx/sceneSerializer.js'
import { parseBinaryFbx, type FbxNode } from './helpers/fbxReader.js'

async function roundTrip(root: THREE.Object3D): Promise<THREE.Group> {
  const buffer = await new FBXExporter().parseAsync(root)
  return new FBXLoader().parse(buffer, '')
}

interface MeshProbe {
  name: string
  position: THREE.Vector3
  quaternion: THREE.Quaternion
  scale: THREE.Vector3
  worldPosition: THREE.Vector3
  worldQuaternion: THREE.Quaternion
  positionArray: Float32Array
  normalArray: Float32Array | null
  uvArray: Float32Array | null
  colorArray: Float32Array | null
  indexArray: Uint32Array | Uint16Array | null
  materialNames: string[]
}

function probeMeshes(group: THREE.Group): MeshProbe[] {
  const out: MeshProbe[] = []
  group.updateMatrixWorld(true)
  group.traverse((child) => {
    const geometry = (child as THREE.Mesh).geometry as THREE.BufferGeometry | undefined
    if (!geometry) return
    const material = (child as THREE.Mesh).material
    const materials = Array.isArray(material) ? material : [material]
    out.push({
      name: child.name,
      position: child.position.clone(),
      quaternion: child.quaternion.clone(),
      scale: child.scale.clone(),
      worldPosition: child.getWorldPosition(new THREE.Vector3()),
      worldQuaternion: child.getWorldQuaternion(new THREE.Quaternion()),
      positionArray: geometry.getAttribute('position').array as Float32Array,
      normalArray: (geometry.getAttribute('normal')?.array as Float32Array) ?? null,
      uvArray: (geometry.getAttribute('uv')?.array as Float32Array) ?? null,
      colorArray: (geometry.getAttribute('color')?.array as Float32Array) ?? null,
      indexArray: geometry.getIndex()?.array as Uint32Array | Uint16Array | null,
      materialNames: materials.map((m) => m?.name ?? ''),
    })
  })
  return out
}

function findNode(nodes: FbxNode[], name: string): FbxNode | undefined {
  for (const n of nodes) {
    if (n.name === name) return n
    const nested = findNode(n.children, name)
    if (nested) return nested
  }
  return undefined
}

const CUBE_TRIANGLES = 12
const CUBE_FLOATS = CUBE_TRIANGLES * 3 * 3

test('single mesh: names, geometry, transforms round-trip', async () => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 3), new THREE.MeshStandardMaterial({ name: 'steel' }))
  mesh.name = 'MyCube'
  mesh.position.set(1, 2, 3)
  mesh.rotation.set(0.1, 0.2, 0.3)
  mesh.scale.set(2, 1, 0.5)

  const scene = new THREE.Scene()
  scene.add(mesh)
  const group = await roundTrip(scene)
  const probes = probeMeshes(group)

  assert.equal(probes.length, 1)
  assert.equal(probes[0].name, 'MyCube')
  // vertex positions arrive unchanged (passthrough units, Decision 4)
  const src = mesh.geometry.getAttribute('position').array as Float32Array
  // FBXLoader always returns expanded (non-indexed) geometry: 36 verts for a box
  assert.equal(probes[0].positionArray.length, CUBE_FLOATS)
  // The loader expands indexed geometry to polygon-vertex soup, so compare as
  // sets: every deduped source vertex must appear in the imported positions.
  const srcCount = src.length / 3
  const imported: string[] = []
  for (let i = 0; i < probes[0].positionArray.length; i += 3) {
    imported.push(`${probes[0].positionArray[i]},${probes[0].positionArray[i + 1]},${probes[0].positionArray[i + 2]}`)
  }
  for (let i = 0; i < srcCount; i++) {
    const vx = src[i * 3]
    const vy = src[i * 3 + 1]
    const vz = src[i * 3 + 2]
    const found = imported.some((s) => {
      const [ax, ay, az] = s.split(',').map(Number)
      return Math.abs(ax - vx) < 1e-4 && Math.abs(ay - vy) < 1e-4 && Math.abs(az - vz) < 1e-4
    })
    assert.ok(found, `source vertex ${i} (${vx},${vy},${vz}) present in import`)
  }
  // local transform reconstructs within epsilon
  assert.ok(probes[0].position.distanceTo(mesh.position) < 1e-4)
  assert.ok(2 * Math.acos(Math.min(1, Math.abs(probes[0].quaternion.dot(mesh.quaternion)))) < 1e-3)
  for (const axis of ['x', 'y', 'z'] as const) {
    assert.ok(Math.abs(probes[0].scale[axis] - mesh.scale[axis]) < 1e-4, `scale.${axis}`)
  }
  // the FBX file's Objects carries one Geometry + two Models (root Null + mesh)
  const buffer = await new FBXExporter().parseAsync(scene)
  const parsed = parseBinaryFbx(buffer)
  const objects = findNode(parsed.topLevel, 'Objects')!
  assert.equal(objects.children.filter((n) => n.name === 'Geometry').length, 1)
  assert.equal(objects.children.filter((n) => n.name === 'Model').length, 2)
})

test('parented hierarchy: world transform survives (no double bake)', async () => {
  const parent = new THREE.Group()
  parent.name = 'Parent'
  parent.position.set(10, 0, 0)
  parent.rotation.y = Math.PI / 2
  const child = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial())
  child.name = 'Child'
  child.position.set(0, 5, 0)
  parent.add(child)
  const scene = new THREE.Scene()
  scene.add(parent)

  const group = await roundTrip(scene)
  const probes = probeMeshes(group)
  const childProbe = probes.find((p) => p.name === 'Child')!
  assert.ok(childProbe, 'Child mesh present')
  // world position of child = parent T + parent R_y(π/2)·child T = (10,0,0) + (0,5,0) = (10,5,0)
  // (R_y(π/2) maps (0,5,0) to (0,5,0) — the offset is along Y, unchanged by yaw)
  assert.ok(childProbe.worldPosition.distanceTo(new THREE.Vector3(10, 5, 0)) < 1e-4,
    `world position ${childProbe.worldPosition.toArray()}`)
})

test('a mesh parenting another mesh keeps both (no nested-mesh drop)', async () => {
  // three lets any object parent others, meshes included. Stopping the walk at
  // a mesh silently dropped everything under it (Blender imported only the
  // outer mesh for exactly this scene).
  const parent = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial())
  parent.name = 'Parent'
  parent.position.set(1, 2, 3)
  const child = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), new THREE.MeshStandardMaterial())
  child.name = 'Child'
  child.position.set(0.5, 0, 0)
  parent.add(child)
  const scene = new THREE.Scene()
  scene.add(parent)

  const group = await roundTrip(scene)
  const probes = probeMeshes(group)
  assert.deepEqual(probes.map((p) => p.name).sort(), ['Child', 'Parent'])
  const childProbe = probes.find((p) => p.name === 'Child')!
  assert.equal(childProbe.positionArray.length, CUBE_FLOATS) // same box topology, half the size
  assert.ok(childProbe.normalArray, 'child normals present')
  assert.ok(childProbe.uvArray, 'child uvs present')
  // child local (0.5,0,0) under the parent's translation only
  assert.ok(childProbe.worldPosition.distanceTo(new THREE.Vector3(1.5, 2, 3)) < 1e-4,
    `child world position ${childProbe.worldPosition.toArray()}`)
})

test('a bare Mesh root is exported as a mesh, not an empty scene', async () => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial())
  mesh.name = 'LoneMesh'
  const group = await roundTrip(mesh)
  const probes = probeMeshes(group)
  assert.equal(probes.length, 1)
  assert.equal(probes[0].name, 'LoneMesh')
})

test('header FileId, CreationTime and footer id are the fixed SDK-consistent stamp', async () => {
  // The FBX SDK validates these three together (a timestamp-derived CRC) and
  // silently reads an EMPTY scene when they disagree — see FBX_FILE_ID.
  const scene = new THREE.Scene()
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial()))
  const buffer = await new FBXExporter().parseAsync(scene)
  const parsed = parseBinaryFbx(buffer)
  const fileId = findNode(parsed.topLevel, 'FileId')!
  assert.deepEqual(Array.from(fileId.properties[0] as Uint8Array), Array.from(FBX_FILE_ID))
  const creationTime = findNode(parsed.topLevel, 'CreationTime')!
  assert.equal(creationTime.properties[0], FBX_CREATION_TIME)
  assert.deepEqual(Array.from(parsed.footer.fileId), Array.from(FBX_FOOT_ID))
})

test('UV orientation follows the mesh material flipY authority (EXP-1)', async () => {
  // Texture PNGs are written unflipped, so a top-origin (flipY === false) map
  // means the exported UVs must carry v' = 1 - v; a three-native map keeps v.
  const geometry = new THREE.BoxGeometry(1, 1, 1)
  const source = geometry.getAttribute('uv')
  const exportUvs = async (flipY: boolean): Promise<number[]> => {
    const texture = new THREE.Texture()
    texture.flipY = flipY
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ name: 'uv', map: texture }))
    mesh.name = 'UvProbe'
    const scene = new THREE.Scene()
    scene.add(mesh)
    const buffer = await new FBXExporter().parseAsync(scene)
    return findNode(parseBinaryFbx(buffer).topLevel, 'UV')!.properties[0] as number[]
  }
  const asStored = await exportUvs(true)
  const flipped = await exportUvs(false)
  for (let i = 0; i < source.count; i++) {
    assert.equal(asStored[i * 2 + 1], source.getY(i), 'flipY === true keeps v as stored')
    assert.ok(
      Math.abs(flipped[i * 2 + 1] - (1 - source.getY(i))) < 1e-9,
      `flipY === false writes v' = 1 - v (vertex ${i})`,
    )
  }
})

test('a material whose maps disagree on flipY is warned about, base color wins', async () => {
  const base = new THREE.Texture()
  base.flipY = false
  const normal = new THREE.Texture()
  normal.flipY = true
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ name: 'mixed', map: base, normalMap: normal }),
  )
  mesh.name = 'Mixed'
  const scene = new THREE.Scene()
  scene.add(mesh)

  const warnings: string[] = []
  const buffer = await new FBXExporter().parseAsync(scene, { onWarning: (w) => warnings.push(w) })
  assert.ok(
    warnings.some((w) => /mixed.*disagree on flipY/.test(w)),
    `warning names the material: ${warnings}`,
  )
  const uv = findNode(parseBinaryFbx(buffer).topLevel, 'UV')!.properties[0] as number[]
  assert.ok(Math.abs(uv[1] - (1 - mesh.geometry.getAttribute('uv').getY(0))) < 1e-9, 'base color map decides')
})

test('objects with no FBX representation warn instead of dropping silently', async () => {
  const cloud = new THREE.Points(
    new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3)),
    new THREE.PointsMaterial(),
  )
  cloud.name = 'Cloud'
  const scene = new THREE.Scene()
  scene.add(cloud)

  const warnings: string[] = []
  const buffer = await new FBXExporter().parseAsync(scene, { onWarning: (w) => warnings.push(w) })
  assert.ok(
    warnings.some((w) => /Cloud' \(Points\).*was not exported/.test(w)),
    `warning names the dropped object: ${warnings}`,
  )
  assert.equal(probeMeshes(new FBXLoader().parse(buffer, '')).length, 0, 'no mesh geometry is invented')

  // A bare unsupported root takes the same path (the root is never walked).
  const rootWarnings: string[] = []
  await new FBXExporter().parseAsync(cloud, { onWarning: (w) => rootWarnings.push(w) })
  assert.ok(rootWarnings.some((w) => /Cloud' \(Points\)/.test(w)), `bare root warns: ${rootWarnings}`)
})

test('normals and UVs are written and re-imported', async () => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial())
  mesh.name = 'Cube'
  const scene = new THREE.Scene()
  scene.add(mesh)

  const group = await roundTrip(scene)
  const probe = probeMeshes(group)[0]
  assert.ok(probe.normalArray, 'normals present after re-import')
  assert.ok(probe.uvArray, 'uvs present after re-import')
  assert.equal(probe.positionArray.length, CUBE_FLOATS)
})

test('indexed and non-indexed geometry both round-trip', async () => {
  const scene = new THREE.Scene()
  const indexed = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial())
  indexed.name = 'Indexed'
  const plain = new THREE.BufferGeometry()
  plain.setAttribute('position', new THREE.Float32BufferAttribute([
    0, 0, 0, 1, 0, 0, 0, 1, 0,
    1, 0, 0, 1, 1, 0, 0, 1, 0,
  ], 3))
  plain.computeVertexNormals()
  const nonIndexed = new THREE.Mesh(plain, new THREE.MeshStandardMaterial())
  nonIndexed.name = 'NonIndexed'
  scene.add(indexed, nonIndexed)

  const group = await roundTrip(scene)
  const probes = probeMeshes(group)
  assert.equal(probes.length, 2)
  const tri = probes.find((p) => p.name === 'NonIndexed')!
  assert.equal(tri.positionArray.length, 18)
})

test('vertex colors survive the round-trip', async () => {
  const geometry = new THREE.BoxGeometry(1, 1, 1)
  const count = geometry.getAttribute('position').count
  const colors = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    colors[i * 3] = i / count
    colors[i * 3 + 1] = 0.5
    colors[i * 3 + 2] = 1 - i / count
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true }))
  mesh.name = 'Tinted'
  const scene = new THREE.Scene()
  scene.add(mesh)

  const group = await roundTrip(scene)
  const probe = probeMeshes(group)[0]
  assert.ok(probe.colorArray, 'color attribute present after re-import')
  // loader expands to 36 polygon-vertices; colors are per-vertex there
  assert.equal(probe.colorArray.length, (probe.positionArray.length / 3) * 3)
  // spot-check a channel value — the loader converts colors sRGB→linear on
  // import (parseVertexColors → toWorkingColorSpace), so compare converted
  const linearized = new THREE.Color(0, 0.5, 0).convertSRGBToLinear().g
  assert.ok(Math.abs(probe.colorArray[1] - linearized) < 1e-3,
    `green channel ${probe.colorArray[1]} ≈ linear(0.5)=${linearized}`)
})

test('empty geometry is skipped with a warning, not written', async () => {
  const empty = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial())
  empty.name = 'Hollow'
  const real = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial())
  real.name = 'Real'
  const scene = new THREE.Scene()
  scene.add(empty, real)

  const warnings: string[] = []
  const buffer = await new FBXExporter().parseAsync(scene, { onWarning: (w) => warnings.push(w) })
  const group = new FBXLoader().parse(buffer, '')
  const probes = probeMeshes(group)
  assert.equal(probes.length, 1)
  assert.equal(probes[0].name, 'Real')
  assert.ok(warnings.some((w) => w.includes('Hollow')), `warning mentions the skipped mesh: ${warnings}`)
})

test('Definitions counts match the emitted object classes', async () => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ name: 'steel' }))
  mesh.name = 'Cube'
  const scene = new THREE.Scene()
  scene.add(mesh)

  const buffer = await new FBXExporter().parseAsync(scene)
  const parsed = parseBinaryFbx(buffer)
  const definitions = findNode(parsed.topLevel, 'Definitions')!
  const objectTypes = definitions.children.filter((n) => n.name === 'ObjectType')
  const counts = new Map<string, number>()
  for (const ot of objectTypes) {
    const countNode = ot.children.find((c) => c.name === 'Count')
    counts.set(ot.properties[0] as string, countNode?.properties[0] as number)
  }
  assert.ok((counts.get('GlobalSettings') ?? 0) >= 1)
  assert.equal(counts.get('Model'), 2) // root Null + mesh node
  assert.equal(counts.get('Geometry'), 1)
})

test('GlobalSettings declares Y-up, cm units, and time span', async () => {
  const scene = new THREE.Scene()
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)))
  const buffer = await new FBXExporter().parseAsync(scene)
  const parsed = parseBinaryFbx(buffer)

  const settings = findNode(parsed.topLevel, 'GlobalSettings')!
  const props = settings.children.find((n) => n.name === 'Properties70')!
  const pValue = (name: string): unknown[] | undefined => {
    const p = props.children.find((n) => n.name === 'P' && n.properties[0] === name)
    return p ? (p.properties.slice(4) as unknown[]) : undefined
  }
  assert.equal(pValue('UpAxis')?.[0], 1)
  assert.equal(pValue('UpAxisSign')?.[0], 1)
  assert.equal(pValue('UnitScaleFactor')?.[0], 1)
  // Note: three's loader sets userData.unitScaleFactor on its inner scene Group
  // and then returns that group only when it has exactly one Group child — the
  // P-entry asserts above are the stable contract here.
})

test('multi-material mesh writes one geometry with material layers', async () => {
  const scene = new THREE.Scene()
  const geometry = new THREE.BoxGeometry(1, 1, 1) // 6 groups
  const materials = [0, 1, 2].map((i) => new THREE.MeshStandardMaterial({ name: `mat${i}` }))
  const mesh = new THREE.Mesh(geometry, materials)
  mesh.name = 'MultiMat'
  scene.add(mesh)

  const group = await roundTrip(scene)
  const probes = probeMeshes(group)
  assert.equal(probes.length, 1)
  // all triangles survive; material binding is FBX-3's scope, geometry must not lose groups
  assert.equal(probes[0].positionArray.length, CUBE_FLOATS)
})

test('scene with no meshes still emits the root Null model', async () => {
  const scene = new THREE.Scene()
  const group = await roundTrip(scene)
  assert.ok((group as { isObject3D?: boolean }).isObject3D)
  const buffer = await new FBXExporter().parseAsync(scene)
  const parsed = parseBinaryFbx(buffer)
  const objects = findNode(parsed.topLevel, 'Objects')!
  assert.equal(objects.children.filter((n) => n.name === 'Model').length, 1) // root Null
})
