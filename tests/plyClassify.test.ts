import { test } from 'node:test'
import assert from 'node:assert'
import { classifyPly } from '../src/renderer/viewer/loaders/plyClassify'

function buf(header: string): ArrayBuffer {
  return new TextEncoder().encode(header).buffer
}

const MESH_HEADER = `ply
format ascii 1.0
element vertex 8
property float x
property float y
property float z
element face 6
property list uchar int vertex_indices
end_header
`

const POINTS_HEADER = `ply
format ascii 1.0
element vertex 1024
property float x
property float y
property float z
property uchar red
property uchar green
property uchar blue
end_header
`

const POINTS_FACE_ZERO = `ply
format binary_little_endian 1.0
element vertex 1024
property float x
property float y
property float z
element face 0
property list uchar int vertex_indices
end_header
`

const SPLAT_HEADER = `ply
format binary_little_endian 1.0
element vertex 120000
property float x
property float y
property float z
property float f_dc_0
property float f_dc_1
property float f_dc_2
property float opacity
property float scale_0
property float scale_1
property float scale_2
property float rot_0
property float rot_1
property float rot_2
property float rot_3
end_header
`

test('mesh PLY (vertices + faces) classifies as mesh', () => {
  assert.equal(classifyPly(buf(MESH_HEADER)), 'mesh')
})

test('vertex-only PLY classifies as point-cloud', () => {
  assert.equal(classifyPly(buf(POINTS_HEADER)), 'point-cloud')
})

test('PLY with explicit zero faces classifies as point-cloud', () => {
  assert.equal(classifyPly(buf(POINTS_FACE_ZERO)), 'point-cloud')
})

test('Gaussian-splat PLY classifies as splat', () => {
  assert.equal(classifyPly(buf(SPLAT_HEADER)), 'splat')
})

test('splat detection wins even if faces are present', () => {
  const mixed = `${SPLAT_HEADER.split('end_header')[0]}element face 6
property list uchar int vertex_indices
end_header
`
  assert.equal(classifyPly(buf(mixed)), 'splat')
})

test('binary PLY (ASCII header + binary payload) still classifies', () => {
  const headerBytes = new TextEncoder().encode(MESH_HEADER)
  const junk = new Uint8Array(64).fill(0xab)
  const combined = new Uint8Array(headerBytes.length + junk.length)
  combined.set(headerBytes, 0)
  combined.set(junk, headerBytes.length)
  assert.equal(classifyPly(combined.buffer), 'mesh')
})

test('non-PLY data classifies as unknown', () => {
  assert.equal(classifyPly(buf('GIF89a this is definitely not ply data')), 'unknown')
})

test('empty buffer classifies as unknown', () => {
  assert.equal(classifyPly(new ArrayBuffer(0)), 'unknown')
})

test('random binary without PLY magic classifies as unknown', () => {
  const junk = new Uint8Array(128)
  for (let i = 0; i < junk.length; i++) junk[i] = (i * 7) % 256
  assert.equal(classifyPly(junk.buffer), 'unknown')
})

test('case-insensitive splat property detection', () => {
  const upper = SPLAT_HEADER.replace('scale_0', 'SCALE_0').replace('rot_0', 'ROT_0').replace('f_dc_0', 'F_DC_0')
  assert.equal(classifyPly(buf(upper)), 'splat')
})

test('splat requires a distinctive gaussian property (opacity alone is not enough)', () => {
  const opacityOnly = POINTS_HEADER.replace('property uchar red', 'property float opacity')
  assert.equal(classifyPly(buf(opacityOnly)), 'point-cloud')
})
