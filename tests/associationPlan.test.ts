// 0.5.1: Settings > File associations rules (additive-only model).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  INSTALLER_PROGID,
  appMode,
  applyResultSummary,
  familyOwnership,
  groupFamilies,
  normaliseStates,
  ownedCount,
  pendingAssociations,
  pendingSummary,
  takesFromAnotherApp,
  type AssociationFamilyInfo,
} from '../src/renderer/app/ui/associationPlan'
import { descriptorFor } from '../src/renderer/app/formats/formatRegistry'
import { FILE_FAMILIES } from '../src/main/fileAssociations'

const usd: AssociationFamilyInfo = { id: 'usd', label: 'USD', extensions: ['usd', 'usda', 'usdc', 'usdz'] }
const fbx: AssociationFamilyInfo = { id: 'fbx', label: 'FBX', extensions: ['fbx'] }
const stl: AssociationFamilyInfo = { id: 'stl', label: 'STL', extensions: ['stl'] }
const obj: AssociationFamilyInfo = { id: 'obj', label: 'OBJ', extensions: ['obj'] }

test('familyOwnership: the four states', () => {
  assert.equal(familyOwnership(['stl'], { stl: 'ours' }), 'owned')
  assert.equal(familyOwnership(['usd', 'usda'], { usd: 'ours', usda: 'ours' }), 'owned')
  assert.equal(familyOwnership(['usd', 'usda'], { usd: 'ours', usda: 'none' }), 'mixed')
  assert.equal(familyOwnership(['usd', 'usda'], { usd: 'ours', usda: 'other:Blender.usda' }), 'mixed')
  assert.equal(familyOwnership(['fbx'], { fbx: 'other:Maya.fbx' }), 'other')
  assert.equal(familyOwnership(['usd', 'usda'], { usd: 'none', usda: 'other:X' }), 'other')
  assert.equal(familyOwnership(['obj'], { obj: 'none' }), 'none')
})

test('familyOwnership: a missing state counts as not set, and no extensions is "none"', () => {
  assert.equal(familyOwnership(['obj'], {}), 'none')
  assert.equal(familyOwnership(['usd', 'usda'], { usd: 'ours' }), 'mixed')
  assert.equal(familyOwnership([], { anything: 'ours' }), 'none')
})

test('takesFromAnotherApp only when an extension belongs to another app', () => {
  assert.equal(takesFromAnotherApp(['fbx'], { fbx: 'other:Maya.fbx' }), true)
  assert.equal(takesFromAnotherApp(['usd', 'usda'], { usd: 'ours', usda: 'other:X' }), true)
  assert.equal(takesFromAnotherApp(['usd', 'usda'], { usd: 'ours', usda: 'none' }), false)
  assert.equal(takesFromAnotherApp(['obj'], {}), false)
})

test('pendingAssociations: owned families are never pending, order follows the list', () => {
  const families = [usd, fbx, stl, obj]
  const states = { usd: 'ours', usda: 'none', usdc: 'none', usdz: 'none', fbx: 'other:Maya.fbx', stl: 'ours', obj: 'none' }
  const pending = pendingAssociations(families, states, ['obj', 'stl', 'fbx', 'usd'])
  assert.deepEqual(pending.add, ['usd', 'fbx', 'obj'])
  assert.deepEqual(pending.takeover, ['fbx'])
  assert.deepEqual(pending.reapply, [])
})

test('re-apply owned: only fully owned families, only when asked, alongside any adds', () => {
  const families = [usd, fbx, stl, obj]
  const states = { usd: 'ours', usda: 'none', usdc: 'none', usdz: 'none', fbx: 'other:Maya.fbx', stl: 'ours', obj: 'ours' }
  assert.equal(ownedCount(families, states), 2)
  assert.deepEqual(pendingAssociations(families, states, [], { reapplyOwned: true }), { add: [], takeover: [], reapply: ['stl', 'obj'] })
  assert.deepEqual(pendingAssociations(families, states, ['fbx'], { reapplyOwned: true }), { add: ['fbx'], takeover: ['fbx'], reapply: ['stl', 'obj'] })
  // A partly owned family is not re-applied on its own; ticking it adds the rest.
  assert.deepEqual(pendingAssociations(families, states, ['usd'], { reapplyOwned: false }), { add: ['usd'], takeover: [], reapply: [] })
  assert.equal(ownedCount([fbx], { fbx: 'none' }), 0)
})

test('re-apply owned: the summary and the result say what will happen and what did', () => {
  assert.deepEqual(pendingSummary({ add: [], takeover: [], reapply: ['stl', 'obj'] }), {
    tone: 'neutral',
    text: '2 types to re-apply to this copy.',
    canApply: true,
  })
  assert.deepEqual(pendingSummary({ add: ['fbx'], takeover: ['fbx'], reapply: ['stl'] }), {
    tone: 'warn',
    text: '1 type to add. 1 will be taken from another app. AssetViewer does not remember the previous app. 1 type to re-apply to this copy.',
    canApply: true,
  })
  assert.deepEqual(applyResultSummary(0, 0, 2), { tone: 'ok', text: 'Re-applied 2 types to this copy.' })
  assert.deepEqual(applyResultSummary(1, 0, 2), { tone: 'ok', text: 'Added 1 type and re-applied 2. Windows may ask once per file type.' })
  assert.deepEqual(applyResultSummary(0, 3, 2), { tone: 'error', text: '3 entries failed. Another app or a policy may own them.' })
})

test('pendingAssociations: nothing checked, unknown ids and an all-owned selection give nothing', () => {
  const families = [fbx, stl]
  const states = { fbx: 'none', stl: 'ours' }
  const nothing = { add: [], takeover: [], reapply: [] }
  assert.deepEqual(pendingAssociations(families, states, []), nothing)
  assert.deepEqual(pendingAssociations(families, states, ['nope']), nothing)
  assert.deepEqual(pendingAssociations(families, states, ['stl']), nothing)
})

test('pendingSummary: disabled with nothing to add, plain count, and a takeover warning', () => {
  assert.deepEqual(pendingSummary({ add: [], takeover: [], reapply: [] }), { tone: 'neutral', text: 'Nothing to add.', canApply: false })
  assert.deepEqual(pendingSummary({ add: ['obj'], takeover: [], reapply: [] }), { tone: 'neutral', text: '1 type to add.', canApply: true })
  const warn = pendingSummary({ add: ['obj', 'fbx', 'usd'], takeover: ['fbx', 'usd'], reapply: [] })
  assert.equal(warn.tone, 'warn')
  assert.equal(warn.canApply, true)
  assert.equal(
    warn.text,
    '3 types to add. 2 will be taken from another app. AssetViewer does not remember the previous app.'
  )
})

test('applyResultSummary: ok with the type count, error with the failed entry count', () => {
  assert.deepEqual(applyResultSummary(3, 0), { tone: 'ok', text: 'Added 3 types. Windows may ask once per file type.' })
  assert.deepEqual(applyResultSummary(1, 0), { tone: 'ok', text: 'Added 1 type. Windows may ask once per file type.' })
  assert.deepEqual(applyResultSummary(3, 2), { tone: 'error', text: '2 entries failed. Another app or a policy may own them.' })
  assert.deepEqual(applyResultSummary(3, 1), { tone: 'error', text: '1 entry failed. Another app or a policy may own them.' })
})

test('INSTALLER_PROGID is the name the installer registers (electron-builder.yml)', () => {
  const yml = readFileSync(new URL('../electron-builder.yml', import.meta.url), 'utf8')
  const block = yml.slice(yml.indexOf('fileAssociations:'))
  const name = block.match(/^\s+name:\s*(.+)$/m)
  assert.ok(name, 'fileAssociations name not found')
  assert.equal(name[1].trim(), INSTALLER_PROGID)
})

test('appMode: portable, development and installed copies', () => {
  assert.equal(appMode({ portable: true, platform: 'win32', exePath: 'D:\\tools\\AssetViewer.exe' }), 'Portable')
  assert.equal(appMode({ portable: false, platform: 'win32', exePath: 'D:\\repo\\node_modules\\electron\\dist\\electron.exe' }), 'Development')
  assert.equal(appMode({ portable: false, platform: 'win32', exePath: 'C:\\Users\\me\\AppData\\Local\\Programs\\AssetViewer\\AssetViewer.exe' }), 'Installed')
  assert.equal(appMode({ portable: false, platform: 'darwin', exePath: '/Applications/AssetViewer.app' }), 'macOS')
})

test('normaliseStates: the installer entry is ours in the installed build, "installed" elsewhere', () => {
  const raw = { glb: `other:${INSTALLER_PROGID}`, fbx: 'other:Maya.fbx', obj: 'ours', stl: 'none' }
  assert.deepEqual(normaliseStates(raw, true), { glb: 'ours', fbx: 'other:Maya.fbx', obj: 'ours', stl: 'none' })
  assert.deepEqual(normaliseStates(raw, false), { glb: 'installed', fbx: 'other:Maya.fbx', obj: 'ours', stl: 'none' })
  // A ProgID that merely starts the same is still another app's.
  assert.deepEqual(normaliseStates({ glb: `other:${INSTALLER_PROGID} Pro` }, true), { glb: `other:${INSTALLER_PROGID} Pro` })
})

test('familyOwnership: installer associations seen from another copy', () => {
  const seen = (raw: Record<string, string>) => normaliseStates(raw, false)
  const inst = `other:${INSTALLER_PROGID}`
  assert.equal(familyOwnership(['glb', 'gltf'], seen({ glb: inst, gltf: inst })), 'installed')
  assert.equal(familyOwnership(['glb', 'gltf'], seen({ glb: inst, gltf: 'none' })), 'installed')
  assert.equal(familyOwnership(['glb', 'gltf'], seen({ glb: inst, gltf: 'ours' })), 'mixed')
  assert.equal(familyOwnership(['glb', 'gltf'], seen({ glb: inst, gltf: 'other:Blender.gltf' })), 'other')
  // In the installed build the same entries are simply owned.
  assert.equal(familyOwnership(['glb', 'gltf'], normaliseStates({ glb: inst, gltf: inst }, true)), 'owned')
})

test('pending: taking over the installed copy is an add, not a takeover from another app', () => {
  const inst = `other:${INSTALLER_PROGID}`
  const families = [fbx, stl, obj]
  const states = normaliseStates({ fbx: inst, stl: inst, obj: 'other:Other.obj' }, false)
  const pending = pendingAssociations(families, states, ['fbx', 'stl', 'obj'])
  assert.deepEqual(pending, { add: ['fbx', 'stl', 'obj'], takeover: ['obj'], reapply: [] })
  assert.deepEqual(pendingSummary(pendingAssociations(families, states, ['fbx', 'stl'])), {
    tone: 'neutral',
    text: '2 types to add.',
    canApply: true,
  })
  // In the installed build they are owned, so there is nothing to add.
  const owned = normaliseStates({ fbx: inst, stl: inst, obj: 'none' }, true)
  assert.deepEqual(pendingAssociations(families, owned, ['fbx', 'stl']), { add: [], takeover: [], reapply: [] })
})

test('groupFamilies: the real families group by the registry, in the app order, losing none', () => {
  const groups = groupFamilies(FILE_FAMILIES, (ext) => descriptorFor(ext)?.category)
  assert.deepEqual(
    groups.map((g) => [g.label, g.families.map((f) => f.id)]),
    [
      ['Mesh', ['obj', 'stl', 'ply', '3mf', '3ds', 'dxf', 'vtk', 'amf', 'off']],
      ['Scene', ['glb', 'fbx', 'usd', 'dae', 'vrml']],
      ['CAD', ['3dm', 'step', 'iges', 'ifc']],
      ['Point cloud', ['las']],
      ['Splat', ['splat']],
    ]
  )
  assert.equal(groups.reduce((n, g) => n + g.families.length, 0), FILE_FAMILIES.length)
})

test('groupFamilies: an unknown or missing category lands in Other', () => {
  const families = [
    { id: 'a', label: 'A', extensions: ['aaa'] },
    { id: 'b', label: 'B', extensions: [] },
    { id: 'c', label: 'C', extensions: ['ccc'] },
  ]
  const groups = groupFamilies(families, (ext) => (ext === 'ccc' ? 'mesh' : ext === 'aaa' ? 'hologram' : undefined))
  assert.deepEqual(
    groups.map((g) => [g.label, g.families.map((f) => f.id)]),
    [['Mesh', ['c']], ['Other', ['a', 'b']]]
  )
})
