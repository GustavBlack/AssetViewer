// Exporter registry — capability-gated export UX (roadmap pattern).
// Each exporter declares what it accepts, why it might be disabled, and a
// lossy-export warning. The export panel renders from this registry: enabled
// for compatible assets, visible-but-disabled with a tooltip reason otherwise,
// and warning() drives the hint + confirm dialog before lossy exports run.
import { exportModel, type ExportFormat, type ExportOptions, type ExportResult } from '../ModelExporter'
import { bakeOrientation } from './bake'
import type * as THREE from 'three'
import type { AssetCapabilities, LoadedAsset } from '../../app/assets/assetModel'

/** Per-export mode (FBX-4 texture-mode menu). Formats without modes keep one-click buttons. */
export interface ExporterMode {
  /** Stable id forwarded as ExportOptions. */
  id: string
  label: string
  options: ExportOptions
}

export interface ExporterDefinition {
  format: ExportFormat
  label: string
  /** Whether this export is meaningful for the asset's capabilities. */
  accepts: (caps: AssetCapabilities) => boolean
  /** Reason shown as a tooltip when the export is disabled. */
  reason: (caps: AssetCapabilities) => string
  /** Lossy-export notice; shown as inline hint + confirm when present. */
  warning?: (caps: AssetCapabilities) => string | undefined
  /** Modes for the per-export choice menu; absent = plain one-click button. */
  modes?: ExporterMode[]
  /** Perform the export against a baked clone of the asset (orientation applied). */
  run: (asset: LoadedAsset, orientation: THREE.Quaternion, options?: ExportOptions) => Promise<ExportResult>
}

const MESH_EXPORTERS = ['glb', 'obj', 'fbx', 'usd', 'usdc', 'usdz', 'stl'] as const

/** Mesh-based formats require triangle surfaces — unavailable for splats/point clouds. */
function meshOnlyReason(kind: AssetCapabilities['kind']): string {
  if (kind === 'gaussian-splat') {
    return 'unavailable: Gaussian splats do not contain triangle surfaces.'
  }
  if (kind === 'point-cloud') {
    return 'unavailable: point clouds have no triangle surfaces.'
  }
  return 'unavailable: the current asset has no triangle geometry.'
}

const meshOnly =
  (
    format: ExportFormat,
    label: string,
    extra?: Pick<ExporterDefinition, 'warning' | 'modes'>
  ): ExporterDefinition => ({
    format,
    label,
    accepts: (caps) => !caps.isGaussianSplat && caps.hasFaces,
    reason: (caps) => `${label} ${meshOnlyReason(caps.kind)}`,
    run: (asset, orientation, options) => exportModel(bakeOrientation(asset.object!, orientation), format, 'export', options),
    ...extra,
  })

/**
 * Formats that keep meshes, materials, textures, and hierarchy but have no
 * animation or camera/light authoring this release (FBX-4 / USDC-3). Never
 * silent: the registry surfaces this as an inline hint + confirm dialog, and
 * whatever else the exporter drops arrives through its own onWarning.
 */
function droppedContentWarning(label: string) {
  return (caps: AssetCapabilities): string | undefined => {
    const drops: string[] = []
    if (caps.hasAnimation) drops.push('animation')
    if (caps.hasCamerasOrLights) drops.push('cameras/lights')
    if (drops.length === 0) return undefined
    return `${label} export keeps meshes, materials, textures, and hierarchy. ${drops.join(' and ')} will be discarded.`
  }
}

export const EXPORTERS: ExporterDefinition[] = [
  meshOnly('glb', 'GLB'),
  meshOnly('obj', 'OBJ'),
  meshOnly('fbx', 'FBX', {
    warning: droppedContentWarning('FBX'),
    modes: [
      { id: 'embedded', label: 'Embedded textures (single .fbx)', options: { embedTextures: true } },
      { id: 'package', label: 'Package folder (.fbx + textures/)', options: { embedTextures: false } },
    ],
  }),
  meshOnly('usd', 'USD'),
  meshOnly('usdc', 'USDC', { warning: droppedContentWarning('USDC') }),
  meshOnly('usdz', 'USDZ'),
  {
    format: 'stl',
    label: 'STL',
    accepts: (caps) => !caps.isGaussianSplat && caps.hasFaces,
    reason: (caps) => `STL ${meshOnlyReason(caps.kind)}`,
    warning: (caps) =>
      caps.hasTextures || caps.hasVertexColors || caps.hasAnimation || caps.hasCamerasOrLights
        ? 'STL retains surface geometry only. Materials, textures, vertex colors, cameras, and animation will be discarded.'
        : undefined,
    run: (asset, orientation) => exportModel(bakeOrientation(asset.object!, orientation), 'stl'),
  },
  {
    format: 'ply',
    label: 'PLY',
    // PLY works for both triangle meshes and point clouds.
    accepts: (caps) => !caps.isGaussianSplat && (caps.hasFaces || caps.kind === 'point-cloud'),
    reason: (caps) =>
      caps.kind === 'gaussian-splat'
        ? 'PLY unavailable: Gaussian splats have no point-cloud PLY representation.'
        : 'PLY unavailable: the current asset has no mesh or point data.',
    warning: (caps) =>
      caps.hasTextures || caps.hasAnimation
        ? 'PLY export keeps geometry and vertex colors. Textures, materials, and animation will be discarded.'
        : undefined,
    run: (asset, orientation) => exportModel(bakeOrientation(asset.object!, orientation), 'ply'),
  },
]

export function getExporter(format: ExportFormat): ExporterDefinition | undefined {
  return EXPORTERS.find((def) => def.format === format)
}

export { MESH_EXPORTERS }
