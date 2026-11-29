// Asset representation model — the roadmap's central design rule:
// treat a loaded file by its underlying asset representation (mesh, scene,
// CAD, point cloud, Gaussian splat), not only by filename extension.
import type { Object3D, AnimationClip } from 'three'

export type AssetKind = 'mesh' | 'scene' | 'cad' | 'point-cloud' | 'gaussian-splat'

export const ASSET_KIND_LABELS: Record<AssetKind, string> = {
  mesh: 'MESH',
  scene: 'SCENE',
  cad: 'CAD',
  'point-cloud': 'POINT CLOUD',
  'gaussian-splat': 'SPLAT',
}

export interface AssetCapabilities {
  kind: AssetKind
  sourceFormat: string

  hasFaces: boolean
  hasVertexColors: boolean
  hasMaterials: boolean
  hasTextures: boolean
  hasUVs: boolean
  hasNormals: boolean
  hasAnimation: boolean
  hasCamerasOrLights: boolean
  hasSourceMetadata: boolean

  isGaussianSplat: boolean
  isTessellatedFromCad: boolean
}

export interface LoadedAsset {
  capabilities: AssetCapabilities
  object: Object3D | null
  sourceFile?: File
  sourceData?: ArrayBuffer
  metadata?: Record<string, unknown>
}

export interface CapabilityOptions {
  animations?: AnimationClip[]
  metadata?: Record<string, unknown>
}

/**
 * 0.5.0: capability record for a scene of several loaded objects — a flag is
 * set when any object has it. Objects of one kind keep that kind; a mix reads
 * as a 'scene'. Splats never mix (the viewer loads them alone).
 */
export function mergeCapabilities(list: readonly AssetCapabilities[]): AssetCapabilities {
  const first = list[0]
  const any = (pick: (caps: AssetCapabilities) => boolean): boolean => list.some(pick)
  const sameKind = list.every((caps) => caps.kind === first.kind)
  const sameFormat = list.every((caps) => caps.sourceFormat === first.sourceFormat)
  const kind: AssetKind = sameKind ? first.kind : 'scene'
  return {
    kind,
    sourceFormat: sameFormat ? first.sourceFormat : 'mixed',
    hasFaces: any((c) => c.hasFaces),
    hasVertexColors: any((c) => c.hasVertexColors),
    hasMaterials: any((c) => c.hasMaterials),
    hasTextures: any((c) => c.hasTextures),
    hasUVs: any((c) => c.hasUVs),
    hasNormals: any((c) => c.hasNormals),
    hasAnimation: any((c) => c.hasAnimation),
    hasCamerasOrLights: any((c) => c.hasCamerasOrLights),
    hasSourceMetadata: any((c) => c.hasSourceMetadata),
    isGaussianSplat: kind === 'gaussian-splat',
    isTessellatedFromCad: kind === 'cad',
  }
}

/**
 * Inspect a loaded scene graph and build its capability record. Extension is
 * input metadata (`sourceFormat`); the capability flags decide which viewport
 * tools, statistics, and exports are meaningful.
 */
export function buildCapabilities(
  kind: AssetKind,
  sourceFormat: string,
  root: Object3D | null,
  options: CapabilityOptions = {}
): AssetCapabilities {
  let hasFaces = false
  let hasVertexColors = false
  let hasMaterials = false
  let hasTextures = false
  let hasUVs = false
  let hasNormals = false
  let hasCamerasOrLights = false

  root?.traverse((child) => {
    const anyMesh = child as { isMesh?: boolean; isPoints?: boolean }
    if (anyMesh.isMesh || anyMesh.isPoints) {
      const mesh = child as unknown as {
        geometry?: { attributes?: Record<string, { count: number }> }
        material?: unknown
      }
      const attrs = mesh.geometry?.attributes ?? {}
      if (attrs.position && attrs.position.count > 0) {
        hasFaces = true // points also carry positions; meshes carry faces
        if (anyMesh.isPoints) hasFaces = false
      }
      if (attrs.color) hasVertexColors = true
      if (attrs.uv || attrs.uv1 || attrs.uv2) hasUVs = true
      if (attrs.normal) hasNormals = true
      if (mesh.material) hasMaterials = true
      const mat = mesh.material as
        | { map?: unknown; alphaMap?: unknown; normalMap?: unknown; roughnessMap?: unknown; metalnessMap?: unknown; emissiveMap?: unknown }
        | undefined
      if (
        mat &&
        (mat.map || mat.alphaMap || mat.normalMap || mat.roughnessMap || mat.metalnessMap || mat.emissiveMap)
      ) {
        hasTextures = true
      }
    }
    const cameraOrLight = child as { isCamera?: boolean; isLight?: boolean }
    if (cameraOrLight.isCamera || cameraOrLight.isLight) {
      hasCamerasOrLights = true
    }
  })

  const hasAnimation = Boolean(options.animations && options.animations.length > 0)
  const hasSourceMetadata = Boolean(options.metadata && Object.keys(options.metadata).length > 0)

  return {
    kind,
    sourceFormat,
    hasFaces,
    hasVertexColors,
    hasMaterials,
    hasTextures,
    hasUVs,
    hasNormals,
    hasAnimation,
    hasCamerasOrLights,
    hasSourceMetadata,
    isGaussianSplat: kind === 'gaussian-splat',
    isTessellatedFromCad: kind === 'cad',
  }
}
