// formatRegistry — the single source of truth for every format AssetViewer
// supports: extensions, expected asset category, content sniff, and resource
// budget. The loader registry dispatches; this registry decides WHAT MAY LOAD.
//
// Note: electron-builder.yml fileAssociations cannot be derived at runtime.
// tests/registrationMatrix.test.ts cross-asserts this registry against
// fileOpen.ts, the renderer allowlist, and the YAML — keep them in sync.

import type { AssetKind } from '../assets/assetModel'
import { checkBudget, type ResourceBudget, type BudgetCheckInput, type BudgetCheckResult } from './budgets'
import { sniffFile } from './sniff'

export type FormatCategory = 'mesh' | 'scene' | 'cad' | 'point-cloud' | 'splat'

export interface FormatDescriptor {
  id: string
  label: string
  extensions: string[]
  category: FormatCategory
  budget: ResourceBudget
  /** Lazy-loaded WASM engine metadata (availability UX + package accounting). */
  lazyWasm?: { libraryPath: string; approxBytes: number }
  /** 'best-effort', version limits, etc. */
  notes?: string
}

import { CAD_BUDGET, DEFAULT_BUDGETS, MESH_BUDGET, POINT_CLOUD_BUDGET, SPLAT_BUDGET } from './budgets'

export const FORMATS: FormatDescriptor[] = [
  // ===== Mesh & scene formats (shipped 0.1.x/0.2.0) =====
  {
    id: 'gltf',
    label: 'glTF Binary',
    extensions: ['glb', 'gltf'],
    category: 'scene',
    budget: MESH_BUDGET,
  },
  { id: 'fbx', label: 'FBX', extensions: ['fbx'], category: 'scene', budget: MESH_BUDGET },
  { id: 'obj', label: 'OBJ', extensions: ['obj'], category: 'mesh', budget: MESH_BUDGET, notes: 'MTL sidecars resolve via model:// when loaded from disk.' },
  {
    id: 'usd',
    label: 'USD',
    extensions: ['usd', 'usda', 'usdc', 'usdz'],
    category: 'scene',
    budget: MESH_BUDGET,
    notes: 'Sidecar resolution via listUsdSidecars; exports are writer-based.',
  },
  { id: 'stl', label: 'STL', extensions: ['stl'], category: 'mesh', budget: MESH_BUDGET },
  { id: 'ply', label: 'PLY', extensions: ['ply'], category: 'mesh', budget: POINT_CLOUD_BUDGET, notes: 'Header-classified mesh / point-cloud / splat (plyClassify).' },
  { id: '3mf', label: '3MF', extensions: ['3mf'], category: 'mesh', budget: MESH_BUDGET },
  { id: 'dae', label: 'Collada (DAE)', extensions: ['dae'], category: 'scene', budget: MESH_BUDGET, notes: 'Best-effort import; re-export to GLB recommended.' },
  { id: '3ds', label: '3DS', extensions: ['3ds'], category: 'mesh', budget: MESH_BUDGET, notes: 'Best-effort import; textures via model:// sidecars.' },

  // ===== 0.3.0: splats, lidar, CAD/BIM, niche =====
  {
    id: 'splat',
    label: 'Gaussian Splat',
    extensions: ['splat'],
    category: 'splat',
    budget: SPLAT_BUDGET,
    notes: 'Headerless binary (32 bytes/splat); no magic — size-validated.',
  },
  {
    id: 'las',
    label: 'LAS lidar',
    extensions: ['las', 'laz'],
    category: 'point-cloud',
    budget: POINT_CLOUD_BUDGET,
    notes: 'LAS/LAZ up to v1.3 (loaders.gl limitation); v1.4 fails gracefully.',
  },
  {
    id: 'rhino-3dm',
    label: 'Rhino 3DM',
    extensions: ['3dm'],
    category: 'cad',
    budget: CAD_BUDGET,
    lazyWasm: { libraryPath: '/rhino3dm/', approxBytes: 1_200_000 },
    notes: 'Phase R — certification-heavy format (see RHINO-CERTIFICATION.md).',
  },
  {
    id: 'step',
    label: 'STEP',
    extensions: ['step', 'stp'],
    category: 'cad',
    budget: CAD_BUDGET,
    lazyWasm: { libraryPath: '/occt/', approxBytes: 7_300_000 },
    notes: 'Tessellated import via OpenCascade (LGPL-2.1 wasm).',
  },
  {
    id: 'iges',
    label: 'IGES',
    extensions: ['iges', 'igs'],
    category: 'cad',
    budget: CAD_BUDGET,
    lazyWasm: { libraryPath: '/occt/', approxBytes: 7_300_000 },
    notes: 'Tessellated import via OpenCascade (LGPL-2.1 wasm).',
  },
  {
    id: 'ifc',
    label: 'IFC (BIM)',
    extensions: ['ifc'],
    category: 'cad',
    budget: CAD_BUDGET,
    lazyWasm: { libraryPath: '/webifc/', approxBytes: 2_500_000 },
  },
  { id: 'dxf', label: 'DXF', extensions: ['dxf'], category: 'mesh', budget: MESH_BUDGET, notes: 'Line/polyline entities; best-effort.' },
  { id: 'vrml', label: 'VRML', extensions: ['wrl', 'vrml'], category: 'scene', budget: MESH_BUDGET, notes: 'Best-effort.' },
  { id: 'vtk', label: 'VTK', extensions: ['vtk'], category: 'mesh', budget: MESH_BUDGET, notes: 'Best-effort.' },
  { id: 'amf', label: 'AMF', extensions: ['amf'], category: 'mesh', budget: MESH_BUDGET, notes: 'Best-effort.' },
  { id: 'off', label: 'OFF', extensions: ['off'], category: 'mesh', budget: MESH_BUDGET, notes: 'Custom ASCII parser.' },
]

// ===== Derivation helpers (the three extension lists derive from here) =====

export function supportedExtensions(): string[] {
  return FORMATS.flatMap((f) => f.extensions)
}

export function descriptorFor(ext: string): FormatDescriptor | undefined {
  const e = ext.toLowerCase()
  return FORMATS.find((f) => f.extensions.includes(e))
}

export function dialogFilters(): { name: string; extensions: string[] }[] {
  const filters = FORMATS.filter((f) => f.extensions.length > 0).map((f) => ({
    name: f.label,
    extensions: f.extensions,
  }))
  return [{ name: '3D Models', extensions: supportedExtensions() }, ...filters]
}

/**
 * The gate: extension check + content sniff + budget pre-check, in one call.
 * Throws no errors — returns structured results for the pipeline to map
 * to LoadError.
 */
export type GateDecision =
  | { ok: true; descriptor: FormatDescriptor }
  | {
      ok: false
      code: 'unsupported-format' | 'sniff-mismatch' | 'too-large' | 'too-many-points' | 'too-many-triangles'
      userMessage: string
      tier?: 'confirm' | 'block'
    }

export function gate(
  ext: string,
  fileBytes: number,
  headBytes: Uint8Array,
  headerFacts: Omit<BudgetCheckInput, 'fileBytes'> = {},
  budgetOverride?: ResourceBudget
): GateDecision {
  const descriptor = descriptorFor(ext)
  if (!descriptor) {
    return {
      ok: false,
      code: 'unsupported-format',
      userMessage: `Unsupported format: .${ext.toLowerCase()}`,
    }
  }

  const sniff = sniffFile(ext.toLowerCase(), headBytes)
  if (!sniff.ok) {
    const detected = sniff.detected ? ` The file looks like: ${sniff.detected}.` : ''
    return {
      ok: false,
      code: 'sniff-mismatch',
      userMessage: `This file may be renamed or corrupt: it has a .${ext.toLowerCase()} extension but ${sniff.reason ?? 'its content does not match'}.${detected}`,
    }
  }

  const budget = checkBudget(budgetOverride ?? descriptor.budget, { fileBytes, ...headerFacts })
  if (!budget.ok) {
    return {
      ok: false,
      code: budget.code as 'too-large' | 'too-many-points' | 'too-many-triangles',
      userMessage: budget.message,
      tier: budget.tier as 'confirm' | 'block',
    }
  }

  return { ok: true, descriptor }
}

export { DEFAULT_BUDGETS }
