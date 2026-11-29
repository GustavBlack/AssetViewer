// Generates test-assets/fixtures/uv-orientation-cube.glb — a cube whose
// texture is vertically ASYMMETRIC (the existing 8x8 checkerboard cannot
// reveal a flip), for validating the EXP-1 UV/texture orientation contract:
//   * the embedded PNG is written unflipped, image-data row 0 = displayed top
//   * row 0-7 / col 0-7 carry a unique magenta mark (the "top" tell)
//   * glTF UVs are top-origin (flipY=false in three after GLTFLoader)
// Exported vt/st must therefore be v' = 1 - v; QAX-1 samples the magenta
// corner through Blender/Maya to prove orientation end-to-end.
import { writeFileSync, mkdirSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

function crc32(buf) {
  let c, table = []
  for (let n = 0; n < 256; n++) {
    c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c
  }
  let crc = 0xffffffff
  for (const b of buf) crc = table[(crc ^ b) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}

// 64x64 RGB: magenta tell at top-left, green top-right, blue bottom-left,
// yellow bottom-right, mid-gray elsewhere. Vertically mirrored output would
// put magenta at the bottom.
const W = 64, H = 64
function makeAsymmetricPng() {
  const raw = Buffer.alloc(H * (1 + W * 3))
  const px = (x, y, r, g, b) => {
    const o = y * (1 + W * 3) + 1 + x * 3
    raw[o] = r; raw[o + 1] = g; raw[o + 2] = b
  }
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 3)] = 0 // filter: none
    for (let x = 0; x < W; x++) {
      if (x < 8 && y < 8) px(x, y, 255, 0, 255)
      else if (x >= 32 && y < 32) px(x, y, 0, 200, 0)
      else if (x < 32 && y >= 32) px(x, y, 0, 0, 200)
      else if (x >= 32 && y >= 32) px(x, y, 255, 255, 0)
      else px(x, y, 128, 128, 128)
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4)
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

// ---- cube geometry (24 verts, per-face normals + UVs) — same layout as gen_textured_glb.mjs ----
const positions = [
  1,-1,-1, 1,1,-1, 1,1,1, 1,-1,1,        // +X
  -1,-1,1, -1,1,1, -1,1,-1, -1,-1,-1,    // -X
  -1,1,1, 1,1,1, 1,1,-1, -1,1,-1,        // +Y
  -1,-1,-1, 1,-1,-1, 1,-1,1, -1,-1,1,    // -Y
  -1,-1,1, 1,-1,1, 1,1,1, -1,1,1,        // +Z
  1,-1,-1, -1,-1,-1, -1,1,-1, 1,1,-1,    // -Z
]
const faceNormals = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]
const normals = []
for (const f of faceNormals) for (let i = 0; i < 4; i++) normals.push(...f)
const uvs = []
for (let f = 0; f < 6; f++) uvs.push(0,0, 1,0, 1,1, 0,1)
const indices = []
for (let f = 0; f < 6; f++) { const b = f * 4; indices.push(b, b + 1, b + 2, b, b + 2, b + 3) }

const posBuf = Buffer.from(new Float32Array(positions).buffer)
const normBuf = Buffer.from(new Float32Array(normals).buffer)
const uvBuf = Buffer.from(new Float32Array(uvs).buffer)
const idxBuf = Buffer.from(new Uint16Array(indices).buffer)
const align4 = (n) => Math.ceil(n / 4) * 4

let offset = 0
const viewPos = { buffer: 0, byteOffset: offset, byteLength: posBuf.length }; offset = align4(offset + posBuf.length)
const viewNorm = { buffer: 0, byteOffset: offset, byteLength: normBuf.length }; offset = align4(offset + normBuf.length)
const viewUv = { buffer: 0, byteOffset: offset, byteLength: uvBuf.length }; offset = align4(offset + uvBuf.length)
const viewIdx = { buffer: 0, byteOffset: offset, byteLength: idxBuf.length }; offset = align4(offset + idxBuf.length)

const png = makeAsymmetricPng()
const pngView = { buffer: 0, byteOffset: offset, byteLength: png.length }
offset = align4(offset + png.length)

const json = {
  asset: { version: '2.0', generator: 'AssetViewer-uv-orientation-fixture' },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [{ mesh: 0, name: 'UVProbe' }],
  meshes: [{
    primitives: [{
      attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 },
      indices: 3,
      material: 0,
    }],
  }],
  materials: [{
    name: 'Orientation',
    pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 1 },
    doubleSided: false,
  }],
  textures: [{ source: 0 }],
  images: [{ bufferView: 4, mimeType: 'image/png', name: 'uv-orientation' }],
  accessors: [
    { bufferView: 0, componentType: 5126, count: 24, type: 'VEC3', min: [-1, -1, -1], max: [1, 1, 1] },
    { bufferView: 1, componentType: 5126, count: 24, type: 'VEC3' },
    { bufferView: 2, componentType: 5126, count: 24, type: 'VEC2' },
    { bufferView: 3, componentType: 5123, count: 36, type: 'SCALAR' },
  ],
  bufferViews: [viewPos, viewNorm, viewUv, viewIdx, pngView],
  buffers: [{ byteLength: offset }],
}

let jsonStr = JSON.stringify(json)
while (jsonStr.length % 4 !== 0) jsonStr += ' '
const jsonBuf = Buffer.from(jsonStr, 'utf8')
const bin = Buffer.concat([posBuf, Buffer.alloc(align4(posBuf.length) - posBuf.length),
  normBuf, Buffer.alloc(align4(normBuf.length) - normBuf.length),
  uvBuf, Buffer.alloc(align4(uvBuf.length) - uvBuf.length),
  idxBuf, Buffer.alloc(align4(idxBuf.length) - idxBuf.length),
  png, Buffer.alloc(align4(png.length) - png.length)])

const header = Buffer.alloc(12)
header.writeUInt32LE(0x46546c67, 0)
header.writeUInt32LE(2, 4)
header.writeUInt32LE(12 + 8 + jsonBuf.length + 8 + bin.length, 8)
const jsonChunk = Buffer.alloc(8)
jsonChunk.writeUInt32LE(jsonBuf.length, 0)
jsonChunk.writeUInt32LE(0x4e4f534a, 4)
const binChunk = Buffer.alloc(8)
binChunk.writeUInt32LE(bin.length, 0)
binChunk.writeUInt32LE(0x004e4942, 4)

mkdirSync('test-assets/fixtures', { recursive: true })
writeFileSync('test-assets/fixtures/uv-orientation-cube.glb', Buffer.concat([header, jsonChunk, jsonBuf, binChunk, bin]))
console.log('wrote uv-orientation-cube.glb', (12 + 8 + jsonBuf.length + 8 + bin.length), 'bytes; png', png.length, 'bytes')
