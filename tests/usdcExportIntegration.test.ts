// USDC-3 — app integration: `exportModel(scene, 'usdc')` performs a real crate
// export. A scene that references no external texture (untextured or
// vertex-colored — the common case) is a single `model.usdc`; one that does is
// a package (`model.usdc` + `textures/`), and the registry carries the same
// never-silent dropped-content warning mechanism as FBX-4.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as path from 'node:path'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { exportModel } from '../src/renderer/viewer/ModelExporter'
import './helpers/domShim.js'
import { vendoredUsd } from './helpers/usdcOracle.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const FIXTURE = path.join(ROOT, 'test-assets', 'fixtures', 'textured-cube.glb')

// three's GLTFLoader resolves images through `self.URL` (a browser global).
const globals = globalThis as unknown as { self?: unknown }
globals.self ??= globalThis

const CRATE_MAGIC = 'PXR-USDC'

function cubeScene(material: THREE.Material, vertexColors = false): THREE.Scene {
  const scene = new THREE.Scene()
  const geometry = new THREE.BoxGeometry(1, 1, 1)
  if (vertexColors) {
    const count = geometry.getAttribute('position').count
    geometry.setAttribute(
      'color',
      new THREE.BufferAttribute(new Float32Array(count * 3).fill(0.25), 3)
    )
  }
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'Cube'
  scene.add(mesh)
  return scene
}

function canvasTexture(name: string, flipY = true): THREE.Texture {
  const canvas = document.createElement('canvas')
  canvas.width = 4
  canvas.height = 4
  const texture = new THREE.Texture(canvas)
  texture.name = name
  texture.flipY = flipY
  return texture
}

async function texturedCubeScene(): Promise<THREE.Scene> {
  const bytes = readFileSync(FIXTURE)
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  const gltf = await new GLTFLoader().parseAsync(buffer as ArrayBuffer, '')
  const scene = new THREE.Scene()
  for (const child of gltf.scene.children) scene.add(child)
  scene.updateMatrixWorld(true)
  return scene
}

function asBytes(data: Uint8Array | string | undefined): Uint8Array {
  assert.ok(data instanceof Uint8Array, 'expected binary export data')
  return data
}

// ---------------------------------------------------------------------------
// Single-file vs package
// ---------------------------------------------------------------------------

test('exportModel usdc: an untextured scene is a single .usdc crate', async () => {
  const scene = cubeScene(new THREE.MeshStandardMaterial({ name: 'Plain' }))
  const result = await exportModel(scene, 'usdc')

  assert.equal(result.format, 'usdc')
  assert.equal(result.package, undefined, 'no external textures → no package')
  const bytes = asBytes(result.data)
  assert.equal(new TextDecoder().decode(bytes.subarray(0, 8)), CRATE_MAGIC)
  assert.equal(result.notice, undefined, `unexpected notice: ${result.notice}`)
})

test('exportModel usdc: a vertex-colored scene is still a single .usdc crate', async () => {
  const scene = cubeScene(new THREE.MeshStandardMaterial({ name: 'Paint' }), true)
  const result = await exportModel(scene, 'usdc')

  assert.equal(result.package, undefined)
  const bytes = asBytes(result.data)
  assert.equal(new TextDecoder().decode(bytes.subarray(0, 8)), CRATE_MAGIC)

  const { USDCParser } = await vendoredUsd()
  const specs = new USDCParser().parseData(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  ).specsByPath
  const paths = Object.keys(specs)
  const displayColor = paths.find((p) => p.endsWith('.primvars:displayColor'))
  assert.ok(displayColor, `expected a displayColor primvar in ${JSON.stringify(paths)}`)
})

test('exportModel usdc: a textured scene becomes a package with textures/', async () => {
  const result = await exportModel(await texturedCubeScene(), 'usdc')

  assert.equal(result.format, 'usdc')
  const bundle = result.package
  assert.ok(bundle, 'textures are external to a crate → package')
  assert.equal(bundle.primaryPath, 'model.usdc')

  const crate = bundle.files.find((file) => file.relativePath === 'model.usdc')
  assert.ok(crate, 'model.usdc is the package primary')
  const crateBytes = asBytes(crate.content)
  assert.equal(new TextDecoder().decode(crateBytes.subarray(0, 8)), CRATE_MAGIC)

  const texture = bundle.files.find((file) => file.relativePath === 'textures/Checker_base.png')
  assert.ok(texture, `expected a texture sidecar, got ${JSON.stringify(bundle.files.map((f) => f.relativePath))}`)
  const textureBytes = asBytes(texture.content)
  assert.deepEqual([...textureBytes.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], 'sidecar is a PNG')
})

// ---------------------------------------------------------------------------
// Vendored-parser round-trip inside the app path
// ---------------------------------------------------------------------------

test('exportModel usdc: the crate round-trips through the vendored parser', async () => {
  const result = await exportModel(cubeScene(new THREE.MeshStandardMaterial({ name: 'Steel', roughness: 0.3 })), 'usdc')
  const bytes = asBytes(result.data)
  const { USDCParser } = await vendoredUsd()
  const parsed = new USDCParser().parseData(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  )
  const specs = parsed.specsByPath
  const paths = Object.keys(specs)

  const cubePath = paths.find((p) => p.endsWith('/Cube'))
  assert.ok(cubePath, `expected a Cube prim, got ${JSON.stringify(paths)}`)
  assert.equal(specs[cubePath].fields.typeName, 'Mesh')
  const binding = paths.find((p) => p.endsWith('.material:binding'))
  assert.ok(binding, 'the mesh is bound to its material')
  assert.deepEqual(specs[binding].fields.targetPaths, ['/Root/Looks/Steel'])
  const roughness = paths.find((p) => p.endsWith('.inputs:roughness'))
  assert.ok(roughness, 'the UsdPreviewSurface graph is authored')
  assert.equal(Math.round((specs[roughness].fields.default as number) * 100) / 100, 0.3)
})

test('exportModel usdc: a textured scene references its sidecar and binds the material', async () => {
  const result = await exportModel(await texturedCubeScene(), 'usdc')
  const bundle = result.package
  assert.ok(bundle)
  const crateBytes = asBytes(bundle.files.find((f) => f.relativePath === 'model.usdc')?.content)

  const { USDCParser } = await vendoredUsd()
  const specs = new USDCParser().parseData(
    crateBytes.buffer.slice(crateBytes.byteOffset, crateBytes.byteOffset + crateBytes.byteLength) as ArrayBuffer
  ).specsByPath
  const paths = Object.keys(specs)

  const file = paths.find((p) => p.endsWith('.inputs:file'))
  assert.ok(file, `expected an asset input, got ${JSON.stringify(paths)}`)
  assert.equal(specs[file].fields.default, 'textures/Checker_base.png')
  assert.ok(paths.some((p) => p.endsWith('.info:id') && specs[p].fields.default === 'UsdUVTexture'))
  assert.ok(paths.some((p) => p.endsWith('.material:binding')))
})

// ---------------------------------------------------------------------------
// Honest notices (never silent)
// ---------------------------------------------------------------------------

test('exportModel usdc: unsupported texture slots are reported in the notice', async () => {
  const material = new THREE.MeshStandardMaterial({ name: 'Rough' })
  material.bumpMap = canvasTexture('bump')
  const result = await exportModel(cubeScene(material), 'usdc')

  assert.equal(result.package, undefined, 'a bump map is not referenced by UsdPreviewSurface')
  assert.match(result.notice ?? '', /bumpMap has no UsdPreviewSurface input/)
})

test('exportModel usdc: compressed textures are skipped with a notice', async () => {
  const material = new THREE.MeshStandardMaterial({ name: 'Compressed' })
  material.map = new THREE.CompressedTexture([], 4, 4)
  const result = await exportModel(cubeScene(material), 'usdc')

  assert.equal(result.package, undefined)
  assert.match(result.notice ?? '', /compressed texture\(s\) could not be transferred/)
})

test('exportModel usdc: non-mesh objects are reported, never silently dropped', async () => {
  const scene = cubeScene(new THREE.MeshStandardMaterial({ name: 'Plain' }))
  const light = new THREE.PointLight()
  light.name = 'Key'
  scene.add(light)
  const result = await exportModel(scene, 'usdc')

  assert.match(result.notice ?? '', /Key.*was not exported/s)
  const bytes = asBytes(result.data)
  const { USDCParser } = await vendoredUsd()
  const paths = Object.keys(new USDCParser().parseData(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  ).specsByPath)
  assert.ok(!paths.some((p) => p.endsWith('/Key')), 'the light is not authored')
})
