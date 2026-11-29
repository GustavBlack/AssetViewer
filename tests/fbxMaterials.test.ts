// FBX-3 — materials + textures round-trip tests.
// Export a textured/material scene → FBXExporter.parseAsync → re-import through
// three's FBXLoader (with a DOM shim so TextureLoader can bind) → assert the
// material graph: PBR→Phong mapping, OP texture connections, embedded Video
// content, and package (referenced) mode. Node graph assertions use
// tests/helpers/fbxReader.ts.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js'
import './helpers/domShim.js'
import { FBXExporter } from '../src/renderer/viewer/export/fbx/FBXExporter.js'
import { parseBinaryFbx, type FbxNode } from './helpers/fbxReader.js'

// Minimal 1×1 PNG (transparent-red pixel), enough for TextureLoader + blob path.
const PNG_BYTES = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00,
  0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
  0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
])

function makeResolvedTexture(name = 'steel_baseColor.png'): { texture: THREE.Texture; bytes: Uint8Array; name: string } {
  // A texture whose image is a real drawable-ish object (canvas-shim in domShim
  // supplies width/height); bytes stand in for the PNG the app would encode.
  const canvas = document.createElement('canvas')
  canvas.width = 4
  canvas.height = 4
  const texture = new THREE.Texture(canvas)
  texture.name = 'baseColor'
  texture.flipY = true
  return { texture, bytes: PNG_BYTES, name }
}

function findNode(nodes: FbxNode[], name: string): FbxNode | undefined {
  for (const n of nodes) {
    if (n.name === name) return n
    const nested = findNode(n.children, name)
    if (nested) return nested
  }
  return undefined
}

function findChildren(nodes: FbxNode[], name: string): FbxNode[] {
  const out: FbxNode[] = []
  for (const n of nodes) {
    if (n.name === name) out.push(n)
    out.push(...findChildren(n.children, name))
  }
  return out
}

test('material node with Phong params round-trips color/emissive/opacity', async () => {
  const material = new THREE.MeshStandardMaterial({
    name: 'steel',
    color: new THREE.Color(0.5, 0.25, 0.125),
    emissive: new THREE.Color(0.1, 0.0, 0.0),
    roughness: 0.4,
    metalness: 0.2,
    transparent: true,
    opacity: 0.7,
  })
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material)
  mesh.name = 'Cube'
  const scene = new THREE.Scene()
  scene.add(mesh)

  const buffer = await new FBXExporter().parseAsync(scene)
  const parsed = parseBinaryFbx(buffer)
  const materials = findChildren(parsed.topLevel, 'Material')
  assert.equal(materials.length, 1)
  const mat = materials[0]
  const shading = mat.children.find((c) => c.name === 'ShadingModel')
  assert.equal(String(shading?.properties[0]), 'phong')

  // params through the loader
  const group = new FBXLoader().parse(buffer, '')
  const imported = (group.getObjectByName('Cube') as THREE.Mesh).material as THREE.MeshPhongMaterial
  assert.ok(imported, 'material bound to mesh')
  const diffuse = imported.color.convertLinearToSRGB()
  assert.ok(Math.abs(diffuse.r - 0.5) < 0.02, `diffuse.r ${diffuse.r}`)
  assert.ok(Math.abs(imported.opacity - 0.7) < 1e-3, `opacity ${imported.opacity}`)
})

test('roughness maps to a Shininess heuristic inside the addon', async () => {
  const rough = new THREE.MeshStandardMaterial({ name: 'r0', roughness: 0.1 })
  const glossy = new THREE.MeshStandardMaterial({ name: 'r1', roughness: 0.9 })
  const scene = new THREE.Scene()
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), rough))
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), glossy))

  const buffer = await new FBXExporter().parseAsync(scene)
  const group = new FBXLoader().parse(buffer, '')
  const phongA = (group.children[0] as THREE.Mesh).material as THREE.MeshPhongMaterial
  const phongB = (group.children[1] as THREE.Mesh).material as THREE.MeshPhongMaterial
  assert.ok(phongA.shininess > phongB.shininess, `smooth surface shinier: ${phongA.shininess} vs ${phongB.shininess}`)
})

test('embedded texture mode: Video node carries Content bytes, map binds', async () => {
  const { texture, bytes, name } = makeResolvedTexture()
  const material = new THREE.MeshStandardMaterial({ name: 'steel', map: texture })
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material)
  mesh.name = 'Cube'
  const scene = new THREE.Scene()
  scene.add(mesh)

  const buffer = await new FBXExporter().parseAsync(scene, {
    embedTextures: true,
    resolveTexture: (t) => (t === texture ? { name, bytes } : undefined),
  })
  const parsed = parseBinaryFbx(buffer)
  const videos = findChildren(parsed.topLevel, 'Video')
  assert.equal(videos.length, 1)
  const content = videos[0].children.find((c) => c.name === 'Content')
  assert.ok(content, 'Video.Content present')
  assert.deepEqual(Array.from(content!.properties[0] as Uint8Array), Array.from(bytes))

  const textures = findChildren(parsed.topLevel, 'Texture')
  assert.equal(textures.length, 1)
  const relative = textures[0].children.find((c) => c.name === 'RelativeFilename')
  assert.equal(String(relative?.properties[0]), name)

  // OP connections: texture → DiffuseColor, video → texture
  const connections = findNode(parsed.topLevel, 'Connections')!.children
  const opEdges = connections.filter((c) => String(c.properties[0]) === 'OP')
  const rels = opEdges.map((c) => String(c.properties[3]))
  assert.ok(rels.includes('DiffuseColor'), `DiffuseColor OP edge: ${rels}`)

  // and through the loader with the DOM shim
  const group = new FBXLoader().parse(buffer, '')
  const imported = (group.getObjectByName('Cube') as THREE.Mesh).material as THREE.MeshPhongMaterial
  assert.ok(imported.map, 'material.map bound after re-import')
})

test('package texture mode: no Content bytes, RelativeFilename references textures/', async () => {
  const { texture, bytes, name } = makeResolvedTexture()
  const material = new THREE.MeshStandardMaterial({ name: 'steel', map: texture })
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material)
  mesh.name = 'Cube'
  const scene = new THREE.Scene()
  scene.add(mesh)

  const buffer = await new FBXExporter().parseAsync(scene, {
    embedTextures: false,
    resolveTexture: (t) => (t === texture ? { name: `textures/${name}`, bytes } : undefined),
  })
  const parsed = parseBinaryFbx(buffer)
  const videos = findChildren(parsed.topLevel, 'Video')
  assert.equal(videos.length, 1)
  const content = videos[0].children.find((c) => c.name === 'Content')
  assert.ok(!content, 'no embedded Content in package mode')
  const textures = findChildren(parsed.topLevel, 'Texture')
  const relative = textures[0].children.find((c) => c.name === 'RelativeFilename')
  assert.match(String(relative?.properties[0]), /^textures\//)
})

test('compressed textures are skipped with a warning, never silent', async () => {
  const compressed = new THREE.CompressedTexture([], 4, 4)
  const material = new THREE.MeshStandardMaterial({ name: 'steel', map: compressed })
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material)
  mesh.name = 'Cube'
  const scene = new THREE.Scene()
  scene.add(mesh)

  const warnings: string[] = []
  const buffer = await new FBXExporter().parseAsync(scene, {
    embedTextures: true,
    resolveTexture: () => undefined,
    onWarning: (w) => warnings.push(w),
  })
  const parsed = parseBinaryFbx(buffer)
  assert.equal(findChildren(parsed.topLevel, 'Texture').length, 0)
  assert.equal(findChildren(parsed.topLevel, 'Video').length, 0)
  assert.ok(warnings.some((w) => /steel|compressed/i.test(w)), `warning present: ${warnings}`)

  // import still works — material with no map (three's default is null)
  const group = new FBXLoader().parse(buffer, '')
  const imported = (group.getObjectByName('Cube') as THREE.Mesh).material as THREE.MeshPhongMaterial
  assert.ok(imported)
  assert.ok(!imported.map, 'no map bound')
})

test('unresolvable texture (no resolveTexture hit) warns and drops the binding only', async () => {
  const texture = new THREE.Texture()
  texture.name = 'missing'
  const material = new THREE.MeshStandardMaterial({ name: 'steel', map: texture })
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material)
  const scene = new THREE.Scene()
  scene.add(mesh)

  const warnings: string[] = []
  const buffer = await new FBXExporter().parseAsync(scene, {
    embedTextures: true,
    resolveTexture: () => undefined,
    onWarning: (w) => warnings.push(w),
  })
  const parsed = parseBinaryFbx(buffer)
  assert.equal(findChildren(parsed.topLevel, 'Texture').length, 0)
  assert.ok(warnings.length > 0)
})

test('normal/emissive maps bind through their OP relationships', async () => {
  const { texture: baseTex, bytes: baseBytes, name: baseName } = makeResolvedTexture('steel_baseColor.png')
  const { texture: normalTex, bytes: normalBytes, name: normalName } = makeResolvedTexture('steel_normal.png')
  const { texture: emissiveTex, bytes: emissiveBytes, name: emissiveName } = makeResolvedTexture('steel_emissive.png')
  const byTexture = new Map<THREE.Texture, { name: string; bytes: Uint8Array }>([
    [baseTex, { name: baseName, bytes: baseBytes }],
    [normalTex, { name: normalName, bytes: normalBytes }],
    [emissiveTex, { name: emissiveName, bytes: emissiveBytes }],
  ])
  const material = new THREE.MeshStandardMaterial({
    name: 'steel',
    map: baseTex,
    normalMap: normalTex,
    emissiveMap: emissiveTex,
  })
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material)
  const scene = new THREE.Scene()
  scene.add(mesh)

  const buffer = await new FBXExporter().parseAsync(scene, {
    embedTextures: true,
    resolveTexture: (t) => byTexture.get(t),
  })
  const parsed = parseBinaryFbx(buffer)
  const connections = findNode(parsed.topLevel, 'Connections')!.children
  const rels = connections
    .filter((c) => String(c.properties[0]) === 'OP')
    .map((c) => String(c.properties[3]))
  for (const expected of ['DiffuseColor', 'NormalMap', 'EmissiveColor']) {
    assert.ok(rels.includes(expected), `${expected} OP edge (have ${rels})`)
  }
  assert.equal(findChildren(parsed.topLevel, 'Texture').length, 3)
  assert.equal(findChildren(parsed.topLevel, 'Video').length, 3)
})

test('multi-material mesh connects each material by polygon layer', async () => {
  const geometry = new THREE.BoxGeometry(1, 1, 1) // 6 groups
  const materials = [0, 1, 2].map((i) => new THREE.MeshStandardMaterial({ name: `mat${i}` }))
  const mesh = new THREE.Mesh(geometry, materials)
  mesh.name = 'MultiMat'
  const scene = new THREE.Scene()
  scene.add(mesh)

  const buffer = await new FBXExporter().parseAsync(scene)
  const parsed = parseBinaryFbx(buffer)
  const materialNodes = findChildren(parsed.topLevel, 'Material')
  assert.equal(materialNodes.length, 3)
  // OO edges material → model: the FBX SDK assigns no shader at all to a
  // material connected with OP (Maya 2023 reported 0 assigned shaders), and
  // Blender's exporter writes OO. One edge per material, in material-array
  // order — the ByPolygon layer indices index the connected materials in that
  // order (three's loader pairs them the same way).
  const connections = findNode(parsed.topLevel, 'Connections')!.children
  const materialEdges = connections.filter((c) => {
    const from = Number(c.properties[1])
    return materialNodes.some((m) => Number(m.properties[0]) === from)
  })
  assert.equal(materialEdges.length, 3)
  for (const edge of materialEdges) {
    assert.equal(String(edge.properties[0]), 'OO', `material edge is OO: ${JSON.stringify(edge.properties)}`)
    assert.equal(edge.properties.length, 3, 'OO edges carry no relationship string')
  }
})
