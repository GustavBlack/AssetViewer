// Test-only bridges for the USDC-2/USDC-3 gates:
//   - the vendored crate reader (plain JS the addon tsconfig cannot type, so it
//     is reached through a runtime-resolved specifier and described locally)
//   - the dev-only OpenUSD oracle (`.venv-usd`, usd-core) plus the repo's
//     compliance script — every caller skips when the venv is absent.

import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as path from 'node:path'
import type { LoaderDefinition } from '../../src/renderer/viewer/loaders/loaderRegistry'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const VENV_PYTHON = path.join(ROOT, '.venv-usd', 'Scripts', 'python.exe')
const COMPLIANCE_SCRIPT = path.join(ROOT, 'scripts', 'validateUsdCore.py')

export interface SpecView {
  specType: number
  /** Field name → decoded value (tokens as strings, arrays as typed arrays). */
  fields: Record<string, unknown>
}

export interface UsdCrateParser {
  parseData(buffer: ArrayBuffer): { specsByPath: Record<string, SpecView> }
  paths: string[]
  tokens: string[]
}

export interface VendoredUsd {
  USDCParser: new () => UsdCrateParser
  usdLoader: LoaderDefinition
}

let vendoredUsdPromise: Promise<VendoredUsd> | undefined

/** The vendored USDCParser plus the app's usd loader entry point. */
export function vendoredUsd(): Promise<VendoredUsd> {
  // Dynamic import is required, not stylistic: `loaders/usd/USDCParser.js` is
  // vendored plain JS with no declarations, so a static import would leave the
  // type-checking gate unable to describe (or even resolve) it. The specifier is
  // built at runtime and the surface is described by UsdCrateParser above.
  vendoredUsdPromise ??= (async (): Promise<VendoredUsd> => {
    const dir = ['..', '..', 'src', 'renderer', 'viewer', 'loaders'].join('/')
    const reader = (await import(`${dir}/usd/USDCParser.js`)) as {
      USDCParser: new () => UsdCrateParser
    }
    const module = (await import(`${dir}/usd.ts`)) as { usdLoader: LoaderDefinition }
    return { USDCParser: reader.USDCParser, usdLoader: module.usdLoader }
  })()
  return vendoredUsdPromise
}

/** Loader deps for driving the app's `usd` loader path off a buffer. */
export function crateLoaderDeps(buffer: ArrayBuffer) {
  return {
    manager: {} as never,
    readSourceBuffer: async () => buffer,
    listUsdSidecars: async () => ({}),
  }
}

/** Flattened-stage facts the OpenUSD oracle reports back. */
export interface OracleStage {
  defaultPrim: string
  defaultType: string
  metersPerUnit: number
  upAxis: string
  prims: [string, string][]
  bindings: Record<string, string>
  points: Record<string, number>
  extent: Record<string, [number[], number[]] | null>
  st: Record<string, number[][]>
  /** Shader prim path → `inputs:varname` value (UsdPrimvarReader_float2). */
  varname: Record<string, string>
}

const ORACLE_SOURCE = `
import json, sys
from pxr import Usd, UsdGeom, UsdShade

stage = Usd.Stage.Open(sys.argv[1])
default = stage.GetDefaultPrim()
out = {
    "defaultPrim": str(default.GetPath()) if default else "",
    "defaultType": str(default.GetTypeName()) if default else "",
    "metersPerUnit": stage.GetMetadata("metersPerUnit"),
    "upAxis": str(stage.GetMetadata("upAxis")),
    "prims": [[str(p.GetPath()), str(p.GetTypeName())] for p in stage.Traverse()],
    "bindings": {},
    "points": {},
    "extent": {},
    "st": {},
    "varname": {},
}
for prim in stage.Traverse():
    type_name = str(prim.GetTypeName())
    if type_name == "Shader":
        input_ = UsdShade.Shader(prim).GetInput("varname")
        if input_:
            out["varname"][str(prim.GetPath())] = str(input_.Get())
    if type_name in ("Mesh", "GeomSubset"):
        bound, _rel = UsdShade.MaterialBindingAPI(prim).ComputeBoundMaterial()
        if bound:
            out["bindings"][str(prim.GetPath())] = str(bound.GetPath())
    if type_name == "Mesh":
        mesh = UsdGeom.Mesh(prim)
        points = mesh.GetPointsAttr().Get()
        out["points"][str(prim.GetPath())] = len(points) if points else 0
        extent = mesh.GetExtentAttr().Get()
        out["extent"][str(prim.GetPath())] = [list(corner) for corner in extent] if extent else None
        st = UsdGeom.PrimvarsAPI(prim).GetPrimvar("st")
        if st and st.Get():
            out["st"][str(prim.GetPath())] = [list(value) for value in st.Get()]
print(json.dumps(out))
`

/** Whether the dev-only usd-core interpreter is installed. */
export function usdCoreAvailable(): boolean {
  return existsSync(VENV_PYTHON)
}

/** Opens `cratePath` with OpenUSD and returns the flattened-stage facts. */
export function openWithUsdCore(cratePath: string): OracleStage {
  const result = spawnSync(VENV_PYTHON, ['-c', ORACLE_SOURCE, cratePath], { encoding: 'utf8' })
  if (result.status !== 0) {
    throw new Error(`usd-core could not open ${cratePath}: ${result.stderr.trim()}`)
  }
  return JSON.parse(result.stdout) as OracleStage
}

export interface ComplianceVerdict {
  status: number
  output: string
}

/** Runs the repo's OpenUSD compliance script against an existing crate. */
export function runComplianceCheck(cratePath: string): ComplianceVerdict {
  const result = spawnSync(VENV_PYTHON, [COMPLIANCE_SCRIPT, '--crate', cratePath], {
    cwd: ROOT,
    encoding: 'utf8',
  })
  return { status: result.status ?? -1, output: `${result.stdout}${result.stderr}` }
}
