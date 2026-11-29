// File-association core — pure logic, no Electron.
//
// Strategy: per-extension ProgIDs under HKCU\Software\Classes (per-user hive
// → no elevation). Applying a family writes an `AssetViewer.<ext>` ProgID
// (description, DefaultIcon, open command) and points `.ext`'s default value
// at it. Removing deletes our ProgID subtree and clears `.ext`'s default ONLY
// if it still points at us — other apps' ProgIDs are never touched.
//
// Windows' per-extension UserChoice key is hash-protected and out of reach
// by design; the ProgID surface is the supported path. If another app holds
// UserChoice, Windows may show its picker once — that's expected and
// documented in the About modal copy.

import { execFile } from 'child_process'

export interface AssociationOp {
  kind: 'set' | 'delete'
  /** Full registry path, e.g. HKCU\Software\Classes\.glb */
  keyPath: string
  /** Value name; undefined = (Default) value. */
  valueName?: string
  /** REG_SZ data; required for 'set'. */
  value?: string
}

export interface AssociationFamily {
  id: string
  label: string
  extensions: string[]
}

/** Family grouping for the About modal checkbox list — all 28 extensions, union asserted by test. */
export const FILE_FAMILIES: AssociationFamily[] = [
  { id: 'glb', label: 'GLB / glTF', extensions: ['glb', 'gltf'] },
  { id: 'fbx', label: 'FBX', extensions: ['fbx'] },
  { id: 'obj', label: 'OBJ', extensions: ['obj'] },
  { id: 'stl', label: 'STL', extensions: ['stl'] },
  { id: 'ply', label: 'PLY', extensions: ['ply'] },
  { id: 'usd', label: 'USD (usd/usda/usdc/usdz)', extensions: ['usd', 'usda', 'usdc', 'usdz'] },
  { id: 'splat', label: 'Gaussian Splat', extensions: ['splat'] },
  { id: 'las', label: 'LAS / LAZ point cloud', extensions: ['las', 'laz'] },
  { id: '3mf', label: '3MF', extensions: ['3mf'] },
  { id: 'dae', label: 'Collada (DAE)', extensions: ['dae'] },
  { id: '3ds', label: '3DS', extensions: ['3ds'] },
  { id: '3dm', label: 'Rhino 3DM', extensions: ['3dm'] },
  { id: 'step', label: 'STEP', extensions: ['step', 'stp'] },
  { id: 'iges', label: 'IGES', extensions: ['iges', 'igs'] },
  { id: 'ifc', label: 'IFC (BIM)', extensions: ['ifc'] },
  { id: 'dxf', label: 'DXF', extensions: ['dxf'] },
  { id: 'vrml', label: 'VRML', extensions: ['wrl', 'vrml'] },
  { id: 'vtk', label: 'VTK', extensions: ['vtk'] },
  { id: 'amf', label: 'AMF', extensions: ['amf'] },
  { id: 'off', label: 'OFF', extensions: ['off'] },
]

export const CLASSES_ROOT = 'HKCU\\Software\\Classes'

export function progIdFor(ext: string): string {
  return `AssetViewer.${ext.toLowerCase()}`
}

export function friendlyNameFor(ext: string): string {
  const labels: Record<string, string> = {
    glb: 'GLB Model', gltf: 'glTF Model', fbx: 'FBX Model', obj: 'OBJ Model',
    stl: 'STL Model', ply: 'PLY Model', usd: 'USD Scene', usda: 'USD Scene (ASCII)',
    usdc: 'USD Crate', usdz: 'USDZ Scene', splat: 'Gaussian Splat Cloud',
    las: 'LAS Point Cloud', laz: 'LAZ Point Cloud', '3mf': '3MF Model',
    dae: 'Collada Scene', '3ds': '3DS Model', '3dm': 'Rhino Model',
    step: 'STEP Model', stp: 'STEP Model', iges: 'IGES Model', igs: 'IGES Model',
    ifc: 'IFC BIM Model', dxf: 'DXF Drawing', wrl: 'VRML Scene',
    vrml: 'VRML Scene', vtk: 'VTK Dataset', amf: 'AMF Model', off: 'OFF Mesh',
  }
  return `AssetViewer ${labels[ext.toLowerCase()] ?? `${ext.toUpperCase()} Model`}`
}

/**
 * Build the ops to apply the given family id set.
 * @param exePath absolute path of the running exe (quoted into the command).
 */
export function registryOpsFor(familyIds: Iterable<string>, exePath: string): AssociationOp[] {
  const ops: AssociationOp[] = []
  const wanted = new Set(
    [...familyIds].flatMap((id) => FILE_FAMILIES.find((f) => f.id === id)?.extensions ?? [])
  )

  for (const family of FILE_FAMILIES) {
    for (const ext of family.extensions) {
      if (!wanted.has(ext)) continue
      const progId = progIdFor(ext)
      ops.push(
        { kind: 'set', keyPath: `${CLASSES_ROOT}\\${progId}`, value: friendlyNameFor(ext) },
        { kind: 'set', keyPath: `${CLASSES_ROOT}\\${progId}\\DefaultIcon`, value: `${exePath},0` },
        { kind: 'set', keyPath: `${CLASSES_ROOT}\\${progId}\\shell\\open\\command`, value: `"${exePath}" "%1"` },
        { kind: 'set', keyPath: `${CLASSES_ROOT}\\.${ext}`, value: progId },
      )
    }
  }
  return ops
}

/**
 * Build the ops to REMOVE our association for the given family id set:
 * delete the ProgID subtree, and clear `.ext`'s default only when it still
 * points at us (never clobber another app's ProgID).
 * @param currentProgidByExt map of what `.ext` currently points to (from status query)
 */
export function registryOpsForRemoval(
  familyIds: Iterable<string>,
  currentProgidByExt: Record<string, string | null>
): AssociationOp[] {
  const ops: AssociationOp[] = []
  const wanted = new Set(
    [...familyIds].flatMap((id) => FILE_FAMILIES.find((f) => f.id === id)?.extensions ?? [])
  )

  for (const family of FILE_FAMILIES) {
    for (const ext of family.extensions) {
      if (!wanted.has(ext)) continue
      ops.push({ kind: 'delete', keyPath: `${CLASSES_ROOT}\\${progIdFor(ext)}` })
      const current = currentProgidByExt[ext]
      if (current === null || current === undefined || current === progIdFor(ext)) {
        ops.push({ kind: 'delete', keyPath: `${CLASSES_ROOT}\\.${ext}`, valueName: '(Default)' })
      }
    }
  }
  return ops
}

/** ProgID association status for one extension. */
export type AssociationState =
  | 'ours'
  | `other:${string}`
  | 'none'

/**
 * Parse `reg query HKCU\Software\Classes\.ext /ve` stdout into state.
 * Matches our registryOps writes (REG_SZ default value).
 */
export function currentProgidFromRegQuery(ext: string, stdout: string): AssociationState {
  const ours = progIdFor(ext)
  // reg query output lines: "    (Default)    REG_SZ    AssetViewer.glb"
  const m = stdout.match(/^\s*\(Default\)\s+REG_SZ\s+(.*)$/im)
  if (!m) return 'none'
  const value = m[1].trim()
  if (value === ours) return 'ours'
  return `other:${value}`
}

export function exeCommandFor(ext: string): string {
  return `"${process.execPath}" "%1"` // informational parity with registryOpsFor
}

// ===== Execution side (Electron main) =====

function reg(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile('reg', args, { windowsHide: true }, (err, stdout, stderr) => {
      // reg.exe signals "not found" through a nonzero exit code, not stderr.
      const code = err && typeof (err as NodeJS.ErrnoException).code === 'number'
        ? ((err as unknown as { code: number }).code)
        : err ? 1 : 0
      resolve({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') })
    })
  })
}

/** Map ops to reg.exe argv (exported for tests to assert the exact commands). */
export function regArgsFor(op: AssociationOp): string[] {
  if (op.kind === 'set') {
    const args = ['add', op.keyPath]
    if (op.valueName && op.valueName !== '(Default)') args.push('/v', op.valueName)
    else args.push('/ve')
    args.push('/t', 'REG_SZ', '/d', op.value ?? '', '/f')
    return args
  }
  // delete — /f suppresses the "are you sure" prompt; /va + valueName only when scoped
  const args = ['delete', op.keyPath]
  if (op.valueName && op.valueName !== '(Default)') args.push('/v', op.valueName)
  args.push('/f')
  return args
}

export interface ApplyReport {
  applied: number
  failed: Array<{ keyPath: string; stderr: string }>
}

/** Execute ops sequentially; report per-op failures but keep applying. */
export async function applyRegistryOps(ops: AssociationOp[]): Promise<ApplyReport> {
  const report: ApplyReport = { applied: 0, failed: [] }
  for (const op of ops) {
    const { code, stderr } = await reg(regArgsFor(op))
    if (code === 0) {
      report.applied++
    } else {
      report.failed.push({ keyPath: op.keyPath, stderr: stderr.trim() })
    }
  }
  return report
}

/** Current live state of one extension's class default (reg query). */
export async function queryAssociationState(ext: string): Promise<AssociationState> {
  const { stdout } = await reg(['query', `${CLASSES_ROOT}\\.${ext}`, '/ve'])
  return currentProgidFromRegQuery(ext, stdout)
}

/** Status for every extension in the given families: ours / other:<progid> / none. */
export async function queryAssociationStates(
  exts: Iterable<string>
): Promise<Record<string, AssociationState>> {
  const out: Record<string, AssociationState> = {}
  for (const ext of exts) {
    out[ext] = await queryAssociationState(ext)
  }
  return out
}
