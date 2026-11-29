// EXP-0 import-boundary gate: the addon folders (export/fbx, export/usdc) must
// stay liftable — they may import only `three`, `three/addons/**`, or relative
// modules that resolve inside their own addon root, and must never use
// `instanceof` against three classes (app code passes `isMesh`-style flags).
// See plannedUpdates/0.4.0/plan.md — EXP-0 step 2.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as path from 'node:path'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ADDONS = ['src/renderer/viewer/export/fbx', 'src/renderer/viewer/export/usdc']

function listTsFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...listTsFiles(full))
    else if (entry.name.endsWith('.ts')) out.push(full)
  }
  return out
}

/** Strip line/block comments so license headers and prose never false-positive. */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1')
}

function moduleSpecifiers(src: string): string[] {
  const code = stripComments(src)
  const specs: string[] = []
  const patterns = [
    /(?:^|\n)\s*(?:import|export)[^'"();]*?from\s*['"]([^'"]+)['"]/g,
    /(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ]
  for (const re of patterns) {
    for (const m of code.matchAll(re)) specs.push(m[1])
  }
  return specs
}

test('addon entry points and type contracts exist', () => {
  for (const rel of [
    'src/renderer/viewer/export/fbx/FBXExporter.ts',
    'src/renderer/viewer/export/fbx/types.ts',
    'src/renderer/viewer/export/usdc/USDCExporter.ts',
    'src/renderer/viewer/export/usdc/types.ts',
  ]) {
    assert.ok(existsSync(path.join(ROOT, rel)), `missing ${rel}`)
  }
})

test('addon imports are three, three/addons/**, or intra-addon only', () => {
  const violations: string[] = []
  for (const addon of ADDONS) {
    const rootPosix = addon.replaceAll('\\', '/')
    for (const file of listTsFiles(path.join(ROOT, addon))) {
      const relFile = path.relative(ROOT, file).replaceAll('\\', '/')
      const dirPosix = path.posix.dirname(relFile)
      for (const spec of moduleSpecifiers(readFileSync(file, 'utf8'))) {
        if (spec === 'three' || spec.startsWith('three/addons/')) continue
        if (spec.startsWith('./') || spec.startsWith('../')) {
          const resolved = path.posix.normalize(path.posix.join(dirPosix, spec))
          if (resolved === rootPosix || resolved.startsWith(rootPosix + '/')) continue
          violations.push(`${relFile}: relative import '${spec}' escapes the addon root`)
        } else {
          violations.push(`${relFile}: non-addon import '${spec}'`)
        }
      }
    }
  }
  assert.deepEqual(violations, [])
})

test('addons never use instanceof against three classes', () => {
  const violations: string[] = []
  const patterns = [
    /\binstanceof\s+THREE\.\w+/, // any three member (covers subclasses like InstancedMesh)
    /\binstanceof\s+(?:Mesh|Material|Texture|Object3D|BufferGeometry|Group)\b/, // bare names
  ]
  for (const addon of ADDONS) {
    for (const file of listTsFiles(path.join(ROOT, addon))) {
      const code = stripComments(readFileSync(file, 'utf8'))
      for (const re of patterns) {
        const m = re.exec(code)
        if (m) {
          violations.push(`${path.relative(ROOT, file)}: ${m[0]} — use isMesh-style flags`)
        }
      }
    }
  }
  assert.deepEqual(violations, [])
})
