// File-association core: ops builder + reg-query parser. Pure — no Electron.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as path from 'node:path'
import * as yaml from 'js-yaml'

import {
  FILE_FAMILIES,
  registryOpsFor,
  registryOpsForRemoval,
  currentProgidFromRegQuery,
  progIdFor,
  friendlyNameFor,
  CLASSES_ROOT,
  type AssociationOp,
} from '../src/main/fileAssociations'
import { supportedExtensions } from '../src/renderer/app/formats/formatRegistry'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('family union covers every supported extension exactly once', () => {
  const seen = new Map<string, string>()
  for (const family of FILE_FAMILIES) {
    for (const ext of family.extensions) {
      assert.ok(!seen.has(ext), `extension .${ext} appears in ${seen.get(ext)} and ${family.id}`)
      assert.ok(supportedExtensions().includes(ext), `.${ext} must be a supported extension`)
      seen.set(ext, family.id)
    }
  }
  assert.equal(seen.size, supportedExtensions().length)
})

test('progIds are lower-cased and namespaced', () => {
  assert.equal(progIdFor('GLB'), 'AssetViewer.glb')
})

test('friendly names always non-empty and branded', () => {
  for (const family of FILE_FAMILIES) {
    for (const ext of family.extensions) {
      const name = friendlyNameFor(ext)
      assert.ok(name.startsWith('AssetViewer '), name)
    }
  }
})

test('registryOpsFor writes ProgID, DefaultIcon, command, and extension default', () => {
  const ops = registryOpsFor(['glb'], 'C:\\Apps\\AssetViewer.exe')
  // glb family = glb + gltf => 4 ops per extension
  assert.equal(ops.length, 8)
  const byKey = (kp: string) => ops.filter((o) => o.keyPath === kp)

  const progId = byKey(`${CLASSES_ROOT}\\AssetViewer.glb`)
  assert.equal(progId.length, 1)
  assert.equal(progId[0].kind, 'set')
  assert.equal(progId[0].value, friendlyNameFor('glb'))

  const icon = byKey(`${CLASSES_ROOT}\\AssetViewer.glb\\DefaultIcon`)
  assert.equal(icon[0].value, 'C:\\Apps\\AssetViewer.exe,0')

  const cmd = byKey(`${CLASSES_ROOT}\\AssetViewer.glb\\shell\\open\\command`)
  assert.equal(cmd[0].value, '"C:\\Apps\\AssetViewer.exe" "%1"')

  const assoc = byKey(`${CLASSES_ROOT}\\.glb`)
  assert.equal(assoc[0].value, 'AssetViewer.glb')

  // .gltf is in the same family and gets its own ProgID entries
  assert.ok(byKey(`${CLASSES_ROOT}\\AssetViewer.gltf\\DefaultIcon`).length === 1)
})

test('registryOpsFor with no families yields no ops', () => {
  assert.equal(registryOpsFor([], 'x.exe').length, 0)
})

test('unknown family ids are ignored', () => {
  assert.equal(registryOpsFor(['no-such-family'], 'x.exe').length, 0)
  // mixed: known one still applies
  const ops = registryOpsFor(['no-such-family', 'obj'], 'x.exe')
  assert.equal(ops.length, 4)
})

test('removal deletes ProgID subtree; clears ext default only when ours or unset', () => {
  const ops = registryOpsForRemoval(['stl'], {})
  const progDel = ops.find((o) => o.keyPath === `${CLASSES_ROOT}\\AssetViewer.stl`)
  assert.ok(progDel && progDel.kind === 'delete')
  const extDel = ops.find((o) => o.keyPath === `${CLASSES_ROOT}\\.stl`)
  assert.ok(extDel && extDel.kind === 'delete') // unknown current -> clear

  const kept = registryOpsForRemoval(['stl'], { stl: 'SomeOther.Prog' })
  assert.ok(!kept.some((o) => o.keyPath === `${CLASSES_ROOT}\\.stl`))

  const ours = registryOpsForRemoval(['stl'], { stl: 'AssetViewer.stl' })
  assert.ok(ours.some((o) => o.keyPath === `${CLASSES_ROOT}\\.stl` && o.kind === 'delete'))
})

test('currentProgidFromRegQuery parses reg.exe output', () => {
  const ours = 'HKEY_CURRENT_USER\\Software\\Classes\\.glb\n    (Default)    REG_SZ    AssetViewer.glb\n'
  assert.equal(currentProgidFromRegQuery('glb', ours), 'ours')

  const other = 'HKEY_CURRENT_USER\\Software\\Classes\\.glb\n    (Default)    REG_SZ    someapp.glb\n'
  assert.equal(currentProgidFromRegQuery('glb', other), 'other:someapp.glb')

  assert.equal(currentProgidFromRegQuery('glb', 'not found'), 'none')
  assert.equal(currentProgidFromRegQuery('glb', ''), 'none')
})

test('ops shape is executable by reg.exe argument builder', () => {
  const ops = registryOpsFor(['dxf'], 'C:\\x.exe')
  for (const op of ops as AssociationOp[]) {
    assert.ok(op.keyPath.startsWith('HKCU\\'))
    if (op.kind === 'set') {
      assert.ok(op.value && op.value.length > 0)
    }
  }
})

test('families stay in sync with electron-builder.yml fileAssociations extension list', () => {
  const yml = readFileSync(path.join(ROOT, 'electron-builder.yml'), 'utf8')
  const parsed = yaml.load(yml) as { fileAssociations?: Array<{ ext: string[] }> }
  const declared = [...parsed.fileAssociations?.[0]?.ext ?? []].sort()
  assert.deepEqual(declared, [...supportedExtensions()].sort())
})
