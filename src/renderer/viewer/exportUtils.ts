import * as THREE from 'three'
import { buildObjScenePackage, sanitizeName } from './export/objWriter'

/** Convert common loader materials so exporters that need PBR can see them. */
export function prepareModelForExport(root: THREE.Object3D): void {
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return

    if (!child.geometry.attributes.normal) {
      child.geometry.computeVertexNormals()
    }

    if (Array.isArray(child.material)) {
      child.material = child.material.map((m) => normalizeExportMaterial(m))
    } else if (child.material) {
      child.material = normalizeExportMaterial(child.material)
    }
  })
}

function normalizeExportMaterial(material: THREE.Material): THREE.Material {
  if (
    material instanceof THREE.MeshStandardMaterial ||
    material instanceof THREE.MeshPhysicalMaterial
  ) {
    const clone = material.clone()
    if (clone.side === THREE.DoubleSide) {
      clone.side = THREE.FrontSide
    }
    return clone
  }
  return convertToStandardMaterial(material)
}

function convertToStandardMaterial(material: THREE.Material): THREE.MeshStandardMaterial {
  if (material instanceof THREE.MeshStandardMaterial) {
    const clone = material.clone()
    if (clone.side === THREE.DoubleSide) {
      clone.side = THREE.FrontSide
    }
    return clone
  }

  const src = material as THREE.MeshPhongMaterial & THREE.MeshLambertMaterial
  const side =
    material.side === THREE.DoubleSide ? THREE.FrontSide : material.side
  const std = new THREE.MeshStandardMaterial({
    name: material.name || 'Material',
    side,
    transparent: material.transparent,
    opacity: material.opacity,
    depthWrite: material.depthWrite,
    wireframe: 'wireframe' in material ? Boolean(material.wireframe) : false,
  })

  if (src.color) std.color.copy(src.color)
  if (src.emissive) std.emissive.copy(src.emissive)
  if (src.map) std.map = src.map
  if (src.emissiveMap) std.emissiveMap = src.emissiveMap
  if (src.normalMap) std.normalMap = src.normalMap
  if (src.aoMap) std.aoMap = src.aoMap
  if (src.bumpMap) std.bumpMap = src.bumpMap
  if (src.alphaMap) std.alphaMap = src.alphaMap

  return std
}

export interface TextureExportEntry {
  relativePath: string
  data: Uint8Array
}

export type TextureSlot =
  | 'map'
  | 'emissiveMap'
  | 'normalMap'
  | 'aoMap'
  | 'metalnessMap'
  | 'roughnessMap'
  | 'bumpMap'
  | 'alphaMap'
  | 'lightMap'

/** Slot suffixes used in exported file names (Steel_base.png, Steel_normal.png, …). */
const SLOT_SUFFIX: Record<TextureSlot, string> = {
  map: 'base',
  emissiveMap: 'emissive',
  normalMap: 'normal',
  aoMap: 'ao',
  metalnessMap: 'metalness',
  roughnessMap: 'roughness',
  bumpMap: 'bump',
  alphaMap: 'alpha',
  lightMap: 'lightmap',
}

const SLOT_KEYS = Object.keys(SLOT_SUFFIX) as TextureSlot[]

export interface PlannedTexture {
  texture: THREE.Texture
  material: THREE.Material
  slot: TextureSlot
  /** Sanitized, de-duplicated file name (no folder prefix), e.g. Steel_base.png. */
  name: string
  flipY: boolean
}

export interface SkippedTexture {
  material: THREE.Material
  slot: TextureSlot
  reason: 'compressed-texture' | 'no-image'
}

export interface TextureExportPlan {
  items: PlannedTexture[]
  skipped: SkippedTexture[]
  /** Materials whose maps disagree on flipY — warned, never guessed (EXP-1 step 4). */
  mixedFlipY: THREE.Material[]
}

/**
 * Pure planning pass for texture exports (EXP-1): traversal, full slot
 * coverage, stable naming, and honest skip classification. No DOM, no
 * encoding — bytes come from the injected encoder so Node tests can fake it.
 */
export function planTextureExports(root: THREE.Object3D): TextureExportPlan {
  const items: PlannedTexture[] = []
  const skipped: SkippedTexture[] = []
  const mixedFlipY: THREE.Material[] = []
  const seenTextures = new Set<THREE.Texture>()
  const usedNames = new Set<string>()
  let unnamedIndex = 0

  const nameFor = (material: THREE.Material, slot: TextureSlot): string => {
    if (!material.name) return `texture_${unnamedIndex++}.png`
    const base = `${sanitizeName(material.name)}_${SLOT_SUFFIX[slot]}`
    let name = `${base}.png`
    if (usedNames.has(name)) {
      let n = 2
      while (usedNames.has(`${base}_${n}.png`)) n++
      name = `${base}_${n}.png`
    }
    usedNames.add(name)
    return name
  }

  const meshes: THREE.Mesh[] = []
  root.traverse((child) => {
    if (child instanceof THREE.Mesh) meshes.push(child)
  })

  for (const mesh of meshes) {
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    for (const material of materials) {
      if (!material) continue
      const m = material as THREE.MeshStandardMaterial
      const flipYs = new Set<boolean>()
      for (const slot of SLOT_KEYS) {
        const texture = m[slot] as THREE.Texture | undefined
        if (!texture) continue
        if ((texture as { isCompressedTexture?: boolean }).isCompressedTexture === true) {
          skipped.push({ material, slot, reason: 'compressed-texture' })
          continue
        }
        const image = texture.image as { width?: number; height?: number } | null
        if (!image || !image.width || !image.height) {
          skipped.push({ material, slot, reason: 'no-image' })
          continue
        }
        flipYs.add(texture.flipY)
        if (seenTextures.has(texture)) continue
        seenTextures.add(texture)
        items.push({ texture, material, slot, name: nameFor(material, slot), flipY: texture.flipY })
      }
      if (flipYs.size > 1) mixedFlipY.push(material)
    }
  }

  return { items, skipped, mixedFlipY }
}

export type TextureEncoder = (texture: THREE.Texture) => Promise<Uint8Array | null>

/**
 * Collect mesh textures as PNG bytes for package sidecars (OBJ/MTL, and the
 * FBX/USDC resolveTexture injection). Planning is pure (planTextureExports);
 * bytes come from the injected encoder (default: the DOM canvas re-encode).
 * Skips are reported through onSkip — never silent (EXP-1).
 */
export async function collectTextureExports(
  root: THREE.Object3D,
  folder = 'textures',
  onSkip?: (skip: SkippedTexture) => void,
  encode: TextureEncoder = textureToPngBytes,
  onWarning?: (message: string) => void
): Promise<Map<THREE.Texture, TextureExportEntry>> {
  const out = new Map<THREE.Texture, TextureExportEntry>()
  const plan = planTextureExports(root)

  if (onWarning) {
    for (const material of plan.mixedFlipY) {
      onWarning(
        `Material '${material.name || 'unnamed'}': texture maps disagree on flipY; ` +
          'UV orientation follows the base color map'
      )
    }
  }

  for (const item of plan.items) {
    const data = await encode(item.texture)
    if (!data) {
      onSkip?.({ material: item.material, slot: item.slot, reason: 'no-image' })
      continue
    }
    out.set(item.texture, { relativePath: `${folder}/${item.name}`, data })
  }

  for (const skip of plan.skipped) onSkip?.(skip)
  return out
}

/**
 * DOM canvas re-encode (texture image → PNG bytes). Per the EXP-1 orientation
 * contract the bytes are written UNFLIPPED (image data as authored); the
 * writers apply the v' = 1 − v UV rule for flipY === false textures (see
 * plannedUpdates/0.4.0/plan.md — EXP-1 step 4). The previous
 * flip-iff-flipY canvas transform is gone: it shipped with no matching vt
 * rule in OBJ and mirrored textures in both flipY cases.
 */
async function textureToPngBytes(texture: THREE.Texture): Promise<Uint8Array | null> {
  const image = texture.image as CanvasImageSource & { width?: number; height?: number }
  if (!image || !image.width || !image.height) return null

  const maxSize = 4096
  const scale = Math.min(1, maxSize / Math.max(image.width, image.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.floor(image.width * scale))
  canvas.height = Math.max(1, Math.floor(image.height * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) return null

  ctx.drawImage(image, 0, 0, canvas.width, canvas.height)

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) return null
  return new Uint8Array(await blob.arrayBuffer())
}

export function buildObjPackage(
  root: THREE.Object3D,
  textureEntries: Map<THREE.Texture, TextureExportEntry>,
  baseName = 'model',
  options?: { onWarning?: (message: string) => void }
): Record<string, string | Uint8Array> {
  // 0.3.3: first-party writer — emits usemtl/g sections per mesh with
  // consistent material names OBJ↔MTL (the old OBJExporter output had no
  // usemtl at all, so Maya imported faces with nothing assigned).
  const { obj, mtl, referencedTextures } = buildObjScenePackage(root, textureEntries, options)
  const files: Record<string, string | Uint8Array> = {}

  for (const [texture, entry] of textureEntries) {
    // Write only textures the OBJ/MTL actually reference — no orphan sidecars
    // (lightMap has no OBJ keyword; metalness maps are skipped at metalness 0).
    if (!referencedTextures.has(texture)) continue
    files[entry.relativePath] = entry.data
  }

  if (mtl) {
    files[`${baseName}.mtl`] = mtl
    files[`${baseName}.obj`] = `mtllib ${baseName}.mtl\n${obj}`
  } else {
    files[`${baseName}.obj`] = obj
  }
  return files
}

export function zipEntriesToFileMap(
  zip: Record<string, Uint8Array>,
  strFromU8: (data: Uint8Array) => string
): Record<string, string | Uint8Array> {
  const files: Record<string, string | Uint8Array> = {}

  for (const [name, data] of Object.entries(zip)) {
    const normalized = name.replace(/\\/g, '/')
    if (normalized.endsWith('.usda') || normalized.endsWith('.usd')) {
      files[normalized] = strFromU8(data)
    } else {
      files[normalized] = data
    }
  }
  return files
}
