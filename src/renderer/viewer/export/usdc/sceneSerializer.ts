// SPDX-License-Identifier: MIT
//
// USDC scene serializer (USDC-2): a three.js scene graph → crate prim tree.
// Written from the public USD/crate format documentation (AOUSD core spec) and
// validated against the vendored USDCParser/USDComposer (three r185 snapshot,
// MIT) plus OpenUSD via usd-core (dev-only oracle). No OpenUSD, GPL or SDK code.
//
// The layer shape mirrors what OpenUSD's own writer emits, verified field-by-
// field against crates usd-core wrote for the same scene:
//   - pseudo-root: primChildren, defaultPrim, metersPerUnit, upAxis
//   - Xform prim:  primChildren, properties, specifier, typeName +
//                  `xformOp:transform` (matrix4d) and `xformOpOrder` (uniform token[])
//   - Mesh prim:   points / faceVertexCounts / faceVertexIndices / extent,
//                  `normals`, `primvars:st`, `primvars:displayColor`
//   - Material + Shader (UsdPreviewSurface) + UsdUVTexture + UsdPrimvarReader_float2,
//                  wired with `connectionPaths` / `targetPaths` list-ops
//
// Interpolation choice: three.js attributes are one-per-vertex, so `normals`,
// `primvars:st` and `primvars:displayColor` are authored with interpolation
// `vertex` (the USD-valid mapping for per-point values). faceVarying would mean
// expanding every attribute to one value per face corner — up to 3× the data at
// the 12M-triangle budget — for identical shading, since three's shared
// vertices already carry averaged normals. Same reasoning as FBX-2's
// `ByVertice` + `Direct`.

import * as THREE from 'three'
import { assembleCrate } from './crate/assembler.js'
import { XFORM_TYPE_NAME, type FieldValue } from './crate/fields.js'
import { LayerBuilder } from './crate/layer.js'
import { DEFAULT_METERS_PER_UNIT, DEFAULT_UP_AXIS, sanitizePrimName } from './crate/minimal.js'
import type { USDCExportOptions } from './types.js'

/** Prim name of the look library under the defaultPrim. */
const LOOKS_PRIM = 'Looks'

/** Folder every referenced texture lands in (package mode). */
const USD_ASSET_FOLDER = 'textures'

/** Uniform `vertex` interpolation for the per-vertex mesh attributes. */
const VERTEX = 'vertex'

/** Mesh attribute slots UsdPreviewSurface can consume. */
type TextureSlotKey =
  | 'map'
  | 'emissiveMap'
  | 'normalMap'
  | 'aoMap'
  | 'metalnessMap'
  | 'roughnessMap'
  | 'alphaMap'

interface TextureSlotBinding {
  readonly slot: TextureSlotKey
  readonly input: string
  /** UsdUVTexture output the shader input connects to. */
  readonly output: 'rgb' | 'r' | 'a'
}

/**
 * Order matters: the first slot present on a material is the UV-orientation
 * authority, matching the app's OBJ contract (`objWriter.ts` keeps the same
 * list — the addon cannot import app code).
 */
const TEXTURE_SLOTS: readonly TextureSlotBinding[] = [
  { slot: 'map', input: 'inputs:diffuseColor', output: 'rgb' },
  { slot: 'emissiveMap', input: 'inputs:emissiveColor', output: 'rgb' },
  { slot: 'normalMap', input: 'inputs:normal', output: 'rgb' },
  { slot: 'aoMap', input: 'inputs:occlusion', output: 'r' },
  { slot: 'metalnessMap', input: 'inputs:metallic', output: 'r' },
  { slot: 'roughnessMap', input: 'inputs:roughness', output: 'r' },
  { slot: 'alphaMap', input: 'inputs:opacity', output: 'a' },
]

/** Slots with no UsdPreviewSurface input; dropped with a warning, never mis-wired. */
const UNSUPPORTED_TEXTURE_SLOTS: readonly ('bumpMap' | 'lightMap')[] = ['bumpMap', 'lightMap']

const IDENTITY_MATRIX = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

interface MaterialEntry {
  readonly material: THREE.Material
  readonly path: string
}

/** Serializes `root` into a crate layer and returns the file bytes. */
export function serializeScene(root: THREE.Object3D, options: USDCExportOptions): ArrayBuffer {
  const primName = sanitizePrimName(options.defaultPrimName ?? root.name)
  const rootPath = `/${primName}`

  const layer = new LayerBuilder()
  layer.addStageMetadata([
    { name: 'defaultPrim', value: { kind: 'token', token: primName } },
    {
      name: 'metersPerUnit',
      value: { kind: 'double', value: options.metersPerUnit ?? DEFAULT_METERS_PER_UNIT },
    },
    { name: 'upAxis', value: { kind: 'token', token: options.upAxis ?? DEFAULT_UP_AXIS } },
  ])
  layer.addPrim(rootPath, XFORM_TYPE_NAME)

  if (!Array.isArray(root.children) || root.children.length === 0) {
    // Degenerate scene: the crate is exactly the USDC-1 minimal layer.
    return assembleCrate(layer.build())
  }

  root.updateMatrixWorld(true)
  addTransform(layer, rootPath, root)

  // Materials are emitted before the meshes that bind them, so every binding
  // relationship targets a prim path that already exists.
  const materials = collectMaterials(root, rootPath, layer, options)
  addMeshes(root, rootPath, layer, materials, options.onWarning)

  return assembleCrate(layer.build())
}

/**
 * `xformOp:transform` (matrix4d, row-major) + uniform `token[]` xformOpOrder.
 * An identity transform is omitted — USD's default, and what OpenUSD's own
 * writer emits for untransformed prims.
 */
function addTransform(layer: LayerBuilder, primPath: string, object: THREE.Object3D): void {
  const elements = object.matrix.elements
  if (IDENTITY_MATRIX.every((value, index) => elements[index] === value)) return
  // three stores a column-vector matrix column-major, which is exactly the
  // row-major storage USD's row-vector matrix uses — a straight copy is the
  // transpose USD needs (verified against the vendored composer's
  // applyTransform and against a crate OpenUSD wrote for a translate).
  layer.addAttribute(primPath, 'xformOp:transform', {
    typeName: 'matrix4d',
    value: { kind: 'matrix4d', values: Array.from(elements) },
  })
  layer.addAttribute(primPath, 'xformOpOrder', {
    typeName: 'token[]',
    value: { kind: 'tokenVector', tokens: ['xformOp:transform'] },
    uniform: true,
  })
}

/** Walks the tree, emitting `/Root/Looks/<Material>` plus its shader graph. */
function collectMaterials(
  root: THREE.Object3D,
  rootPath: string,
  layer: LayerBuilder,
  options: USDCExportOptions,
): MaterialEntry[] {
  const entries: MaterialEntry[] = []
  const pathByMaterial = new Map<THREE.Material, string>()
  const looksPath = `${rootPath}/${LOOKS_PRIM}`
  let looksAdded = false
  const usedNames = new Set<string>()

  root.traverse((object) => {
    if (!isMesh(object)) return
    for (const material of materialList(object)) {
      if (pathByMaterial.has(material)) continue
      if (!looksAdded) {
        layer.addPrim(looksPath)
        looksAdded = true
      }
      const base = sanitizePrimName(material.name, 'Material')
      let name = base
      for (let n = 2; usedNames.has(name); n++) name = `${base}_${n}`
      usedNames.add(name)

      const path = `${looksPath}/${name}`
      layer.addPrim(path, 'Material')
      addMaterialShading(path, material, layer, options)
      pathByMaterial.set(material, path)
      entries.push({ material, path })
    }
  })

  return entries
}

/** Material → UsdPreviewSurface shader, texture shaders and the surface terminal. */
function addMaterialShading(
  materialPath: string,
  material: THREE.Material,
  layer: LayerBuilder,
  options: USDCExportOptions,
): void {
  const standard = material as THREE.MeshStandardMaterial
  const shaderPath = `${materialPath}/Shader`
  layer.addPrim(shaderPath, 'Shader')
  layer.addAttribute(shaderPath, 'info:id', {
    typeName: 'token',
    value: { kind: 'token', token: 'UsdPreviewSurface' },
    uniform: true,
  })

  const connections: { input: string; target: string }[] = []
  let textureIndex = 0
  let diffuseTexture: string | undefined

  for (const binding of TEXTURE_SLOTS) {
    const texture = standard[binding.slot]
    if (texture === null || texture === undefined) continue
    const resolved = options.resolveTexture?.(texture)
    if (resolved === undefined) {
      // No resolver injected (addon used standalone), a compressed texture, or
      // no decodable image — the app reports those skips itself, so this stays
      // quiet rather than double-reporting.
      continue
    }
    const texturePath = `${materialPath}/${texturePrimName(resolved.name, ++textureIndex)}`
    layer.addPrim(texturePath, 'Shader')
    layer.addAttribute(texturePath, 'info:id', {
      typeName: 'token',
      value: { kind: 'token', token: 'UsdUVTexture' },
      uniform: true,
    })
    layer.addAttribute(texturePath, 'inputs:file', {
      typeName: 'asset',
      value: { kind: 'assetPath', path: `${USD_ASSET_FOLDER}/${resolved.name}` },
    })
    layer.addAttribute(texturePath, 'inputs:wrapS', {
      typeName: 'token',
      value: { kind: 'token', token: textureWrapToken(texture.wrapS) },
    })
    layer.addAttribute(texturePath, 'inputs:wrapT', {
      typeName: 'token',
      value: { kind: 'token', token: textureWrapToken(texture.wrapT) },
    })
    const outputPath = `${texturePath}.outputs:${binding.output}`
    layer.addAttribute(texturePath, `outputs:${binding.output}`, {
      typeName: binding.output === 'rgb' ? 'float3' : 'float',
    })
    connections.push({ input: binding.input, target: outputPath })
    if (binding.slot === 'map') diffuseTexture = texturePath
  }

  for (const slot of UNSUPPORTED_TEXTURE_SLOTS) {
    if (standard[slot] !== null) {
      options.onWarning?.(
        `Material '${material.name || 'unnamed'}': ${slot} has no UsdPreviewSurface input and was not exported.`
      )
    }
  }

  const shadingInputs: { input: string; typeName: string; value: FieldValue }[] = [
    {
      input: 'inputs:diffuseColor',
      typeName: 'color3f',
      value: { kind: 'vec3f', values: [standard.color.r, standard.color.g, standard.color.b] },
    },
    {
      input: 'inputs:emissiveColor',
      typeName: 'color3f',
      value: {
        kind: 'vec3f',
        values: [standard.emissive.r, standard.emissive.g, standard.emissive.b],
      },
    },
    { input: 'inputs:roughness', typeName: 'float', value: { kind: 'float', value: standard.roughness } },
    { input: 'inputs:metallic', typeName: 'float', value: { kind: 'float', value: standard.metalness } },
    { input: 'inputs:opacity', typeName: 'float', value: { kind: 'float', value: standard.opacity } },
  ]

  for (const input of shadingInputs) {
    const connection = connections.find((candidate) => candidate.input === input.input)
    if (connection === undefined) {
      layer.addAttribute(shaderPath, input.input, { typeName: input.typeName, value: input.value })
      continue
    }
    // A connected input keeps its authored value as the fallback, like
    // OpenUSD's own UsdPreviewSurface material does.
    layer.addAttribute(shaderPath, input.input, {
      typeName: input.typeName,
      value: input.value,
      connections: [connection.target],
    })
  }

  for (const connection of connections) {
    if (shadingInputs.some((input) => input.input === connection.input)) continue
    layer.addAttribute(shaderPath, connection.input, {
      typeName: connection.input === 'inputs:normal' ? 'normal3f' : 'float',
      connections: [connection.target],
    })
  }

  // A diffuse map carries alpha: wire it to opacity for transparent materials.
  if (standard.transparent && diffuseTexture !== undefined && !hasConnection(connections, 'inputs:opacity')) {
    layer.addAttribute(diffuseTexture, 'outputs:a', { typeName: 'float' })
    layer.addAttribute(shaderPath, 'inputs:opacity', {
      typeName: 'float',
      value: { kind: 'float', value: standard.opacity },
      connections: [`${diffuseTexture}.outputs:a`],
    })
  }

  if (connections.length > 0) {
    const readerPath = `${materialPath}/stReader`
    layer.addPrim(readerPath, 'Shader')
    layer.addAttribute(readerPath, 'info:id', {
      typeName: 'token',
      value: { kind: 'token', token: 'UsdPrimvarReader_float2' },
      uniform: true,
    })
    layer.addAttribute(readerPath, 'inputs:varname', {
      // UsdPrimvarReader_float2 declares `uniform string inputs:varname`; a
      // token here trips usdShadeValidators:ShaderSdrCompliance.
      typeName: 'string',
      value: { kind: 'string', value: 'st' },
    })
    layer.addAttribute(readerPath, 'outputs:result', { typeName: 'float2' })
    for (const texturePath of textureShaderPaths(connections)) {
      layer.addAttribute(texturePath, 'inputs:st', {
        typeName: 'float2',
        connections: [`${readerPath}.outputs:result`],
      })
    }
  }

  // Material terminal + shader output so renderers (Hydra/usdview) find the
  // surface, not just readers that walk a material's shader children.
  layer.addAttribute(shaderPath, 'outputs:surface', { typeName: 'token' })
  layer.addAttribute(materialPath, 'outputs:surface', {
    typeName: 'token',
    connections: [`${shaderPath}.outputs:surface`],
  })
}

/** Distinct texture-shader prim paths feeding the shading connections. */
function textureShaderPaths(connections: readonly { target: string }[]): string[] {
  const paths = new Set<string>()
  for (const connection of connections) {
    paths.add(connection.target.slice(0, connection.target.lastIndexOf('.')))
  }
  return [...paths]
}

function hasConnection(connections: readonly { input: string }[], input: string): boolean {
  return connections.some((connection) => connection.input === input)
}

/** `wood.png` (a material's 2nd texture) → `Tex_wood` / `Tex_2` when unnamed. */
function texturePrimName(fileName: string, index: number): string {
  return `Tex_${sanitizePrimName(fileName.replace(/\.[^.]+$/, ''), `Tex_${index}`)}`
}

function textureWrapToken(wrap: THREE.Wrapping): string {
  if (wrap === THREE.RepeatWrapping) return 'repeat'
  if (wrap === THREE.ClampToEdgeWrapping) return 'clamp'
  if (wrap === THREE.MirroredRepeatWrapping) return 'mirror'
  return 'repeat'
}

/** Emits one prim per mesh/group under `rootPath`, with material bindings. */
function addMeshes(
  root: THREE.Object3D,
  rootPath: string,
  layer: LayerBuilder,
  materials: readonly MaterialEntry[],
  onWarning: ((message: string) => void) | undefined,
): void {
  const pathByMaterial = new Map<THREE.Material, string>(
    materials.map((entry) => [entry.material, entry.path]),
  )

  const walk = (object: THREE.Object3D, parentPath: string): void => {
    const usedNames = new Set<string>()
    for (const child of object.children) {
      if (isMesh(child)) {
        const childPath = `${parentPath}/${uniqueName(child.name, 'mesh', usedNames)}`
        addMeshPrim(childPath, child, layer, pathByMaterial, onWarning)
        continue
      }
      if (isUnsupported(child)) {
        onWarning?.(
          `Object '${child.name || child.type}' (${child.type}) was not exported: USD export covers meshes, materials and hierarchy.`
        )
        continue
      }
      const childPath = `${parentPath}/${uniqueName(child.name, 'group', usedNames)}`
      layer.addPrim(childPath, XFORM_TYPE_NAME)
      addTransform(layer, childPath, child)
      walk(child, childPath)
    }
  }

  walk(root, rootPath)
}

/** A `Mesh` prim, or one `GeomSubset` per material when the mesh drives several. */
function addMeshPrim(
  path: string,
  mesh: THREE.Mesh,
  layer: LayerBuilder,
  pathByMaterial: ReadonlyMap<THREE.Material, string>,
  onWarning: ((message: string) => void) | undefined,
): void {
  const label = mesh.name || 'unnamed'
  const geometry = mesh.geometry
  const position = geometry.getAttribute('position')
  if (position === undefined || position.count === 0) {
    onWarning?.(`Mesh '${label}' has no vertices and was not exported.`)
    return
  }

  const materials = materialList(mesh)
  if (materials.length === 0) {
    onWarning?.(`Mesh '${label}' has no material and was not exported.`)
    return
  }
  if (isInstancedObject(mesh)) {
    onWarning?.(`Mesh '${label}' is an InstancedMesh; exported once as a plain Mesh.`)
  }
  if (isSkinnedObject(mesh)) {
    onWarning?.(`Mesh '${label}' is a SkinnedMesh; exported as a static Mesh (no skinning).`)
  }

  layer.addPrim(path, 'Mesh')
  addTransform(layer, path, mesh)

  const index = geometry.getIndex()
  const corners = index !== null ? index.count : position.count
  const faceCount = Math.floor(corners / 3)

  const points: number[] = []
  for (let i = 0; i < position.count; i++) {
    points.push(position.getX(i), position.getY(i), position.getZ(i))
  }
  layer.addAttribute(path, 'points', {
    typeName: 'point3f[]',
    value: { kind: 'vec3fArray', values: points },
  })

  layer.addAttribute(path, 'faceVertexCounts', {
    typeName: 'int[]',
    value: { kind: 'intArray', values: new Array<number>(faceCount).fill(3) },
  })
  const faceVertexIndices: number[] = []
  for (let i = 0; i < corners; i++) {
    faceVertexIndices.push(index !== null ? index.getX(i) : i)
  }
  layer.addAttribute(path, 'faceVertexIndices', {
    typeName: 'int[]',
    value: { kind: 'intArray', values: faceVertexIndices },
  })

  const extent = computeExtent(points)
  if (extent !== undefined) {
    layer.addAttribute(path, 'extent', {
      typeName: 'float3[]',
      value: { kind: 'vec3fArray', values: extent },
    })
  }

  const normal = geometry.getAttribute('normal')
  if (normal !== undefined) {
    layer.addAttribute(path, 'normals', {
      typeName: 'normal3f[]',
      value: { kind: 'vec3fArray', values: flatAttribute(normal, 3) },
      interpolation: VERTEX,
    })
  }

  const uv = geometry.getAttribute('uv')
  if (uv !== undefined) {
    // EXP-1 UV contract: PNGs ship unflipped, so a top-origin (glTF) texture
    // needs v' = 1 − v to land right in USD's bottom-origin st.
    const flipsV = meshFlipsV(materials, onWarning)
    const values = flatAttribute(uv, 2)
    if (!flipsV) {
      for (let i = 1; i < values.length; i += 2) values[i] = 1 - values[i]
    }
    layer.addAttribute(path, 'primvars:st', {
      typeName: 'texCoord2f[]',
      value: { kind: 'vec2fArray', values },
      interpolation: VERTEX,
    })
  }

  const color = geometry.getAttribute('color')
  if (color !== undefined) {
    layer.addAttribute(path, 'primvars:displayColor', {
      typeName: 'color3f[]',
      value: { kind: 'vec3fArray', values: flatAttribute(color, 3) },
      interpolation: VERTEX,
    })
    if (color.itemSize >= 4) {
      const opacity: number[] = []
      for (let i = 0; i < color.count; i++) opacity.push(color.getW(i))
      layer.addAttribute(path, 'primvars:displayOpacity', {
        typeName: 'float[]',
        value: { kind: 'floatArray', values: opacity },
        interpolation: VERTEX,
      })
    }
  }

  addMaterialBinding(path, mesh, label, faceCount, materials, layer, pathByMaterial, onWarning)
}

/**
 * Binds one material to the whole mesh, or partitions the faces into
 * `GeomSubset`s when the mesh drives several materials (three's material array
 * plus geometry groups) — the standard USD multi-material shape.
 */
function addMaterialBinding(
  path: string,
  mesh: THREE.Mesh,
  label: string,
  faceCount: number,
  materials: readonly THREE.Material[],
  layer: LayerBuilder,
  pathByMaterial: ReadonlyMap<THREE.Material, string>,
  onWarning: ((message: string) => void) | undefined,
): void {
  const faceMaterials = faceCount > 0 ? faceMaterialIndices(mesh, faceCount) : []
  const used = [...new Set(faceMaterials)].sort((a, b) => a - b)

  const bind = (primPath: string, material: THREE.Material | undefined): boolean => {
    const target = material === undefined ? undefined : pathByMaterial.get(material)
    if (target === undefined) {
      onWarning?.(`Mesh '${label}' references a material that was not exported.`)
      return false
    }
    layer.addApiSchema(primPath, 'MaterialBindingAPI')
    layer.addRelationship(primPath, 'material:binding', [target])
    return true
  }

  if (materials.length <= 1 || used.length <= 1) {
    bind(path, materials[used[0] ?? 0])
    return
  }

  layer.addAttribute(path, 'subsetFamily:materialBind:familyType', {
    typeName: 'token',
    value: { kind: 'token', token: 'partition' },
    uniform: true,
  })
  const usedNames = new Set<string>()
  for (const materialIndex of used) {
    const subsetPath = `${path}/${uniqueName(materials[materialIndex].name, 'Subset', usedNames)}`
    layer.addPrim(subsetPath, 'GeomSubset')
    layer.addAttribute(subsetPath, 'elementType', {
      typeName: 'token',
      value: { kind: 'token', token: 'face' },
      uniform: true,
    })
    layer.addAttribute(subsetPath, 'familyName', {
      typeName: 'token',
      value: { kind: 'token', token: 'materialBind' },
      uniform: true,
    })
    layer.addAttribute(subsetPath, 'indices', {
      typeName: 'int[]',
      value: {
        kind: 'intArray',
        values: faceMaterials
          .map((value, face) => (value === materialIndex ? face : -1))
          .filter((face) => face >= 0),
      },
    })
    bind(subsetPath, materials[materialIndex])
  }
}

/** three's material groups → one material index per triangle. */
function faceMaterialIndices(mesh: THREE.Mesh, faceCount: number): number[] {
  const groups = mesh.geometry.groups
  const indices: number[] = new Array<number>(faceCount).fill(0)
  if (groups.length === 0) return indices
  for (let face = 0; face < faceCount; face++) {
    const corner = face * 3
    for (const group of groups) {
      if (corner >= group.start && corner < group.start + group.count) {
        indices[face] = group.materialIndex ?? 0
        break
      }
    }
  }
  return indices
}

/**
 * The mesh's UV orientation authority (EXP-1 contract, shared with the OBJ
 * writer): the first texture found across the mesh's materials decides; PNGs are
 * written unflipped, so `flipY === false` (glTF-style top origin) means
 * `v' = 1 − v`. A material whose own maps disagree is warned about, never guessed.
 */
function meshFlipsV(
  materials: readonly THREE.Material[],
  onWarning: ((message: string) => void) | undefined,
): boolean {
  let authority: boolean | undefined
  for (const material of materials) {
    const standard = material as THREE.MeshStandardMaterial
    const seen = new Set<boolean>()
    for (const binding of TEXTURE_SLOTS) {
      const texture = standard[binding.slot]
      if (texture === null || texture === undefined || isCompressedTexture(texture)) continue
      if (authority === undefined) authority = texture.flipY
      seen.add(texture.flipY)
    }
    if (seen.size > 1) {
      onWarning?.(
        `Material '${material.name || 'unnamed'}': texture maps disagree on flipY; ` +
          'UV orientation follows the base color map'
      )
    }
  }
  // No textures → three-native bottom-origin (v as stored).
  return authority ?? true
}

/** One-per-vertex attribute → flat `components`-sized numbers. */
function flatAttribute(
  attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  components: number,
): number[] {
  const values: number[] = []
  for (let i = 0; i < attribute.count; i++) {
    values.push(attribute.getX(i), attribute.getY(i))
    if (components > 2) values.push(attribute.getZ(i))
    if (components > 3) values.push(attribute.getW(i))
  }
  return values
}

/** Axis-aligned extent `[min, max]` from a flat xyz array. */
function computeExtent(points: readonly number[]): number[] | undefined {
  if (points.length < 3) return undefined
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i + 2 < points.length; i += 3) {
    for (let axis = 0; axis < 3; axis++) {
      const value = points[i + axis]
      if (value < min[axis]) min[axis] = value
      if (value > max[axis]) max[axis] = value
    }
  }
  return [...min, ...max]
}

/** `name` made prim-safe and unique among its siblings. */
function uniqueName(name: string | undefined, fallback: string, used: Set<string>): string {
  const base = sanitizePrimName(name, fallback)
  let candidate = base
  for (let n = 2; used.has(candidate); n++) candidate = `${base}_${n}`
  used.add(candidate)
  return candidate
}

function materialList(mesh: THREE.Mesh): THREE.Material[] {
  const material = mesh.material
  if (Array.isArray(material)) {
    return material.filter((entry): entry is THREE.Material => entry !== null && entry !== undefined)
  }
  return material === null || material === undefined ? [] : [material]
}

/** `isMesh` carries no type information in three's base class, so narrow here. */
function isMesh(object: THREE.Object3D): object is THREE.Mesh {
  return (object as { isMesh?: boolean }).isMesh === true
}

function isInstancedObject(object: THREE.Object3D): boolean {
  return (object as { isInstancedMesh?: boolean }).isInstancedMesh === true
}

function isSkinnedObject(object: THREE.Object3D): boolean {
  return (object as { isSkinnedMesh?: boolean }).isSkinnedMesh === true
}

/** `isCompressedTexture` only exists on the compressed subclass. */
function isCompressedTexture(texture: THREE.Texture): boolean {
  return (texture as { isCompressedTexture?: boolean }).isCompressedTexture === true
}

/** Object kinds a Mesh-only exporter cannot represent. */
function isUnsupported(object: THREE.Object3D): boolean {
  const flags = object as {
    isPoints?: boolean
    isLine?: boolean
    isCamera?: boolean
    isLight?: boolean
    isSprite?: boolean
  }
  return (
    flags.isPoints === true ||
    flags.isLine === true ||
    flags.isCamera === true ||
    flags.isLight === true ||
    flags.isSprite === true
  )
}
