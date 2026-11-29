import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  FORMATS,
  supportedExtensions,
  descriptorFor,
  gate,
} from '../src/renderer/app/formats/formatRegistry'

test('every extension is unique across the registry', () => {
  const all = FORMATS.flatMap((f) => f.extensions)
  const dupes = all.filter((e, i) => all.indexOf(e) !== i)
  assert.deepEqual(dupes, [], `duplicate extensions: ${dupes.join(', ')}`)
})

test('every category maps to a real AssetKind', () => {
  // AssetKind = 'mesh' | 'scene' | 'cad' | 'point-cloud' | 'gaussian-splat'
  const valid: Record<string, string> = {
    mesh: 'mesh',
    scene: 'scene',
    cad: 'cad',
    'point-cloud': 'point-cloud',
    splat: 'gaussian-splat',
  }
  for (const f of FORMATS) {
    assert.ok(valid[f.category], `${f.id} has invalid category ${f.category}`)
  }
})

test('supportedExtensions includes all 13 formats from 0.2.0', () => {
  const legacy = ['glb', 'gltf', 'fbx', 'obj', 'usd', 'usda', 'usdc', 'usdz', 'stl', 'ply', '3mf', 'dae', '3ds']
  const exts = supportedExtensions()
  for (const e of legacy) assert.ok(exts.includes(e), `missing legacy extension: ${e}`)
})

test('supportedExtensions includes the 0.3.0 formats', () => {
  const exts = supportedExtensions()
  for (const e of ['splat', 'las', 'laz', '3dm', 'step', 'stp', 'iges', 'igs', 'ifc', 'dxf', 'wrl', 'vrml', 'vtk', 'amf', 'off']) {
    assert.ok(exts.includes(e), `missing 0.3.0 extension: ${e}`)
  }
})

test('descriptorFor resolves case-insensitively', () => {
  assert.equal(descriptorFor('GLB')?.id, 'gltf')
  assert.equal(descriptorFor('splat')?.id, 'splat')
  assert.equal(descriptorFor('STP')?.id, 'step')
  assert.equal(descriptorFor('nope'), undefined)
})

test('gate passes a valid GLB', () => {
  const glb = new Uint8Array(64)
  const magic = 'glTF'
  for (let i = 0; i < magic.length; i++) glb[i] = magic.charCodeAt(i)
  const result = gate('glb', glb.length, glb)
  assert.equal(result.ok, true)
  if (result.ok) assert.equal(result.descriptor.id, 'gltf')
})

test('gate blocks unknown extensions as unsupported-format', () => {
  const result = gate('xyz', 10, new Uint8Array(10))
  assert.equal(result.ok, false)
  if (!result.ok) assert.equal(result.code, 'unsupported-format')
})

test('gate blocks content mismatches as sniff-mismatch', () => {
  const result = gate('glb', 64, new TextEncoder().encode('<html>hi</html>'))
  assert.equal(result.ok, false)
  if (!result.ok) assert.equal(result.code, 'sniff-mismatch')
})

test('gate blocks oversize files as too-large', () => {
  const glb = new Uint8Array(64)
  const magic = 'glTF'
  for (let i = 0; i < magic.length; i++) glb[i] = magic.charCodeAt(i)
  const result = gate('glb', 2 * 1024 * 1024 * 1024, glb)
  assert.equal(result.ok, false)
  if (!result.ok) {
    assert.equal(result.code, 'too-large')
    assert.equal(result.tier, 'block')
  }
})

test('gate blocks header-declared point overruns (LAS)', () => {
  const result = gate('las', 100, new TextEncoder().encode('LASF\x00\x00'), { headerPoints: 99_000_000 })
  assert.equal(result.ok, false)
  if (!result.ok) assert.equal(result.code, 'too-many-points')
})
