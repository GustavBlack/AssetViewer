// Regenerates test-assets/meshopt-cube.glb — a cube GLB compressed with
// EXT_meshopt_compression (positions + indices). Seed fixture for the M7
// corpus and packaged-EXE verification (M6). Same construction as
// tests/meshopt.test.ts (round-trip proven in Node).
import { writeFileSync, mkdirSync } from 'node:fs'
import { MeshoptEncoder } from 'meshoptimizer'

const positions = [
  1,-1,-1, 1,1,-1, 1,1,1, 1,-1,1,
  -1,-1,1, -1,1,1, -1,1,-1, -1,-1,-1,
  -1,1,1, 1,1,1, 1,1,-1, -1,1,-1,
  -1,-1,-1, 1,-1,-1, 1,-1,1, -1,-1,1,
  -1,-1,1, 1,-1,1, 1,1,1, -1,1,1,
  1,-1,-1, -1,-1,-1, -1,1,-1, 1,1,-1,
]
const indices = []
for (let f = 0; f < 6; f++) { const b = f * 4; indices.push(b, b + 1, b + 2, b, b + 2, b + 3) }

await MeshoptEncoder.ready

const posData = new Float32Array(positions)
const idxData = new Uint16Array(indices)
const encPos = MeshoptEncoder.encodeGltfBuffer(posData, 24, 12, 'ATTRIBUTES')
const encIdx = MeshoptEncoder.encodeGltfBuffer(idxData, 36, 2, 'TRIANGLES')

const json = {
  asset: { version: '2.0', generator: 'AssetViewer-meshopt-fixture' },
  extensionsUsed: ['EXT_meshopt_compression'],
  extensionsRequired: ['EXT_meshopt_compression'],
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [{ mesh: 0, name: 'Cube' }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
  materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.373, 0.627, 0.576, 1.0] } }],
  accessors: [
    { bufferView: 0, componentType: 5126, count: 24, type: 'VEC3', min: [-1, -1, -1], max: [1, 1, 1] },
    { bufferView: 1, componentType: 5123, count: 36, type: 'SCALAR' },
  ],
  bufferViews: [
    { extensions: { EXT_meshopt_compression: { buffer: 0, byteOffset: 0, byteLength: encPos.length, byteStride: 12, count: 24, mode: 'ATTRIBUTES' } } },
    { extensions: { EXT_meshopt_compression: { buffer: 0, byteOffset: encPos.length, byteLength: encIdx.length, byteStride: 2, count: 36, mode: 'TRIANGLES' } } },
  ],
  buffers: [{ byteLength: encPos.length + encIdx.length }],
}

let jsonStr = JSON.stringify(json)
while (jsonStr.length % 4 !== 0) jsonStr += ' '
const jsonBuf = Buffer.from(jsonStr, 'utf8')
const bin = Buffer.concat([Buffer.from(encPos), Buffer.from(encIdx)])

const header = Buffer.alloc(12)
header.writeUInt32LE(0x46546C67, 0)
header.writeUInt32LE(2, 4)
header.writeUInt32LE(12 + 8 + jsonBuf.length + 8 + bin.length, 8)
const jsonChunk = Buffer.alloc(8)
jsonChunk.writeUInt32LE(jsonBuf.length, 0)
jsonChunk.writeUInt32LE(0x4E4F534A, 4)
const binChunk = Buffer.alloc(8)
binChunk.writeUInt32LE(bin.length, 0)
binChunk.writeUInt32LE(0x004E4942, 4)

mkdirSync('test-assets', { recursive: true })
writeFileSync('test-assets/meshopt-cube.glb', Buffer.concat([header, jsonChunk, jsonBuf, binChunk, bin]))
console.log('wrote test-assets/meshopt-cube.glb', (12 + 8 + jsonBuf.length + 8 + bin.length), 'bytes')
