// USDC-2 — the scene serializer: THREE scene → crate prim tree, read back
// through the app's own `usd` loader path, then through OpenUSD (usd-core,
// dev-only) as the strict oracle. Covers the FBX-2 parented-cube scene and
// `textured-cube.glb` (materials, texture asset paths, st orientation).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import * as path from 'node:path'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { USDCExporter } from '../src/renderer/viewer/export/usdc/USDCExporter'
import { collectTextureExports } from '../src/renderer/viewer/exportUtils'
import './helpers/domShim.js'
import {
  crateLoaderDeps,
  openWithUsdCore,
  runComplianceCheck,
  usdCoreAvailable,
  vendoredUsd,
  type SpecView,
} from './helpers/usdcOracle.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const FIXTURE = path.join(ROOT, 'test-assets', 'fixtures', 'textured-cube.glb')

// three's GLTFLoader resolves images through `self.URL` (a browser global).
const globals = globalThis as unknown as { self?: unknown }
globals.self ??= globalThis

/** FBX-2's scene: a rotated, scaled, translated parent holding one mesh. */
function parentedCubeScene(vertexColors = false): THREE.Scene {
  const scene = new THREE.Scene()
  scene.name = 'Scene'

  const parent = new THREE.Group()
  parent.name = 'Parent'
  parent.position.set(0.5, 1.5, 2.5)
  parent.rotation.y = Math.PI / 2
  parent.scale.setScalar(2)
  scene.add(parent)

  const geometry = new THREE.BoxGeometry(1, 1, 1)
  if (vertexColors) {
    const count = geometry.getAttribute('position').count
    geometry.setAttribute(
      'color',
      new THREE.BufferAttribute(new Float32Array(count * 3).fill(0.5), 3)
    )
  }
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({ name: 'Steel', roughness: 0.4, metalness: 0.2 })
  )
  mesh.name = 'Cube'
  mesh.position.set(0, 0.5, 0)
  parent.add(mesh)
  return scene
}

/** `textured-cube.glb` without its own wrapper group, so paths stay short. */
async function texturedCubeScene(): Promise<THREE.Scene> {
  const bytes = readFileSync(FIXTURE)
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  const gltf = await new GLTFLoader().parseAsync(buffer as ArrayBuffer, '')
  const scene = new THREE.Scene()
  scene.name = 'Scene'
  for (const child of gltf.scene.children) scene.add(child)
  scene.updateMatrixWorld(true)
  return scene
}

/** Exports a scene the way the app does: textures resolved to sidecar bytes. */
async function exportScene(
  scene: THREE.Scene,
  extra: { onWarning?: (message: string) => void } = {}
): Promise<{ crate: ArrayBuffer; textureFiles: Map<string, Uint8Array>; referenced: string[] }> {
  const textureMap = await collectTextureExports(scene, 'textures')
  const textureFiles = new Map<string, Uint8Array>()
  const referenced: string[] = []
  const crate = await new USDCExporter().parseAsync(scene, {
    resolveTexture: (texture: THREE.Texture) => {
      const entry = textureMap.get(texture)
      if (!entry) return undefined
      textureFiles.set(entry.relativePath, entry.data)
      referenced.push(entry.relativePath)
      return { name: entry.relativePath.replace(/^textures\//, ''), bytes: entry.data }
    },
    onWarning: extra.onWarning,
  })
  return { crate, textureFiles, referenced }
}

/** Fields of the spec at `path` (an attribute's are `default`, `typeName`, …). */
function fieldsOf(specs: Record<string, SpecView>, specPath: string): Record<string, unknown> {
  const spec = specs[specPath]
  assert.ok(spec, `missing spec ${specPath}`)
  return spec.fields
}

/** Writes a crate (plus its texture sidecars) into a fresh temp folder. */
function writePackage(crate: ArrayBuffer, textures: Map<string, Uint8Array>): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'usdc-scene-'))
  const cratePath = path.join(dir, 'model.usdc')
  writeFileSync(cratePath, Buffer.from(crate))
  for (const [relativePath, data] of textures) {
    mkdirSync(path.dirname(path.join(dir, relativePath)), { recursive: true })
    writeFileSync(path.join(dir, relativePath), Buffer.from(data))
  }
  return cratePath
}

// ---------------------------------------------------------------------------
// Vendored reader (the app's own path)
// ---------------------------------------------------------------------------

test('scene export: prim tree, transforms and mesh attributes round-trip', async () => {
  const { crate } = await exportScene(parentedCubeScene(true))
  const { USDCParser } = await vendoredUsd()
  const parser = new USDCParser()
  const specs = parser.parseData(crate).specsByPath

  assert.deepEqual(Object.keys(specs).sort(), [
    '/Scene',
    '/Scene/Looks',
    '/Scene/Looks/Steel',
    '/Scene/Looks/Steel/Shader',
    '/Scene/Looks/Steel/Shader.info:id',
    '/Scene/Looks/Steel/Shader.inputs:diffuseColor',
    '/Scene/Looks/Steel/Shader.inputs:emissiveColor',
    '/Scene/Looks/Steel/Shader.inputs:metallic',
    '/Scene/Looks/Steel/Shader.inputs:opacity',
    '/Scene/Looks/Steel/Shader.inputs:roughness',
    '/Scene/Looks/Steel/Shader.outputs:surface',
    '/Scene/Looks/Steel.outputs:surface',
    '/Scene/Parent',
    '/Scene/Parent.xformOp:transform',
    '/Scene/Parent.xformOpOrder',
    '/Scene/Parent/Cube',
    '/Scene/Parent/Cube.extent',
    '/Scene/Parent/Cube.faceVertexCounts',
    '/Scene/Parent/Cube.faceVertexIndices',
    '/Scene/Parent/Cube.material:binding',
    '/Scene/Parent/Cube.normals',
    '/Scene/Parent/Cube.points',
    '/Scene/Parent/Cube.primvars:displayColor',
    '/Scene/Parent/Cube.primvars:st',
    '/Scene/Parent/Cube.xformOp:transform',
    '/Scene/Parent/Cube.xformOpOrder',
    '/',
  ].sort())

  assert.deepEqual(fieldsOf(specs, '/'), {
    primChildren: ['Scene'],
    defaultPrim: 'Scene',
    metersPerUnit: 1,
    upAxis: 'Y',
  })
  assert.deepEqual(fieldsOf(specs, '/Scene'), {
    primChildren: ['Looks', 'Parent'],
    specifier: 0,
    typeName: 'Xform',
  })
  assert.deepEqual(fieldsOf(specs, '/Scene/Parent/Cube').typeName, 'Mesh')
  assert.deepEqual(fieldsOf(specs, '/Scene/Looks/Steel').typeName, 'Material')

  // Parent transform: translate (0.5, 1.5, 2.5) with a 90° Y rotation, x2 scale.
  const parentMatrix = fieldsOf(specs, '/Scene/Parent.xformOp:transform').default as number[]
  assert.equal(parentMatrix.length, 16)
  assert.deepEqual(
    parentMatrix.slice(12, 15).map((value) => Math.round(value * 1e6) / 1e6),
    [0.5, 1.5, 2.5]
  )
  assert.equal(fieldsOf(specs, '/Scene/Parent.xformOp:transform').typeName, 'matrix4d')
  assert.deepEqual(fieldsOf(specs, '/Scene/Parent.xformOpOrder').default, ['xformOp:transform'])
  assert.equal(fieldsOf(specs, '/Scene/Parent.xformOpOrder').variability, 1)
  // The mesh's own local matrix (it sits 0.5 above the parent's origin).
  const cubeMatrix = fieldsOf(specs, '/Scene/Parent/Cube.xformOp:transform').default as number[]
  assert.deepEqual(cubeMatrix.slice(12, 15), [0, 0.5, 0])

  // Geometry: 24 box vertices, 12 triangles.
  assert.equal((fieldsOf(specs, '/Scene/Parent/Cube.points').default as Float32Array).length, 72)
  assert.equal(fieldsOf(specs, '/Scene/Parent/Cube.points').typeName, 'point3f[]')
  const counts = fieldsOf(specs, '/Scene/Parent/Cube.faceVertexCounts').default as Int32Array
  assert.equal(counts.length, 12)
  assert.deepEqual([...new Set(counts)], [3])
  const indices = fieldsOf(specs, '/Scene/Parent/Cube.faceVertexIndices').default as Int32Array
  assert.equal(indices.length, 36)
  assert.ok(Math.max(...indices) < 24, 'indices stay inside the point range')
  assert.equal((fieldsOf(specs, '/Scene/Parent/Cube.normals').default as Float32Array).length, 72)
  assert.equal(fieldsOf(specs, '/Scene/Parent/Cube.normals').interpolation, 'vertex')
  assert.equal(fieldsOf(specs, '/Scene/Parent/Cube.primvars:st').interpolation, 'vertex')
  assert.deepEqual([...(fieldsOf(specs, '/Scene/Parent/Cube.extent').default as Float32Array)], [
    -0.5, -0.5, -0.5, 0.5, 0.5, 0.5,
  ])
  assert.equal(
    (fieldsOf(specs, '/Scene/Parent/Cube.primvars:displayColor').default as Float32Array).length,
    72
  )

  // Material binding + UsdPreviewSurface graph.
  assert.deepEqual(fieldsOf(specs, '/Scene/Parent/Cube.material:binding').targetPaths, [
    '/Scene/Looks/Steel',
  ])
  assert.equal(fieldsOf(specs, '/Scene/Parent/Cube.material:binding').variability, 1)
  assert.equal(fieldsOf(specs, '/Scene/Looks/Steel/Shader.info:id').default, 'UsdPreviewSurface')
  assert.equal(fieldsOf(specs, '/Scene/Looks/Steel/Shader.info:id').variability, 1)
  assert.deepEqual(fieldsOf(specs, '/Scene/Looks/Steel/Shader.inputs:diffuseColor').default, [
    1, 1, 1,
  ])
  assert.deepEqual(fieldsOf(specs, '/Scene/Looks/Steel.outputs:surface').connectionPaths, [
    '/Scene/Looks/Steel/Shader.outputs:surface',
  ])
})

test('scene export: the app usd loader path composes the hierarchy', async () => {
  const { crate } = await exportScene(parentedCubeScene())
  const { usdLoader } = await vendoredUsd()
  const result = await usdLoader.load('C:/fixtures/model.usdc', 'usdc', crateLoaderDeps(crate))
  assert.equal(result.kind, 'scene')

  const names: string[] = []
  const meshes: THREE.Mesh[] = []
  result.object.traverse((node: THREE.Object3D) => {
    names.push(node.name)
    if ((node as THREE.Mesh).isMesh) meshes.push(node as THREE.Mesh)
  })
  assert.ok(names.includes('Parent'), `expected Parent in ${JSON.stringify(names)}`)
  assert.ok(names.includes('Cube'), `expected Cube in ${JSON.stringify(names)}`)
  assert.equal(meshes.length, 1)
  // The composer triangulates into a per-corner buffer (12 triangles × 3), so
  // the re-imported geometry is expanded rather than indexed.
  assert.equal(meshes[0].geometry.getAttribute('position').count, 36)
  assert.equal(meshes[0].geometry.getIndex(), null)
  assert.equal(meshes[0].geometry.getAttribute('normal').count, 36)
  // The composer builds its own MeshPhysicalMaterial from the UsdPreviewSurface
  // shader (it does not carry the USD material name), so the check is that our
  // authored shader inputs arrived: roughness 0.4 / metalness 0.2.
  const material = meshes[0].material as THREE.MeshStandardMaterial
  assert.equal(Math.round(material.roughness * 100) / 100, 0.4)
  assert.equal(Math.round(material.metalness * 100) / 100, 0.2)
})

test('scene export: an empty root still yields the minimal defaultPrim layer', async () => {
  const scene = new THREE.Scene()
  scene.name = 'Scene'
  const { crate } = await exportScene(scene)
  const { USDCParser } = await vendoredUsd()
  const parsed = new USDCParser().parseData(crate)
  assert.deepEqual(Object.keys(parsed.specsByPath), ['/', '/Scene'])
  assert.deepEqual(parsed.specsByPath['/'].fields, {
    primChildren: ['Scene'],
    defaultPrim: 'Scene',
    metersPerUnit: 1,
    upAxis: 'Y',
  })
  assert.deepEqual(parsed.specsByPath['/Scene'].fields, { specifier: 0, typeName: 'Xform' })
})

test('scene export: non-mesh objects and empty meshes are reported, never silent', async () => {
  const scene = parentedCubeScene()
  const points = new THREE.Points(new THREE.BufferGeometry())
  points.geometry.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array(9), 3)
  )
  scene.add(points)
  const emptyMesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial())
  emptyMesh.name = 'Hollow'
  scene.add(emptyMesh)

  const warnings: string[] = []
  const { crate } = await exportScene(scene, { onWarning: (w) => warnings.push(w) })
  assert.ok(warnings.some((w) => /Points/.test(w)), `expected a Points warning, got ${warnings}`)
  assert.ok(
    warnings.some((w) => /Hollow.*no vertices/.test(w)),
    `expected a Hollow warning, got ${warnings}`
  )

  const { USDCParser } = await vendoredUsd()
  const specs = new USDCParser().parseData(crate).specsByPath
  assert.ok(!('/Scene/Hollow' in specs), 'an empty mesh must not be authored')
})

test('scene export: a multi-material mesh partitions into GeomSubsets', async () => {
  const scene = new THREE.Scene()
  scene.name = 'Scene'
  const geometry = new THREE.PlaneGeometry(1, 1)
  geometry.clearGroups()
  geometry.addGroup(0, 3, 0)
  geometry.addGroup(3, 3, 1)
  const mesh = new THREE.Mesh(geometry, [
    new THREE.MeshStandardMaterial({ name: 'Slate' }),
    new THREE.MeshStandardMaterial({ name: 'Copper' }),
  ])
  mesh.name = 'Panel'
  scene.add(mesh)

  const { crate } = await exportScene(scene)
  const { USDCParser } = await vendoredUsd()
  const specs = new USDCParser().parseData(crate).specsByPath

  assert.equal(fieldsOf(specs, '/Scene/Panel').typeName, 'Mesh')
  assert.ok(!('/Scene/Panel.material:binding' in specs), 'the mesh itself is unbound')
  assert.equal(fieldsOf(specs, '/Scene/Panel.subsetFamily:materialBind:familyType').default, 'partition')
  assert.equal(fieldsOf(specs, '/Scene/Panel/Slate').typeName, 'GeomSubset')
  assert.deepEqual([...(fieldsOf(specs, '/Scene/Panel/Slate.indices').default as Int32Array)], [0])
  assert.deepEqual(fieldsOf(specs, '/Scene/Panel/Slate.material:binding').targetPaths, [
    '/Scene/Looks/Slate',
  ])
  assert.deepEqual([...(fieldsOf(specs, '/Scene/Panel/Copper.indices').default as Int32Array)], [1])
  assert.deepEqual(fieldsOf(specs, '/Scene/Panel/Copper.material:binding').targetPaths, [
    '/Scene/Looks/Copper',
  ])
})

// ---------------------------------------------------------------------------
// textured-cube.glb: materials, asset paths, st orientation
// ---------------------------------------------------------------------------

test('textured-cube.glb: material graph and texture reference round-trip', async () => {
  const source = await texturedCubeScene()
  const { crate, textureFiles, referenced } = await exportScene(source)
  assert.deepEqual(referenced, ['textures/Checker_base.png'])
  assert.ok(textureFiles.has('textures/Checker_base.png'), 'texture bytes collected')

  const { USDCParser } = await vendoredUsd()
  const specs = new USDCParser().parseData(crate).specsByPath

  const meshPath = '/Scene/TexturedCube'
  assert.equal(fieldsOf(specs, `${meshPath}`).typeName, 'Mesh')
  assert.deepEqual(fieldsOf(specs, `${meshPath}.material:binding`).targetPaths, [
    '/Scene/Looks/Checker',
  ])

  const shaderPath = '/Scene/Looks/Checker/Shader'
  assert.equal(fieldsOf(specs, `${shaderPath}.info:id`).default, 'UsdPreviewSurface')
  assert.deepEqual(fieldsOf(specs, `${shaderPath}.inputs:diffuseColor`).connectionPaths, [
    '/Scene/Looks/Checker/Tex_Checker_base.outputs:rgb',
  ])

  const texturePath = '/Scene/Looks/Checker/Tex_Checker_base'
  assert.equal(fieldsOf(specs, `${texturePath}.info:id`).default, 'UsdUVTexture')
  assert.equal(fieldsOf(specs, `${texturePath}.inputs:file`).default, 'textures/Checker_base.png')
  assert.equal(fieldsOf(specs, `${texturePath}.inputs:file`).typeName, 'asset')
  assert.deepEqual(fieldsOf(specs, `${texturePath}.inputs:st`).connectionPaths, [
    '/Scene/Looks/Checker/stReader.outputs:result',
  ])

  const readerPath = '/Scene/Looks/Checker/stReader'
  assert.equal(fieldsOf(specs, `${readerPath}.info:id`).default, 'UsdPrimvarReader_float2')
  assert.equal(fieldsOf(specs, `${readerPath}.inputs:varname`).typeName, 'string')
  // The value itself is asserted through the OpenUSD oracle: the vendored
  // parser indexes the STRINGS section from the section start (count word
  // included), so it reads a String value one entry early.
  assert.equal(fieldsOf(specs, `${readerPath}.inputs:varname`).default, '')

  // flipY === false (glTF, top-origin): the EXP-1 contract says the PNG ships
  // unflipped and `st` carries v' = 1 − v instead.
  const sourceUv = source.getObjectByName('TexturedCube') as THREE.Mesh
  const uv = sourceUv.geometry.getAttribute('uv')
  const st = fieldsOf(specs, `${meshPath}.primvars:st`).default as Float32Array
  assert.equal(st.length, uv.count * 2)
  for (let i = 0; i < uv.count; i++) {
    assert.equal(st[i * 2], uv.getX(i), `u preserved at vertex ${i}`)
    assert.ok(Math.abs(st[i * 2 + 1] - (1 - uv.getY(i))) < 1e-6, `v flipped at vertex ${i}`)
  }
})

// ---------------------------------------------------------------------------
// OpenUSD oracle (strict reader)
// ---------------------------------------------------------------------------

test('usd-core: the exported scene matches the flattened stage facts', { skip: !usdCoreAvailable() }, async () => {
  const { crate, textureFiles } = await exportScene(parentedCubeScene(true))
  const stage = openWithUsdCore(writePackage(crate, textureFiles))

  assert.equal(stage.defaultPrim, '/Scene')
  assert.equal(stage.defaultType, 'Xform')
  assert.equal(stage.metersPerUnit, 1)
  assert.equal(stage.upAxis, 'Y')
  assert.deepEqual(stage.prims, [
    ['/Scene', 'Xform'],
    ['/Scene/Looks', ''],
    ['/Scene/Looks/Steel', 'Material'],
    ['/Scene/Looks/Steel/Shader', 'Shader'],
    ['/Scene/Parent', 'Xform'],
    ['/Scene/Parent/Cube', 'Mesh'],
  ])
  assert.deepEqual(stage.bindings, { '/Scene/Parent/Cube': '/Scene/Looks/Steel' })
  assert.equal(stage.points['/Scene/Parent/Cube'], 24)
  assert.deepEqual(stage.extent['/Scene/Parent/Cube'], [
    [-0.5, -0.5, -0.5],
    [0.5, 0.5, 0.5],
  ])
  assert.equal(stage.st['/Scene/Parent/Cube'].length, 24)
})

test('usd-core: the textured export passes the compliance check', { skip: !usdCoreAvailable() }, async () => {
  const { crate, textureFiles, referenced } = await exportScene(await texturedCubeScene())
  assert.ok(referenced.length > 0, 'the crate must reference an external texture')
  const cratePath = writePackage(crate, textureFiles)

  const verdict = runComplianceCheck(cratePath)
  assert.equal(verdict.status, 0, verdict.output)
  assert.match(verdict.output, /OK: crate opens, compliance is clean/)

  const stage = openWithUsdCore(cratePath)
  assert.deepEqual(stage.bindings, { '/Scene/TexturedCube': '/Scene/Looks/Checker' })
  assert.equal(stage.points['/Scene/TexturedCube'], 24)
  assert.deepEqual(stage.varname, { '/Scene/Looks/Checker/stReader': 'st' })
  assert.equal(stage.st['/Scene/TexturedCube'].length, 24)
})
