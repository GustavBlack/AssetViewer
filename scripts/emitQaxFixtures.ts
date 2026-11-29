// Emits the QAX-1 matrix artifacts the headless DCC scripts consume, so the
// changelog's Verification table is measured on real files rather than on the
// in-process round-trip alone.
//
//   npx tsx scripts/emitQaxFixtures.ts --out .scratch-verify/qax
//
// Per source id (plain, parented, multi-material, vertex-colored, textured,
// uv-orientation) into <out>/<id>/:
//   model.fbx                    binary 7400, textures embedded (Video.Content)
//   model.usdc                   crate, textures referenced externally
//   textures/<Material>_base.png the referenced sidecar (package layout)
//
// The GLB sources are read directly (JSON chunk + BIN chunk + the embedded
// PNG bytes) instead of through GLTFLoader: Node has no image pipeline, and the
// DCC pixel check needs the fixture's REAL texture bytes on disk.

import * as fs from 'fs'
import * as path from 'path'
import { fileURLToPath } from 'node:url'
import * as THREE from 'three'
import { FBXExporter } from '../src/renderer/viewer/export/fbx/FBXExporter.js'
import { USDCExporter } from '../src/renderer/viewer/export/usdc/USDCExporter.js'

interface TextureEntry {
  name: string
  bytes: Uint8Array
}

type TextureRegistry = Map<THREE.Texture, TextureEntry>

interface BuiltSource {
  root: THREE.Object3D
  textures: TextureRegistry
}

interface QaxSource {
  id: string
  build(): BuiltSource
}

// ---------------------------------------------------------------------------
// GLB reading (JSON + BIN chunk, no loader)
// ---------------------------------------------------------------------------

interface GlbAccessor {
  bufferView: number
  componentType: number
  count: number
  type: string
}

interface GlbBufferView {
  byteOffset?: number
  byteLength: number
}

interface GlbPrimitive {
  attributes: Record<string, number>
  indices?: number
}

interface GlbMesh {
  name?: string
  primitives: GlbPrimitive[]
}

interface GlbMaterial {
  name?: string
}

interface GlbImage {
  bufferView: number
  mimeType?: string
  name?: string
}

interface GlbJson {
  meshes?: GlbMesh[]
  materials?: GlbMaterial[]
  accessors?: GlbAccessor[]
  bufferViews?: GlbBufferView[]
  images?: GlbImage[]
}

const GLB_MAGIC = 0x46546c67 // 'glTF'
const GLB_JSON_CHUNK = 0x4e4f534a
const GLB_BIN_CHUNK = 0x004e4942
const COMPONENT_FLOAT = 5126
const COMPONENT_UINT16 = 5123

function readGlb(filePath: string): { json: GlbJson; bin: Uint8Array } {
  const bytes = new Uint8Array(fs.readFileSync(filePath))
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint32(0, true) !== GLB_MAGIC) {
    throw new Error(`${filePath}: not a GLB (magic ${view.getUint32(0, true).toString(16)})`)
  }
  let offset = 12
  let json: GlbJson | undefined
  let bin: Uint8Array | undefined
  while (offset + 8 <= bytes.length) {
    const length = view.getUint32(offset, true)
    const type = view.getUint32(offset + 4, true)
    const start = offset + 8
    const payload = bytes.subarray(start, start + length)
    if (type === GLB_JSON_CHUNK) json = JSON.parse(new TextDecoder().decode(payload)) as GlbJson
    else if (type === GLB_BIN_CHUNK) bin = payload
    offset = start + length
  }
  if (!json || !bin) throw new Error(`${filePath}: GLB is missing its JSON or BIN chunk`)
  return { json, bin }
}

/** Accessor type → component count (glTF spec table). */
const ACCESSOR_COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }

/** Copies an accessor's values out of the BIN chunk (unaligned-safe). */
function accessorData(glb: { json: GlbJson; bin: Uint8Array }, index: number): Float32Array | Uint16Array {
  const accessor = glb.json.accessors?.[index]
  if (!accessor) throw new Error(`missing accessor ${index}`)
  const bufferView = glb.json.bufferViews?.[accessor.bufferView]
  if (!bufferView) throw new Error(`missing bufferView ${accessor.bufferView}`)
  const components = ACCESSOR_COMPONENTS[accessor.type] ?? 1
  const start = glb.bin.byteOffset + (bufferView.byteOffset ?? 0)
  const length = accessor.count * components
  const buffer = glb.bin.buffer.slice(start, start + length * (accessor.componentType === COMPONENT_UINT16 ? 2 : 4))
  if (accessor.componentType === COMPONENT_FLOAT) return new Float32Array(buffer)
  if (accessor.componentType === COMPONENT_UINT16) return new Uint16Array(buffer)
  throw new Error(`unsupported componentType ${accessor.componentType}`)
}

/** IHDR width/height of a PNG. */
function pngSize(bytes: Uint8Array): { width: number; height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return { width: view.getUint32(16, false), height: view.getUint32(20, false) }
}

/** A GLB fixture → three geometry + material + the embedded PNG bytes. */
function buildGlbSource(filePath: string, meshName: string): BuiltSource {
  const glb = readGlb(filePath)
  const mesh = glb.json.meshes?.[0]
  if (!mesh) throw new Error(`${filePath}: no mesh`)
  const primitive = mesh.primitives[0]
  const geometry = new THREE.BufferGeometry()
  const position = accessorData(glb, primitive.attributes.POSITION)
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3))
  const normal = primitive.attributes.NORMAL
  if (normal !== undefined) {
    geometry.setAttribute('normal', new THREE.BufferAttribute(accessorData(glb, normal), 3))
  }
  const uv = primitive.attributes.TEXCOORD_0
  if (uv !== undefined) {
    geometry.setAttribute('uv', new THREE.BufferAttribute(accessorData(glb, uv), 2))
  }
  if (primitive.indices !== undefined) {
    geometry.setIndex(new THREE.BufferAttribute(accessorData(glb, primitive.indices), 1))
  }

  const materialName = glb.json.materials?.[0]?.name ?? 'Material'
  const material = new THREE.MeshStandardMaterial({
    name: materialName,
    roughness: 1,
    metalness: 0,
  })
  const textures: TextureRegistry = new Map()
  const imageIndex = glb.json.images?.[0]?.bufferView
  if (imageIndex !== undefined) {
    const bufferView = glb.json.bufferViews?.[imageIndex]
    if (!bufferView) throw new Error(`${filePath}: missing image bufferView`)
    const start = glb.bin.byteOffset + (bufferView.byteOffset ?? 0)
    const png = new Uint8Array(glb.bin.buffer.slice(start, start + bufferView.byteLength))
    const size = pngSize(png)
    const texture = new THREE.Texture()
    texture.image = { width: size.width, height: size.height }
    texture.name = materialName
    // glTF textures are top-origin: three's GLTFLoader sets flipY = false, and
    // the EXP-1 orientation contract keys off exactly this flag.
    texture.flipY = false
    material.map = texture
    textures.set(texture, { name: `${materialName}_base.png`, bytes: png })
  }

  const object = new THREE.Mesh(geometry, material)
  object.name = meshName
  const root = new THREE.Group()
  root.name = 'Scene'
  root.add(object)
  return { root, textures }
}

// ---------------------------------------------------------------------------
// In-memory sources
// ---------------------------------------------------------------------------

function plainCube(): BuiltSource {
  const root = new THREE.Group()
  root.name = 'Scene'
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(2, 2, 2),
    new THREE.MeshStandardMaterial({ name: 'Plain', roughness: 0.5 }),
  )
  mesh.name = 'Cube'
  root.add(mesh)
  return { root, textures: new Map() }
}

function parentedHierarchy(): BuiltSource {
  const root = new THREE.Group()
  root.name = 'Scene'
  const parent = new THREE.Group()
  parent.name = 'Parent'
  parent.position.set(0.5, 1.5, 2.5)
  parent.rotation.y = Math.PI / 2
  parent.scale.setScalar(2)
  const child = new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ name: 'Steel', roughness: 0.4, metalness: 0.2 }),
  )
  child.name = 'Cube'
  child.position.set(0, 0.5, 0)
  parent.add(child)
  root.add(parent)
  return { root, textures: new Map() }
}

function multiMaterialPanel(): BuiltSource {
  const root = new THREE.Group()
  root.name = 'Scene'
  const geometry = new THREE.PlaneGeometry(1, 1)
  geometry.clearGroups()
  geometry.addGroup(0, 3, 0)
  geometry.addGroup(3, 3, 1)
  const mesh = new THREE.Mesh(geometry, [
    new THREE.MeshStandardMaterial({ name: 'Slate', roughness: 0.9 }),
    new THREE.MeshStandardMaterial({ name: 'Copper', metalness: 0.9, roughness: 0.2 }),
  ])
  mesh.name = 'Panel'
  root.add(mesh)
  return { root, textures: new Map() }
}

function vertexColoredCube(): BuiltSource {
  const root = new THREE.Group()
  root.name = 'Scene'
  const geometry = new THREE.BoxGeometry(1, 1, 1)
  const count = geometry.getAttribute('position').count
  const colors = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    colors[i * 3] = 1 - i / count
    colors[i * 3 + 1] = 0.5
    colors[i * 3 + 2] = i / count
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ name: 'Paint', vertexColors: true }))
  mesh.name = 'Tinted'
  root.add(mesh)
  return { root, textures: new Map() }
}

const FIXTURES = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'test-assets',
  'fixtures',
)

const ROOT_FIXTURE = (name: string): string => path.join(FIXTURES, name)

const SOURCES: QaxSource[] = [
  { id: 'plain', build: plainCube },
  { id: 'parented', build: parentedHierarchy },
  { id: 'multi-material', build: multiMaterialPanel },
  { id: 'vertex-colored', build: vertexColoredCube },
  { id: 'textured', build: () => buildGlbSource(ROOT_FIXTURE('textured-cube.glb'), 'TexturedCube') },
  { id: 'uv-orientation', build: () => buildGlbSource(ROOT_FIXTURE('uv-orientation-cube.glb'), 'UVProbe') },
]

// ---------------------------------------------------------------------------
// Emission
// ---------------------------------------------------------------------------

interface EmitOptions {
  out: string
  only?: string
}

function parseArgs(argv: string[]): EmitOptions {
  const options: EmitOptions = { out: path.join('.scratch-verify', 'qax') }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--out' && argv[i + 1]) options.out = argv[++i]
    else if (arg === '--only' && argv[i + 1]) options.only = argv[++i]
    else throw new Error(`unrecognised argument: ${arg}`)
  }
  return options
}

async function emitSource(source: QaxSource, outRoot: string): Promise<string[]> {
  const { root, textures } = source.build()
  const dir = path.join(outRoot, source.id)
  fs.mkdirSync(path.join(dir, 'textures'), { recursive: true })

  const resolveTexture = (texture: THREE.Texture): TextureEntry | undefined => textures.get(texture)
  const files: string[] = []

  const fbx = await new FBXExporter().parseAsync(root, {
    embedTextures: true,
    resolveTexture,
    onWarning: (message) => console.warn(`  fbx warning: ${message}`),
  })
  fs.writeFileSync(path.join(dir, 'model.fbx'), Buffer.from(fbx))
  files.push(path.join(dir, 'model.fbx'))

  const usdc = await new USDCExporter().parseAsync(root, {
    resolveTexture,
    onWarning: (message) => console.warn(`  usdc warning: ${message}`),
  })
  fs.writeFileSync(path.join(dir, 'model.usdc'), Buffer.from(usdc))
  files.push(path.join(dir, 'model.usdc'))

  for (const entry of textures.values()) {
    fs.writeFileSync(path.join(dir, 'textures', entry.name), Buffer.from(entry.bytes))
    files.push(path.join(dir, 'textures', entry.name))
  }
  return files
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2))
  const outRoot = path.resolve(options.out)
  for (const source of SOURCES) {
    if (options.only !== undefined && options.only !== source.id) continue
    const files = await emitSource(source, outRoot)
    for (const file of files) {
      console.log(`${file.replace(/\\/g, '/')} (${fs.statSync(file).size} bytes)`)
    }
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
