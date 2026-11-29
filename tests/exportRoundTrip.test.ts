// QAX-1 — the automated round-trip matrix: seven source scenes × {fbx, usdc}.
//
// Every cell exports through the app's `exportModel` and re-imports through the
// app's REAL loader path — the `fbx` loader definition (three's FBXLoader, the
// path `loaders/fbx.ts` uses) and the `usd` loader definition (the vendored
// USDCParser/USDComposer for crates) — then asserts names, geometry, transforms
// and materials/UVs, plus the honest notices. The external DCC/OpenUSD matrix
// lives in the changelog's Verification section.
//
// Textured cells need `domShim` (three's FBXLoader binds embedded textures
// through window.URL.createObjectURL + the DOM TextureLoader).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as path from 'node:path'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { exportModel, type ExportResult } from '../src/renderer/viewer/ModelExporter'
import { fbxLoader } from '../src/renderer/viewer/loaders/fbx'
import { plyLoader } from '../src/renderer/viewer/loaders/ply'
import './helpers/domShim.js'
import { crateLoaderDeps, vendoredUsd, type SpecView } from './helpers/usdcOracle.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const FIXTURES = path.join(ROOT, 'test-assets', 'fixtures')

// three's GLTFLoader resolves images through `self.URL` (a browser global).
const globals = globalThis as unknown as { self?: unknown }
globals.self ??= globalThis

const CRATE_MAGIC = 'PXR-USDC'
const FBX_MAGIC = 'Kaydara FBX Binary  '

// ---------------------------------------------------------------------------
// Source scenes
// ---------------------------------------------------------------------------

function mesh(
  geometry: THREE.BufferGeometry,
  material: THREE.Material | THREE.Material[],
  name: string,
): THREE.Mesh {
  const object = new THREE.Mesh(geometry, material)
  object.name = name
  return object
}

function plainCubeScene(): THREE.Object3D {
  const scene = new THREE.Scene()
  scene.add(mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshStandardMaterial({ name: 'Plain' }), 'Cube'))
  return scene
}

function parentedHierarchyScene(): THREE.Object3D {
  const scene = new THREE.Scene()
  const parent = new THREE.Group()
  parent.name = 'Parent'
  parent.position.set(0.5, 1.5, 2.5)
  parent.rotation.y = Math.PI / 2
  parent.scale.setScalar(2)
  const child = mesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ name: 'Steel', roughness: 0.4, metalness: 0.2 }),
    'Cube',
  )
  child.position.set(0, 0.5, 0)
  parent.add(child)
  scene.add(parent)
  return scene
}

function multiMaterialScene(): THREE.Object3D {
  const scene = new THREE.Scene()
  const geometry = new THREE.PlaneGeometry(1, 1)
  geometry.clearGroups()
  geometry.addGroup(0, 3, 0)
  geometry.addGroup(3, 3, 1)
  scene.add(mesh(geometry, [
    new THREE.MeshStandardMaterial({ name: 'Slate', roughness: 0.9 }),
    new THREE.MeshStandardMaterial({ name: 'Copper', metalness: 0.9, roughness: 0.2 }),
  ], 'Panel'))
  return scene
}

function vertexColoredScene(): THREE.Object3D {
  const scene = new THREE.Scene()
  const geometry = new THREE.BoxGeometry(1, 1, 1)
  const count = geometry.getAttribute('position').count
  const colors = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    colors[i * 3] = 1 - i / count
    colors[i * 3 + 1] = 0.5
    colors[i * 3 + 2] = i / count
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  scene.add(mesh(geometry, new THREE.MeshStandardMaterial({ name: 'Paint', vertexColors: true }), 'Tinted'))
  return scene
}

/** A GLB fixture, without its own wrapper group so node names stay short. */
async function glbScene(fileName: string): Promise<THREE.Object3D> {
  const bytes = readFileSync(path.join(FIXTURES, fileName))
  const gltf = await new GLTFLoader().parseAsync(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    '',
  )
  const scene = new THREE.Scene()
  for (const child of gltf.scene.children) scene.add(child)
  scene.updateMatrixWorld(true)
  return scene
}

/** The point-cloud PLY fixture, through the app's own ply loader. */
async function pointCloudScene(): Promise<THREE.Object3D> {
  const bytes = readFileSync(path.join(FIXTURES, 'points.ply'))
  const result = await plyLoader.load('points.ply', 'ply', {
    manager: new THREE.LoadingManager(),
    readSourceBuffer: async () =>
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    listUsdSidecars: async () => ({}),
  })
  assert.equal(result.kind, 'point-cloud')
  return result.object
}

// ---------------------------------------------------------------------------
// Import probes (the app's real loader paths)
// ---------------------------------------------------------------------------

interface ImportedMesh {
  name: string
  vertices: number
  hasUv: boolean
  hasNormal: boolean
  hasColor: boolean
  materialNames: string[]
  hasTextureMap: boolean
  worldPosition: THREE.Vector3
  /** The re-imported geometry (UV/position pairing checks read it directly). */
  geometry: THREE.BufferGeometry
}

interface Probe {
  names: string[]
  meshes: ImportedMesh[]
  points: number
}

function probe(object: THREE.Object3D): Probe {
  object.updateMatrixWorld(true)
  const names: string[] = []
  const meshes: ImportedMesh[] = []
  let points = 0
  object.traverse((child) => {
    names.push(child.name)
    if ((child as THREE.Mesh).isMesh === true) {
      const meshObject = child as THREE.Mesh
      const geometry = meshObject.geometry
      const materials = Array.isArray(meshObject.material) ? meshObject.material : [meshObject.material]
      meshes.push({
        name: meshObject.name,
        vertices: geometry.getAttribute('position')?.count ?? 0,
        hasUv: geometry.getAttribute('uv') !== undefined,
        hasNormal: geometry.getAttribute('normal') !== undefined,
        hasColor: geometry.getAttribute('color') !== undefined,
        materialNames: materials.filter(Boolean).map((entry) => entry.name),
        hasTextureMap: materials.some((entry) => Boolean((entry as THREE.MeshStandardMaterial).map)),
        worldPosition: meshObject.getWorldPosition(new THREE.Vector3()),
        geometry,
      })
      return
    }
    if ((child as THREE.Points).isPoints === true) points++
  })
  return { names, meshes, points }
}

interface Cell {
  sourceId: string
  format: 'fbx' | 'usdc'
  result: ExportResult
  bytes: Uint8Array
  probe: Probe
  /** Crate specs (vendored parser); empty for the FBX cells. */
  specs: Record<string, SpecView>
}

/** Primary export bytes: the single-file result, else the package's primary. */
function primaryBytes(result: ExportResult): Uint8Array {
  const single = result.data
  if (single !== undefined) {
    assert.ok(single instanceof Uint8Array, 'expected binary single-file export data')
    return single
  }
  const bundle = result.package
  assert.ok(bundle, 'export returned neither data nor a package')
  const primary = bundle.files.find((file) => file.relativePath === bundle.primaryPath)
  assert.ok(primary, `package primary ${bundle.primaryPath} missing`)
  assert.ok(primary.content instanceof Uint8Array, 'expected binary package primary')
  return primary.content
}

async function runCell(source: { id: string; build: () => Promise<THREE.Object3D> | THREE.Object3D }, format: 'fbx' | 'usdc'): Promise<Cell> {
  const object = await source.build()
  const result = await exportModel(object, format, 'export', format === 'fbx' ? { embedTextures: true } : undefined)
  assert.equal(result.format, format)
  const bytes = primaryBytes(result)

  if (format === 'fbx') {
    const loaded = await fbxLoader.load('export/model.fbx', 'fbx', {
      manager: new THREE.LoadingManager(),
      readSourceBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
      listUsdSidecars: async () => ({}),
    })
    return { sourceId: source.id, format, result, bytes, probe: probe(loaded.object), specs: {} }
  }

  const { USDCParser, usdLoader } = await vendoredUsd()
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  const loaded = await usdLoader.load('C:/export/model.usdc', 'usdc', crateLoaderDeps(buffer))
  const specs = new USDCParser().parseData(buffer).specsByPath
  return { sourceId: source.id, format, result, bytes, probe: probe(loaded.object), specs }
}

/**
 * The crate spec whose path ends with `suffix`. `exportModel` wraps the source
 * in an unnamed Group first, so the prim prefix depends on the exporter — the
 * assertions target the structure (the leaf path) instead.
 */
function spec(cell: Cell, suffix: string): SpecView {
  const matches = Object.keys(cell.specs).filter((specPath) => specPath.endsWith(suffix))
  assert.equal(matches.length, 1, `expected one spec ending with ${suffix}, got ${JSON.stringify(matches)}`)
  return cell.specs[matches[0]]
}

/** A binding relationship's target paths, as strings. */
function targetPaths(cell: Cell, suffix: string): string[] {
  const value = spec(cell, suffix).fields.targetPaths
  assert.ok(Array.isArray(value), `${suffix}: targetPaths is not a list`)
  return value.map((entry) => String(entry))
}

// ---------------------------------------------------------------------------
// The matrix
// ---------------------------------------------------------------------------

interface MatrixSource {
  id: string
  build: () => Promise<THREE.Object3D> | THREE.Object3D
  /** Node names both importers must reproduce. */
  names: string[]
  /** Imported mesh names → and the vertex count both importers expand to. */
  meshes: Record<string, number>
  check: (cell: Cell) => void
}

const expectPosition = (position: THREE.Vector3, x: number, y: number, z: number, label: string): void => {
  const expected = new THREE.Vector3(x, y, z)
  assert.ok(position.distanceTo(expected) < 1e-4, `${label} world position ${position.toArray()} != ${expected.toArray()}`)
}

const SOURCES: MatrixSource[] = [
  {
    id: 'plain-cube',
    build: plainCubeScene,
    names: ['Cube'],
    // Both importers expand indexed geometry to polygon-vertex soup: 12 triangles × 3.
    meshes: { Cube: 36 },
    check: (cell) => {
      const cube = cell.probe.meshes[0]
      expectPosition(cube.worldPosition, 0, 0, 0, 'Cube')
      assert.ok(cube.hasNormal, 'normals imported')
      if (cell.format === 'fbx') {
        assert.deepEqual(cube.materialNames, ['Plain'])
        return
      }
      assert.equal(spec(cell, '/Cube').fields.typeName, 'Mesh')
      assert.deepEqual(spec(cell, '/Cube.material:binding').fields.targetPaths, ['/Root/Looks/Plain'])
    },
  },
  {
    id: 'parented-hierarchy',
    build: parentedHierarchyScene,
    names: ['Parent', 'Cube'],
    meshes: { Cube: 36 },
    check: (cell) => {
      // parent T(0.5,1.5,2.5) · Ry(π/2) · S2 applied to the child's (0,0.5,0)
      expectPosition(cell.probe.meshes[0].worldPosition, 0.5, 2.5, 2.5, 'Cube')
      if (cell.format === 'fbx') return
      assert.equal(spec(cell, '/Parent/Cube').fields.typeName, 'Mesh')
      assert.ok(spec(cell, '/Parent.xformOp:transform'), 'the parent Xform carries its transform')
    },
  },
  {
    id: 'textured-cube',
    build: () => glbScene('textured-cube.glb'),
    names: ['TexturedCube'],
    meshes: { TexturedCube: 36 },
    check: (cell) => {
      const imported = cell.probe.meshes[0]
      assert.ok(imported.hasUv, 'UVs survive')
      if (cell.format === 'fbx') {
        // The embedded Video.Content PNG is decoded through the DOM shim.
        assert.ok(imported.hasTextureMap, 'the embedded texture binds to the re-imported material')
        assert.ok(imported.materialNames.includes('Checker'), `material names ${imported.materialNames}`)
        return
      }
      assert.equal(spec(cell, '.inputs:file').fields.default, 'textures/Checker_base.png')
      assert.ok(
        targetPaths(cell, '/TexturedCube.material:binding').every((path) => path.endsWith('/Looks/Checker')),
      )
    },
  },
  {
    id: 'uv-orientation',
    build: () => glbScene('uv-orientation-cube.glb'),
    names: ['UVProbe'],
    meshes: { UVProbe: 36 },
    check: (cell) => {
      const source = new THREE.BoxGeometry(1, 1, 1).getAttribute('uv')
      assert.equal(source.count, 24)
      if (cell.format === 'usdc') {
        // EXP-1 contract: PNGs ship unflipped, so a glTF (flipY === false)
        // texture's st carries v' = 1 - v.
        const st = spec(cell, '/UVProbe.primvars:st')
        const values = st.fields.default as Float32Array
        assert.equal(values.length, 48)
        const pairs = new Set<string>()
        for (let i = 0; i < values.length; i += 2) pairs.add(`${values[i]},${values[i + 1]}`)
        assert.deepEqual([...pairs].sort(), ['0,0', '0,1', '1,0', '1,1'])
        assert.equal(st.fields.interpolation, 'vertex')
        return
      }
      // EXP-1 contract, same as the USDC branch above: PNGs ship unflipped, so
      // a glTF (flipY === false) texture's UVs carry v' = 1 - v. UV values alone
      // cannot prove it (the unit square maps onto itself), so anchor on
      // geometry: the +X face's (x max, y min, z min) corner must sample the
      // texture's magenta top-left quadrant, i.e. arrive at uv (0, 1).
      const geometry = cell.probe.meshes[0].geometry
      const uv = geometry.getAttribute('uv')
      const normal = geometry.getAttribute('normal')
      const position = geometry.getAttribute('position')
      let corner: [number, number] | null = null
      for (let i = 0; i < uv.count; i++) {
        if (normal.getX(i) < 0.9 || position.getY(i) >= 0 || position.getZ(i) >= 0) continue
        corner = [uv.getX(i), uv.getY(i)]
        break
      }
      assert.ok(corner, 'the +X face corner survives the FBX round-trip')
      assert.ok(
        Math.abs(corner[0]) < 1e-6 && Math.abs(corner[1] - 1) < 1e-6,
        `+X (x max, y min, z min) corner uv (${corner[0]}, ${corner[1]}) must be (0, 1) under v' = 1 - v`,
      )
    },
  },
  {
    id: 'multi-material',
    build: multiMaterialScene,
    names: ['Panel'],
    meshes: { Panel: 6 },
    check: (cell) => {
      if (cell.format === 'fbx') {
        assert.deepEqual(cell.probe.meshes[0].materialNames, ['Slate', 'Copper'])
        assert.equal(cell.result.package, undefined, 'embedded mode is single-file')
        return
      }
      assert.ok(
        targetPaths(cell, '/Panel/Slate.material:binding').every((path) => path.endsWith('/Looks/Slate')),
      )
      assert.ok(
        targetPaths(cell, '/Panel/Copper.material:binding').every((path) => path.endsWith('/Looks/Copper')),
      )
      assert.equal(spec(cell, '/Panel.subsetFamily:materialBind:familyType').fields.default, 'partition')
    },
  },
  {
    id: 'vertex-colored',
    build: vertexColoredScene,
    names: ['Tinted'],
    meshes: { Tinted: 36 },
    check: (cell) => {
      if (cell.format === 'fbx') {
        assert.ok(cell.probe.meshes[0].hasColor, 'vertex colors survive')
        return
      }
      assert.equal((spec(cell, '/Tinted.primvars:displayColor').fields.default as Float32Array).length, 72)
    },
  },
  {
    id: 'point-cloud-ply',
    build: pointCloudScene,
    names: [],
    meshes: {},
    check: (cell) => {
      // Neither writer authors a Points object: the format has no primitive for
      // it. Both report the drop (never silent) — FBX keeps the node as an empty
      // transform so the hierarchy survives.
      assert.equal(cell.probe.meshes.length, 0, 'no mesh geometry is invented')
      assert.equal(cell.probe.points, 0)
      assert.match(cell.result.notice ?? '', /Points\).*was not exported/s)
    },
  },
]

for (const source of SOURCES) {
  for (const format of ['fbx', 'usdc'] as const) {
    test(`round-trip ${source.id} → ${format}`, async () => {
      const cell = await runCell(source, format)

      const magic = format === 'fbx' ? FBX_MAGIC : CRATE_MAGIC
      assert.equal(
        new TextDecoder().decode(cell.bytes.subarray(0, magic.length)),
        magic,
        'export carries the format magic',
      )

      for (const name of source.names) {
        assert.ok(cell.probe.names.includes(name), `node '${name}' survived in ${JSON.stringify(cell.probe.names)}`)
      }
      assert.deepEqual(
        cell.probe.meshes.map((entry) => `${entry.name}:${entry.vertices}`).sort(),
        Object.entries(source.meshes).map(([name, vertices]) => `${name}:${vertices}`).sort(),
      )
      for (const entry of cell.probe.meshes) {
        assert.ok(entry.hasNormal, `${entry.name} has normals`)
      }

      source.check(cell)
    })
  }
}

// ---------------------------------------------------------------------------
// The never-silent contract, per format
// ---------------------------------------------------------------------------

/** The Point-cloud source is the one cell both writers cannot represent. */
function pointCloudSource(): MatrixSource {
  const source = SOURCES.find((entry) => entry.id === 'point-cloud-ply')
  assert.ok(source, 'the matrix must contain the point-cloud source')
  return source
}

test('matrix: a Points object is dropped, and the drop is reported per format', async () => {
  const usdc = await runCell(pointCloudSource(), 'usdc')
  assert.match(usdc.result.notice ?? '', /Points\).*was not exported/s, 'USDC names the dropped object')

  // FBX writes no point geometry either, and names the drop the same way; the
  // node itself survives as an empty transform so children keep their world
  // transforms. The registry's `accepts(caps)` gate still keeps the export
  // panel honest for point clouds before the export runs.
  const fbx = await runCell(pointCloudSource(), 'fbx')
  assert.match(fbx.result.notice ?? '', /Points\).*was not exported/s, 'FBX names the dropped object')
  assert.equal(fbx.probe.meshes.length + fbx.probe.points, 0, 'no geometry is invented for the dropped points')
})
