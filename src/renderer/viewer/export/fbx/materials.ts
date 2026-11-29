// SPDX-License-Identifier: MIT
//
// FBX materials + textures (FBX-3): three materials → FBX Phong Material
// nodes, Texture/Video node pairs, OP connections. Lossy PBR→Phong mapping is
// documented in-code (FBX 7.4 classic surface has no metallic/roughness).
// Written from the public format description; validated against three's
// FBXLoader. No code from GPL sources or the Autodesk SDK.
import * as THREE from 'three'
import {
  blob,
  f64,
  i32,
  i64,
  node,
  str,
  type FbxNodeValue,
} from './container.js'

export interface MaterialTextureBinding {
  material: THREE.Material
  texture: THREE.Texture
  /** FBX OP relationship name (DiffuseColor, NormalMap, EmissiveColor, …). */
  relationship: string
  fileName: string
  /** PNG bytes for embedding (Video.Content); package mode writes them to disk. */
  bytes: Uint8Array
}

const PBR_TO_PHONG_SLOTS: { slot: keyof THREE.MeshStandardMaterial; relationship: string }[] = [
  { slot: 'map', relationship: 'DiffuseColor' },
  { slot: 'normalMap', relationship: 'NormalMap' },
  { slot: 'emissiveMap', relationship: 'EmissiveColor' },
  { slot: 'bumpMap', relationship: 'Bump' },
]

/**
 * roughness → Shininess heuristic (addon-local; the app's OBJ `Ns` heuristic is
 * OBJ-specific 0–1000 and the import boundary forbids importing it). FBX
 * Shininess range ≈ [0, 100] in Maya/Blender readers; rough 0 → 100 (mirror),
 * rough 1 → 5 (matte). Calibrated further in QAX-1 against Maya/Blender.
 */
export function roughnessToShininess(roughness: number): number {
  return Math.round(5 + (1 - THREE.MathUtils.clamp(roughness, 0, 1)) * 95)
}

function p(name: string, type1: string, type2: string, flag: string, ...values: FbxNodeValue['properties']): FbxNodeValue {
  return node('P', [str(name), str(type1), str(type2), str(flag), ...values])
}

function pColor(name: string, c: THREE.Color): FbxNodeValue {
  return p(name, 'ColorRGB', 'Color', '', f64(c.r), f64(c.g), f64(c.b))
}

function pDouble(name: string, v: number): FbxNodeValue {
  return p(name, 'double', 'Number', '', f64(v))
}

export function materialNode(id: number, material: THREE.MeshStandardMaterial): FbxNodeValue {
  const shininess = roughnessToShininess(material.roughness ?? 0.5)
  // metalness has no Phong analog; fold into specular color brightness
  const metalness = material.metalness ?? 0
  const specular = new THREE.Color(
    0.04 + metalness * 0.96 * material.color.r,
    0.04 + metalness * 0.96 * material.color.g,
    0.04 + metalness * 0.96 * material.color.b,
  )
  const emissive = material.emissive ?? new THREE.Color(0, 0, 0)
  return node('Material', [i64(id), str(`${material.name || 'material'}\x00\x01Material`), str('')], [
    node('Version', [i32(102)]),
    node('ShadingModel', [str('phong')]),
    node('MultiLayer', [i32(0)]),
    node('Properties70', [], [
      pColor('DiffuseColor', material.color ?? new THREE.Color(0.8, 0.8, 0.8)),
      pColor('SpecularColor', specular),
      pDouble('Shininess', shininess),
      pColor('EmissiveColor', emissive),
      pDouble('Opacity', material.opacity ?? 1),
    ]),
  ])
}

export function textureNode(id: number, name: string, relativeFilename: string): FbxNodeValue {
  return node('Texture', [i64(id), str(`${name}\x00\x01Texture`), str('')], [
    node('Version', [i32(202)]),
    node('TextureName', [str(`Texture#${id}`)]),
    node('Media', [str('Video')]),
    node('FileName', [str(relativeFilename)]),
    node('RelativeFilename', [str(relativeFilename)]),
    node('ModelUVTranslation', [f64(0), f64(0)]),
    node('ModelUVScaling', [f64(1), f64(1)]),
    node('Texture_Alpha_Source', [str('None')]),
    node('Cropping', [i32(0), i32(0), i32(0), i32(0)]),
  ])
}

export function videoNode(
  id: number,
  name: string,
  relativeFilename: string,
  content: Uint8Array | null,
): FbxNodeValue {
  const children: FbxNodeValue[] = [
    node('Type', [str('Clip')]),
    node('Properties70', [], [
      p('Path', 'KString', 'XRefUrl', '', str(relativeFilename)),
    ]),
    node('FileName', [str(relativeFilename)]),
    node('RelativeFilename', [str(relativeFilename)]),
  ]
  if (content) {
    children.push(node('Content', [blob(content)]))
  }
  return node('Video', [i64(id), str(`${name}\x00\x01Video`), str('Media')], children)
}

/** OP edge (property connection). */
export function op(from: number, to: number, relationship: string): FbxNodeValue {
  return node('C', [str('OP'), i64(from), i64(to), str(relationship)])
}

/** `isCompressedTexture` only exists on the compressed subclass. */
function isCompressedTexture(texture: THREE.Texture): boolean {
  return (texture as { isCompressedTexture?: boolean }).isCompressedTexture === true
}

/**
 * The mesh's UV orientation authority (EXP-1 contract, the same value
 * `objWriter` calls `auth.flipY` and USDC's `meshFlipsV` returns): texture PNGs
 * are written unflipped, so `false` (glTF-style top origin) means the exported
 * UVs must carry `v' = 1 − v`, while `true` (three-native, bottom origin) means
 * `v` as stored. The first texture found across the mesh's FBX-exportable slots
 * decides — `PBR_TO_PHONG_SLOTS` order, so the base color map wins when it
 * exists — and a material whose own maps disagree is warned about, never
 * guessed. A mesh with no exportable texture keeps three's bottom origin.
 */
export function meshFlipY(
  material: THREE.Material | THREE.Material[],
  onWarning?: (message: string) => void,
): boolean {
  let authority: boolean | undefined
  for (const entry of Array.isArray(material) ? material : [material]) {
    const standard = entry as THREE.MeshStandardMaterial
    const seen = new Set<boolean>()
    for (const { slot } of PBR_TO_PHONG_SLOTS) {
      const texture = standard[slot] as THREE.Texture | undefined
      if (!texture || isCompressedTexture(texture)) continue
      if (authority === undefined) authority = texture.flipY
      seen.add(texture.flipY)
    }
    if (seen.size > 1) {
      onWarning?.(
        `Material '${entry.name || 'unnamed'}': texture maps disagree on flipY; ` +
          'UV orientation follows the base color map',
      )
    }
  }
  return authority ?? true
}

/** All distinct materials used by meshes (Material nodes are written even untextured). */
export function collectMaterials(root: THREE.Object3D): THREE.Material[] {
  const materials = new Set<THREE.Material>()
  root.traverse((child) => {
    if (!(child as { isMesh?: boolean }).isMesh) return
    const mesh = child as THREE.Mesh
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    for (const material of list) {
      if (material) materials.add(material)
    }
  })
  return [...materials]
}

/** Collects the PBR slots expressible in FBX Phong, with warnings for drops. */
export function collectMaterialBindings(
  root: THREE.Object3D,
  resolve: (texture: THREE.Texture) => { name: string; bytes: Uint8Array } | undefined,
  onWarning?: (message: string) => void,
): MaterialTextureBinding[] {
  const bindings: MaterialTextureBinding[] = []
  for (const material of collectMaterials(root)) {
    const std = material as THREE.MeshStandardMaterial
    for (const { slot, relationship } of PBR_TO_PHONG_SLOTS) {
      const texture = std[slot] as THREE.Texture | undefined
      if (!texture) continue
      const resolved = resolve(texture)
      if (!resolved) {
        if ((texture as { isCompressedTexture?: boolean }).isCompressedTexture === true) {
          onWarning?.(
            `Material '${material.name || 'unnamed'}': compressed texture in slot '${slot}' ` +
              'cannot be transferred; use GLB/USDZ for lossless PBR.'
          )
        } else {
          onWarning?.(
            `Material '${material.name || 'unnamed'}': texture in slot '${slot}' could not be resolved and was dropped.`
          )
        }
        continue
      }
      bindings.push({ material, texture, relationship, fileName: resolved.name, bytes: resolved.bytes })
    }
    if (std.metalnessMap || std.roughnessMap || std.aoMap) {
      onWarning?.(
        `Material '${material.name || 'unnamed'}': metalness/roughness/AO maps have no FBX ` +
          'Phong slot and were not exported (GLB/USDZ keep full PBR).'
      )
    }
  }
  return bindings
}

/**
 * Builds the Material/Texture/Video node sets + OP edges. All materials get
 * Material nodes (even untextured); bindings drive Texture/Video pairs:
 *   OP video → texture ('Op'), OP texture → material (slot relationship).
 * Model-binding OO edges are the caller's (FBXExporter) — they need Model ids.
 */
export function serializeMaterials(
  materials: THREE.Material[],
  bindings: MaterialTextureBinding[],
  options: { embedTextures: boolean; startId?: number },
): { objects: FbxNodeValue[]; connections: FbxNodeValue[]; materialIds: Map<THREE.Material, number> } {
  const objects: FbxNodeValue[] = []
  const connections: FbxNodeValue[] = []
  let id = options.startId ?? 5000000
  const take = () => id++

  const materialIds = new Map<THREE.Material, number>()
  for (const material of materials) {
    const materialId = take()
    materialIds.set(material, materialId)
    objects.push(materialNode(materialId, material as THREE.MeshStandardMaterial))
  }

  interface Emitted { videoId: number; textureId: number }
  const byFile = new Map<string, Emitted>()
  for (const binding of bindings) {
    const materialId = materialIds.get(binding.material)
    if (materialId === undefined) continue
    let emitted = byFile.get(binding.fileName)
    if (!emitted) {
      const baseName = (binding.fileName.split('/').pop() ?? binding.fileName).replace(/\.[^.]+$/, '')
      const textureId = take()
      const videoId = take()
      objects.push(textureNode(textureId, baseName, binding.fileName))
      objects.push(videoNode(videoId, baseName, binding.fileName, options.embedTextures ? binding.bytes : null))
      connections.push(op(videoId, textureId, 'Op'))
      emitted = { videoId, textureId }
      byFile.set(binding.fileName, emitted)
    }
    connections.push(op(emitted.textureId, materialId, binding.relationship))
  }
  return { objects, connections, materialIds }
}
