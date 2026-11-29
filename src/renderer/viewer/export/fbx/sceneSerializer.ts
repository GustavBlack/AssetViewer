// SPDX-License-Identifier: MIT
//
// FBX scene serializer (FBX-2): three scene graph → FBX Objects/Connections
// nodes (Geometry + Model, OO hierarchy). Implemented against the public FBX
// 7.4 format description and byte-verified against three's FBXLoader (the
// in-repo oracle) plus the DCC-written RotationTest.fbx fixture. No code from
// GPL sources (Blender exporter) or the Autodesk SDK.
//
// Loader facts this module relies on (verified against FBXLoader.js):
//   - Model/Geometry/... nodes carry properties [id: L, name: 'Name\0\x01Class': S,
//     attrType: S]; the binary loader does NOT split the '\0\x01' class suffix —
//     it is the DCC convention, harmless to readers.
//   - `Lcl Translation/Rotation/Scaling` P-entries with type Vector3D/Lcl_*
//     produce `value = [p4, p5, p6]`; rotation is Euler degrees interpreted in
//     the node's RotationOrder — FBX's eEulerXYZ (0) is an EXTRINSIC XYZ
//     sequence, i.e. the intrinsic ZYX triple (see modelNode).
//   - Geometry: Vertices (f64), PolygonVertexIndex (i32, last index of each
//     polygon stored as ~idx), LayerElementNormal/UV/Color keyed by an I id prop.
//   - Material indices: LayerElementMaterial with Materials i32 array +
//     MappingInformationType 'ByPolygon' (or 'AllSame').
import * as THREE from 'three'
import {
  blob,
  bool,
  f64,
  f64Array,
  i32,
  i32Array,
  i64,
  node,
  str,
  type FbxNodeValue,
} from './container.js'
import { meshFlipY } from './materials.js'

const FBX_CLASS_SEP = '\x00\x01'
/** Blender-style creator string convention; the DCC name is ours. */
export const CREATOR = 'AssetViewer FBXExporter'

/** Monotonic per-export object ID source (FBX ids are arbitrary unique i64s). */
class IdSource {
  private next = 1000000
  take(): number {
    return this.next++
  }
}

export interface SerializedScene {
  objects: FbxNodeValue[]
  connections: FbxNodeValue[]
  definitionsCounts: Map<string, number>
  /** Model ids of mesh nodes in traversal order (material OP edges bind to these). */
  meshModelIds: number[]
}

/** Name + class suffix per FBX convention: `Name\x00\x01Class`. */
function named(name: string, className: string): string {
  return `${name}${FBX_CLASS_SEP}${className}`
}

/**
 * Mesh test through three's `isMesh` flag rather than `instanceof` (the addon
 * boundary test forbids `instanceof`, which a second bundled `three` copy would
 * break). Narrowing guard so call sites read `object` as a Mesh without an
 * ad-hoc cast.
 */
export function isMeshObject(object: THREE.Object3D): object is THREE.Mesh {
  return 'isMesh' in object && object.isMesh === true
}

/**
 * Object kinds a mesh/material/hierarchy exporter cannot represent — the same
 * set USDC's serializer drops. Flag checks (`in` narrowing), not `instanceof`,
 * per the addon boundary rule.
 */
function isUnsupportedObject(object: THREE.Object3D): boolean {
  return (
    ('isPoints' in object && object.isPoints === true) ||
    ('isLine' in object && object.isLine === true) ||
    ('isCamera' in object && object.isCamera === true) ||
    ('isLight' in object && object.isLight === true) ||
    ('isSprite' in object && object.isSprite === true)
  )
}

/**
 * The never-silent notice for a dropped object kind (one wording, two call
 * sites: a child node and a bare scene root). The node itself still reaches
 * `Objects` as an empty Null so its transform — and its children's world
 * transforms — survive; only its geometry is gone.
 */
function unsupportedNotice(object: THREE.Object3D): string {
  return (
    `Object '${object.name || object.type}' (${object.type}) was not exported: ` +
    'FBX export covers meshes, materials and hierarchy (the node is kept as an empty transform).'
  )
}

/** A P entry: name, type1, type2, flag, then 0..3 typed values. */
function p(name: string, type1: string, type2: string, flag: string, ...values: FbxNodeValue['properties']): FbxNodeValue {
  return node('P', [str(name), str(type1), str(type2), str(flag), ...values])
}

/** Vector3D-typed P entry (loader reads value = [p4, p5, p6]). */
function pVec(name: string, type1: string, v: THREE.Vector3): FbxNodeValue {
  return p(name, type1, 'Vector', '', f64(v.x), f64(v.y), f64(v.z))
}

function pColor(name: string, v: THREE.Color): FbxNodeValue {
  return p(name, 'ColorRGB', 'Color', '', f64(v.r), f64(v.g), f64(v.b))
}

/**
 * Serializes meshes + hierarchy. The caller passes a root whose world matrix
 * is up to date (bakeOrientation guarantees it); geometry numbers are written
 * EXACTLY as held (Decision 4: passthrough; FBX declares cm via
 * UnitScaleFactor = 1.0 — glTF-sourced assets read ~100× small in DCCs,
 * accepted deliberately).
 */
export function serializeScene(root: THREE.Object3D, onWarning?: (message: string) => void): SerializedScene {
  root.updateMatrixWorld(true)

  const ids = new IdSource()
  const objects: FbxNodeValue[] = []
  const connections: FbxNodeValue[] = []
  const counts = new Map<string, number>()
  const bump = (kind: string) => counts.set(kind, (counts.get(kind) ?? 0) + 1)

  // The synthetic scene root. It must NOT be called 'RootNode': every DCC owns
  // a scene-root node by that name and clash-renames ours (Maya imports it as
  // 'RootNode_ncl1_1'). Name it after the object it stands for instead.
  const rootModelId = ids.take()
  objects.push(modelNode(rootModelId, root.name || 'Scene', 'Null', null))
  bump('Model')
  connections.push(oo(rootModelId, 0))
  const meshModelIds: number[] = []

  const walk = (object: THREE.Object3D, parentId: number): void => {
    const modelId = ids.take()
    if (isMeshObject(object)) {
      const position = object.geometry.getAttribute('position')
      if (position && position.count > 0) {
        const geometryId = ids.take()
        objects.push(geometryNode(geometryId, object, object.geometry, onWarning))
        bump('Geometry')
        objects.push(modelNode(modelId, object.name || `mesh_${modelId}`, 'Mesh', object))
        bump('Model')
        meshModelIds.push(modelId)
        // geometry connects to its Model; the Model joins the hierarchy
        connections.push(oo(geometryId, modelId))
      } else {
        // Still a node: emitting it as a Null keeps its transform, and with it
        // the world transforms of everything parented under it.
        onWarning?.(`Mesh '${object.name || 'unnamed'}' has no vertices; exported as an empty node.`)
        objects.push(modelNode(modelId, object.name || `group_${modelId}`, 'Null', object))
        bump('Model')
      }
    } else {
      // Groups / Scene / anything else: plain Null models preserve hierarchy.
      if (isUnsupportedObject(object)) {
        onWarning?.(unsupportedNotice(object))
      }
      objects.push(modelNode(modelId, object.name || `group_${modelId}`, 'Null', object))
      bump('Model')
    }
    connections.push(oo(modelId, parentId))
    // three lets any object (meshes included) parent others; never stop here —
    // returning early is what silently dropped nested meshes.
    for (const child of object.children) walk(child, modelId)
  }
  if (isMeshObject(root)) {
    // A bare Mesh as the scene root is still a mesh, not a container.
    walk(root, rootModelId)
  } else {
    // The root itself is the synthetic root model, so it is never walked: an
    // unsupported root (e.g. a bare Points object) would otherwise drop silently.
    if (isUnsupportedObject(root)) {
      onWarning?.(unsupportedNotice(root))
    }
    for (const child of root.children) walk(child, rootModelId)
  }

  return { objects, connections, definitionsCounts: counts, meshModelIds }
}

// Connection ids are i64 ('L' props) — Blender's importer filters connections
// on props_type[1:3] == b'LL' and silently drops i32 ids; three's loader
// parseInts either. The DCC-written fixture uses SLL for every C record.
/**
 * OO edge (object-to-object: hierarchy, geometry→model, material→model).
 * Exported so the material graph in FBXExporter builds the same record shape.
 */
export function oo(from: number, to: number): FbxNodeValue {
  return node('C', [str('OO'), i64(from), i64(to)])
}

function modelNode(id: number, name: string, attrType: string, object: THREE.Object3D | null): FbxNodeValue {
  const props: FbxNodeValue[] = [
    node('Version', [i32(232)]),
  ]
  const t = object ? object.position : new THREE.Vector3()
  // Local transforms from the object's own T/R/S. FBX's eEulerXYZ (order 0)
  // names an EXTRINSIC XYZ sequence — the intrinsic ZYX triple — so the
  // quaternion is decomposed as 'ZYX' and the node declares order 0. Blender's
  // exporter writes the same combination ("we always use 'XYZ' order",
  // RotationOrder 0) and three's FBXLoader maps order 0 back to 'ZYX'
  // (getEulerOrder). Writing order 5 with 'XYZ' angles round-tripped through
  // three but mis-rotated every DCC: measured in Maya 2023, the parented probe's
  // child landed at (1.4042, 2.2885, 3.0586) instead of the source
  // (1.4042, 2.2795, 2.9076). Order 0 + 'ZYX' reproduces the source in three,
  // Maya 2023 and Blender 5.2 alike.
  const e = object ? new THREE.Euler().setFromQuaternion(object.quaternion, 'ZYX') : new THREE.Euler()
  const s = object ? object.scale : new THREE.Vector3(1, 1, 1)
  props.push(node('Properties70', [], [
    p('RotationOrder', 'enum', '', '', i32(0)),
    pVec('Lcl Translation', 'Lcl Translation', t),
    pVec('Lcl Rotation', 'Lcl Rotation', new THREE.Vector3(
      THREE.MathUtils.radToDeg(e.x),
      THREE.MathUtils.radToDeg(e.y),
      THREE.MathUtils.radToDeg(e.z),
    )),
    pVec('Lcl Scaling', 'Lcl Scaling', s),
    ...(object
      ? [p('DefaultAttributeIndex', 'int', 'Integer', '', i32(0)), pColor('DiffuseColor', new THREE.Color(0.8, 0.8, 0.8))]
      : []),
  ]))
  props.push(
    node('MultiLayer', [i32(0)]),
    node('MultiTake', [i32(0)]),
    node('Shading', [bool(true)]),
    node('Culling', [str('CullingOff')]),
  )
  return node('Model', [i64(id), str(named(name, 'Model')), str(attrType)], props)
}

const TESSELLATED = 124 // GeometryVersion for meshes

function geometryNode(
  id: number,
  mesh: THREE.Mesh,
  geometry: THREE.BufferGeometry,
  onWarning?: (message: string) => void,
): FbxNodeValue {
  const children: FbxNodeValue[] = [
    node('GeometryVersion', [i32(TESSELLATED)]),
  ]

  // Vertices: positions as f64. Indexed geometry emits its (deduped) vertex
  // pool; non-indexed geometry is the triangle soup it already is.
  const position = geometry.getAttribute('position')
  const vertices = new Float64Array(position.count * 3)
  for (let i = 0; i < position.count; i++) {
    vertices[i * 3] = position.getX(i)
    vertices[i * 3 + 1] = position.getY(i)
    vertices[i * 3 + 2] = position.getZ(i)
  }
  children.push(node('Vertices', [f64Array(vertices)]))

  // PolygonVertexIndex: per-corner vertex indices, each polygon's LAST index
  // stored bit-inverted (~idx). Triangles only (three geometry is triangles).
  const indexAttr = geometry.getIndex()
  const cornerCount = indexAttr ? indexAttr.count : position.count
  const polygonVertexIndex = new Int32Array(cornerCount)
  const triangles = Math.floor(cornerCount / 3)
  for (let t = 0; t < triangles; t++) {
    for (let c = 0; c < 3; c++) {
      const k = t * 3 + c
      const v = indexAttr ? indexAttr.getX(k) : k
      polygonVertexIndex[k] = c === 2 ? ~v : v
    }
  }
  children.push(node('PolygonVertexIndex', [i32Array(polygonVertexIndex)]))

  const normal = geometry.getAttribute('normal')
  const uv = geometry.getAttribute('uv')
  const color = geometry.getAttribute('color')
  if (normal) {
    children.push(normalLayer(normal))
  }
  if (uv) {
    // EXP-1 UV-orientation contract: the texture PNGs ship unflipped, so a
    // top-origin (flipY === false) base color map means the geometry's UVs must
    // carry v' = 1 − v. Authority per mesh, from its own materials.
    children.push(uvLayer(uv, meshFlipY(mesh.material, onWarning)))
  }
  if (color) {
    children.push(colorLayer(color))
  }
  children.push(materialLayer(mesh, geometry))
  children.push(layerNode(Boolean(normal), Boolean(uv), Boolean(color), true))

  return node('Geometry', [i64(id), str(named(mesh.name || `geometry_${id}`, 'Geometry')), str('Mesh')], children)
}

/** Mapping type for one-per-vertex three attributes: ByVertice + Direct. */
function vertexMappedLayer(name: string, dataNode: string, array: FbxNodeValue['properties'][number], extra: FbxNodeValue[] = []): FbxNodeValue {
  return node(name, [i32(0)], [
    node('Version', [i32(101)]),
    node('Name', [str('')]),
    node('MappingInformationType', [str('ByVertice')]),
    node('ReferenceInformationType', [str('Direct')]),
    node(dataNode, [array]),
    ...extra,
  ])
}

function normalLayer(normal: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): FbxNodeValue {
  const data = new Float64Array(normal.count * 3)
  for (let i = 0; i < normal.count; i++) {
    data[i * 3] = normal.getX(i)
    data[i * 3 + 1] = normal.getY(i)
    data[i * 3 + 2] = normal.getZ(i)
  }
  return vertexMappedLayer('LayerElementNormal', 'Normals', f64Array(data))
}

function uvLayer(uv: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, flipY: boolean): FbxNodeValue {
  const data = new Float64Array(uv.count * 2)
  for (let i = 0; i < uv.count; i++) {
    data[i * 2] = uv.getX(i)
    data[i * 2 + 1] = flipY ? uv.getY(i) : 1 - uv.getY(i)
  }
  return vertexMappedLayer('LayerElementUV', 'UV', f64Array(data))
}

function colorLayer(color: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): FbxNodeValue {
  // FBX colors are RGBA (4 components, Direct).
  const itemSize = color.itemSize
  const data = new Float64Array(color.count * 4)
  for (let i = 0; i < color.count; i++) {
    data[i * 4] = color.getX(i)
    data[i * 4 + 1] = color.getY(i)
    data[i * 4 + 2] = color.getZ(i)
    data[i * 4 + 3] = itemSize >= 4 ? color.getW(i) : 1
  }
  return node('LayerElementColor', [i32(0)], [
    node('Version', [i32(101)]),
    node('Name', [str('')]),
    node('MappingInformationType', [str('ByVertice')]),
    node('ReferenceInformationType', [str('Direct')]),
    node('Colors', [f64Array(data)]),
  ])
}

function materialLayer(mesh: THREE.Mesh, geometry: THREE.BufferGeometry): FbxNodeValue {
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
  if (materials.length <= 1) {
    return node('LayerElementMaterial', [i32(0)], [
      node('Version', [i32(101)]),
      node('Name', [str('')]),
      node('MappingInformationType', [str('AllSame')]),
      node('ReferenceInformationType', [str('IndexToDirect')]),
      node('Materials', [i32Array(Int32Array.from([0]))]),
    ])
  }
  // ByPolygon: one material index per polygon (per triangle), from groups.
  const triangles = Math.floor((geometry.getIndex()?.count ?? geometry.getAttribute('position').count) / 3)
  const indices = new Int32Array(triangles)
  const groups = geometry.groups
  for (let t = 0; t < triangles; t++) {
    const corner = t * 3
    let materialIndex = 0
    for (const g of groups) {
      if (corner >= g.start && corner < g.start + g.count) {
        materialIndex = g.materialIndex ?? 0
        break
      }
    }
    indices[t] = materialIndex
  }
  return node('LayerElementMaterial', [i32(0)], [
    node('Version', [i32(101)]),
    node('Name', [str('')]),
    node('MappingInformationType', [str('ByPolygon')]),
    node('ReferenceInformationType', [str('IndexToDirect')]),
    node('Materials', [i32Array(indices)]),
  ])
}

/**
 * The Layer element binding LayerElement* ids into the geometry's layers.
 * `TypedIndex` is the index among layer elements OF THE SAME TYPE (the fixture
 * writes 0 for both its normal and its UV layer). We emit at most one element
 * per type, so every TypedIndex is 0 — a running index would make strict
 * readers (the FBX SDK's GetLayerElementByType) look for a second UV/material
 * layer that does not exist.
 */
export function layerNode(normal: boolean, uv: boolean, color: boolean, material: boolean): FbxNodeValue {
  const layerElements: FbxNodeValue[] = []
  const layerElement = (type: string): FbxNodeValue =>
    node('LayerElement', [], [node('Type', [str(type)]), node('TypedIndex', [i32(0)])])
  if (normal) layerElements.push(layerElement('LayerElementNormal'))
  if (uv) layerElements.push(layerElement('LayerElementUV'))
  if (material) layerElements.push(layerElement('LayerElementMaterial'))
  if (color) layerElements.push(layerElement('LayerElementColor'))
  return node('Layer', [i32(0)], [
    node('Version', [i32(100)]),
    ...layerElements,
  ])
}

/**
 * The header `FileId` node's 16 bytes.
 *
 * The FBX SDK validates the header `FileId`, the `CreationTime` string and the
 * footer's 16-byte id (container.ts `FBX_FOOT_ID`) as ONE timestamp-derived
 * stamp: "fbx has very strict CRC rules, all based on file timestamp / until we
 * figure these out, write files at a fixed time. (workaround!)" — Blender's
 * io_scene_fbx/encode_bin.py, which writes this exact constant triple
 * (`_FILE_ID` / `_TIME_ID` / `_FOOT_ID`) for the same reason.
 *
 * Measured against Maya 2023 / FBX SDK 2020.3.1: a file whose FileId does not
 * belong to its CreationTime imports as an EMPTY scene with no error at all
 * (0 meshes, only Maya's default cameras), while the byte-identical file with
 * this constant imports the full hierarchy. The derivation is undocumented —
 * only its granularity is observable (a CreationTime one millisecond off still
 * matches, one second off does not) — so the stamp is written as a fixed,
 * mutually consistent triple instead of being computed.
 */
export const FBX_FILE_ID = Uint8Array.from([
  0x28, 0xb3, 0x2a, 0xeb, 0xb6, 0x24, 0xcc, 0xc2,
  0xbf, 0xc8, 0xb0, 0x2a, 0xa9, 0x2b, 0xfc, 0xf1,
])

/** The `CreationTime` string belonging to `FBX_FILE_ID` / `FBX_FOOT_ID`. */
export const FBX_CREATION_TIME = '1970-01-01 10:00:00:000'

/** FileId: 16 bytes (DCCs write the fixed SDK stamp — see `FBX_FILE_ID`). */
export function fileIdNode(bytes: Uint8Array): FbxNodeValue {
  return node('FileId', [blob(bytes)])
}

export function definitionsNode(counts: Map<string, number>): FbxNodeValue {
  const children: FbxNodeValue[] = [
    node('Version', [i32(100)]),
    node('Count', [i32(1 + counts.size)]),
    node('ObjectType', [str('GlobalSettings')], [node('Count', [i32(1)])]),
  ]
  const templates: Record<string, string> = {
    Geometry: 'FbxMesh',
    Model: 'FbxNode',
    Material: 'FbxPhong',
    Texture: 'FbxFileTexture',
    Video: 'FbxVideo',
  }
  for (const [kind, count] of counts) {
    const otChildren: FbxNodeValue[] = [node('Count', [i32(count)])]
    const template = templates[kind]
    if (template) {
      otChildren.push(node('PropertyTemplate', [str(template)], [
        node('Properties70', [], []),
      ]))
    }
    children.push(node('ObjectType', [str(kind)], otChildren))
  }
  return node('Definitions', [], children)
}

/**
 * The DCC skeleton sections that frame Objects/Connections (FBX-2 full set).
 * No `creationTime` option: the stamp must stay consistent with the fixed
 * `FBX_FILE_ID` / `FBX_FOOT_ID` bytes (see `FBX_FILE_ID`).
 */
export function skeletonNodes(options: { unitScaleFactor: number; id: number }): {
  header: FbxNodeValue[]
  footer: FbxNodeValue[]
} {
  const header: FbxNodeValue[] = [
    node('FBXHeaderExtension', [], [
      node('FBXHeaderVersion', [i32(1003)]),
      node('FBXVersion', [i32(7400)]),
      node('EncryptionType', [i32(0)]),
      node('CreationTimeStamp', [], [
        node('Version', [i32(1000)]),
        node('Year', [i32(2026)]),
        node('Month', [i32(10)]),
        node('Day', [i32(10)]),
        node('Hour', [i32(0)]),
        node('Minute', [i32(0)]),
        node('Second', [i32(0)]),
        node('Millisecond', [i32(0)]),
      ]),
      node('Creator', [str(CREATOR)]),
    ]),
    fileIdNode(FBX_FILE_ID),
    node('CreationTime', [str(FBX_CREATION_TIME)]),
    node('Creator', [str(CREATOR)]),
    node('GlobalSettings', [], [
      node('Version', [i32(1000)]),
      node('Properties70', [], [
        p('UpAxis', 'int', 'Integer', '', i32(1)),
        p('UpAxisSign', 'int', 'Integer', '', i32(1)),
        p('FrontAxis', 'int', 'Integer', '', i32(2)),
        p('FrontAxisSign', 'int', 'Integer', '', i32(1)),
        p('CoordAxis', 'int', 'Integer', '', i32(0)),
        p('CoordAxisSign', 'int', 'Integer', '', i32(1)),
        p('OriginalUpAxis', 'int', 'Integer', '', i32(-1)),
        p('OriginalUpAxisSign', 'int', 'Integer', '', i32(1)),
        p('UnitScaleFactor', 'double', 'Number', '', f64(options.unitScaleFactor)),
        p('OriginalUnitScaleFactor', 'double', 'Number', '', f64(options.unitScaleFactor)),
        pColor('AmbientColor', new THREE.Color(0, 0, 0)),
        p('DefaultCamera', 'KString', '', '', str('Producer Perspective')),
        p('TimeMode', 'enum', '', '', i32(11)),
        p('TimeSpanStart', 'KTime', 'Time', '', i64(0)),
        p('TimeSpanStop', 'KTime', 'Time', '', i64(46186158000)),
        p('CustomFrameRate', 'double', 'Number', '', f64(24)),
      ]),
    ]),
    node('Documents', [], [
      node('Count', [i32(1)]),
      node('Document', [i64(options.id), str('Scene'), str('Scene')], [
        node('Properties70', [], [
          p('SourceObject', 'object', '', ''),
          p('ActiveAnimStackName', 'KString', '', '', str('')),
        ]),
        node('RootNode', [i64(0)]),
      ]),
    ]),
    node('References'),
  ]
  const footer: FbxNodeValue[] = [
    node('Takes', [], [
      node('Current', [str('')]),
    ]),
  ]
  return { header, footer }
}

export { i32 as fbxI32, str as fbxStr, node as fbxNode }
