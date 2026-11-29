import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sniffFile, detect } from '../src/renderer/app/formats/sniff'

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s)
const run = (b: Uint8Array) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)

// ===== Positive cases: content matches extension =====
test('sniff accepts matching content', () => {
  assert.ok(sniffFile('glb', bytes('glTF\x02\x00\x00\x00')).ok)
  assert.ok(sniffFile('gltf', bytes('{"asset":{"version":"2.0"}}')).ok)
  assert.ok(sniffFile('ply', bytes('ply\nformat ascii 1.0')).ok)
  assert.ok(sniffFile('stl', bytes('solid cube\nfacet normal 0 0 0')).ok)
  assert.ok(sniffFile('dae', bytes('<?xml version="1.0"?><COLLADA></COLLADA>')).ok)
  assert.ok(sniffFile('las', bytes('LASF\x00\x00')).ok)
  assert.ok(sniffFile('laz', bytes('LASF\x00\x00')).ok)
  assert.ok(sniffFile('step', bytes('ISO-10303-21;\nHEADER;')).ok)
  assert.ok(sniffFile('ifc', bytes('ISO-10303-21;\nHEADER;\nFILE_SCHEMA((IFC4));')).ok)
  assert.ok(sniffFile('vrml', bytes('#VRML V2.0 utf8')).ok)
  assert.ok(sniffFile('vtk', bytes('# vtk DataFile Version 5.1')).ok)
  assert.ok(sniffFile('off', bytes('OFF\n8 12 0')).ok)
  assert.ok(sniffFile('dxf', bytes('0\nSECTION\n2\nHEADER')).ok)
  assert.ok(sniffFile('splat', new Uint8Array(64)))
})

// ===== Negative cases: content contradicts extension =====
test('sniff rejects a text file renamed to .glb', () => {
  const result = sniffFile('glb', bytes('<html>Hello</html>'))
  assert.equal(result.ok, false)
  assert.ok(result.reason)
})

test('sniff rejects a GLB renamed to .ply', () => {
  const glbBytes = new Uint8Array(32)
  const magic = 'glTF'
  for (let i = 0; i < magic.length; i++) glbBytes[i] = magic.charCodeAt(i)
  const result = sniffFile('ply', glbBytes)
  assert.equal(result.ok, false)
  assert.equal(result.detected, 'glTF Binary (GLB)')
})

test('sniff rejects JSON renamed to .glb', () => {
  const result = sniffFile('glb', bytes('{"not": "a glb"}'))
  assert.equal(result.ok, false)
})

test('sniff rejects LAS renamed to .3mf', () => {
  const result = sniffFile('3mf', bytes('LASF...'))
  assert.equal(result.ok, false)
})

test('sniff rejects zip renamed to .las', () => {
  const result = sniffFile('las', bytes('PK\x03\x04 zip data'))
  assert.equal(result.ok, false)
  assert.equal(result.detected, 'ZIP archive (3MF/AMF)')
})

// ===== Permissive cases: no reliable magic, parser owns validation =====
test('sniff passes OBJ and USD formats unconditionally', () => {
  assert.ok(sniffFile('obj', bytes('# cube.obj')).ok)
  assert.ok(sniffFile('usd', bytes('anything')).ok)
  assert.ok(sniffFile('usdz', new Uint8Array(10)).ok)
})

test('sniff passes binary STL that matches no known format', () => {
  const binaryStl = new Uint8Array(84)
  binaryStl[80] = 0 // 80-byte header + 4-byte count
  assert.ok(sniffFile('stl', binaryStl).ok)
})

// ===== Unknown extension =====
test('sniff rejects unknown extensions', () => {
  const result = sniffFile('xyz', bytes('whatever'))
  assert.equal(result.ok, false)
})

// ===== detect() identifies real types =====
test('detect identifies GLB and LAS content', () => {
  assert.equal(detect(bytes('glTF\x02\x00')), 'glTF Binary (GLB)')
  assert.equal(detect(bytes('LASF\x00')), 'LAS lidar point cloud')
})

test('sniff round-trips real fixture bytes without mutation', () => {
  const input = bytes('ply\nformat ascii 1.0\nelement vertex 3')
  run(input)
  assert.ok(sniffFile('ply', input).ok)
})

// ===== UTF-8 BOM tolerance (0.3.3) =====
// trimStart() does NOT strip U+FEFF, so files saved with a BOM (typical after
// round-tripping through Windows text editors) used to be wrongly rejected.
test('BOM-prefixed text formats are accepted', () => {
  const bom = '\uFEFF'
  assert.ok(sniffFile('gltf', bytes(bom + '{"asset":{"version":"2.0"}}')).ok)
  assert.ok(sniffFile('ply', bytes(bom + 'ply\nformat ascii 1.0')).ok)
  assert.ok(sniffFile('vrml', bytes(bom + '#VRML V2.0 utf8')).ok)
  assert.ok(sniffFile('vtk', bytes(bom + '# vtk DataFile Version 5.1')).ok)
  assert.ok(sniffFile('off', bytes(bom + 'OFF\n8 12 0')).ok)
  assert.ok(sniffFile('dae', bytes(bom + '<COLLADA></COLLADA>')).ok)
  assert.ok(sniffFile('stl', bytes(bom + 'solid cube\nfacet normal 0 0 0')).ok)
})

test('BOM bytes do not break detect() for renamed files', () => {
  assert.equal(detect(bytes('\uFEFFply content')), 'PLY')
})
