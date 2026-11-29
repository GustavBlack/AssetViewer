// Test-only binary FBX reader — parses a binary FBX 7.x buffer into a plain
// node tree so tests can assert on writer output (FBX-1 golden checks, FBX-2/3
// graph assertions). NOT part of the shipped addon: it lives in tests/helpers
// and mirrors the record layout documented in
// src/renderer/viewer/export/fbx/container.ts.
//
// A returned node is:
//   { name, properties, children, singleProperty? }
// where `properties` holds decoded values (bool/number/string/Uint8Array) and
// array properties decode to plain arrays. `singleProperty` mirrors the
// FBXLoader flag (exactly one property that spans the whole property list).

import { unzlibSync } from 'three/addons/libs/fflate.module.js'

export interface FbxNode {
  name: string
  properties: unknown[]
  children: FbxNode[]
  singleProperty?: boolean
}

export interface ParsedFbx {
  version: number
  topLevel: FbxNode[]
  footer: {
    fileId: Uint8Array
    pad: number
    version: number
    magic: Uint8Array
  }
}

const HEADER_BYTES = 27 // 20 magic + 2 sentinel + 4 version + 1 nul
const ARRAY_ITEM_SIZE: Record<string, number> = { f: 4, d: 8, l: 8, i: 4, b: 1 }

export function parseBinaryFbx(buffer: ArrayBuffer): ParsedFbx {
  const view = new DataView(buffer)
  const bytes = new Uint8Array(buffer)

  const magic = 'Kaydara FBX Binary  \0'
  for (let i = 0; i < magic.length; i++) {
    if (bytes[i] !== magic.charCodeAt(i)) {
      throw new Error('not a binary FBX file (bad magic)')
    }
  }
  if (bytes[21] !== 0x1a || bytes[22] !== 0x00) {
    throw new Error('not a binary FBX file (bad sentinel)')
  }
  const version = view.getUint32(23, true)

  let offset = HEADER_BYTES
  const topLevel: FbxNode[] = []
  while (true) {
    const rec = readNode(view, bytes, offset, version)
    if (rec === null) {
      offset += 13 // null record terminator
      break
    }
    topLevel.push(rec.node)
    offset = rec.end
  }

  // Footer: 16-byte ID, then 4 fixed zeros + align pad so the version u32
  // lands on a 16-byte-aligned file offset, then version, 120 zeros, magic.
  // The zero count varies with content length, so locate the version by the
  // alignment rule (as FBXLoader's endOfContent does implicitly), not by
  // counting zeros — the fixed zeros and pad are indistinguishable.
  const footerStart = offset
  const fileId = bytes.slice(footerStart, footerStart + 16)
  let versionOffset = footerStart + 16 + 4
  while (versionOffset % 16 !== 0) versionOffset++
  const footerVersion = view.getUint32(versionOffset, true)
  const magicStart = versionOffset + 4 + 120
  const footerMagic = bytes.slice(magicStart, magicStart + 16)
  const pad = versionOffset - (footerStart + 16 + 4)

  return {
    version,
    topLevel,
    footer: { fileId, pad, version: footerVersion, magic: footerMagic },
  }
}

/** Read one node record; returns null for the 13-byte null record. */
function readNode(
  view: DataView,
  bytes: Uint8Array,
  offset: number,
  version: number,
): { node: FbxNode; end: number } | null {
  const is64 = version >= 7500
  const wordSize = is64 ? 8 : 4
  const endOffset = is64 ? view.getBigUint64(offset, true) : BigInt(view.getUint32(offset, true))
  if (endOffset === 0n) return null
  const end = Number(endOffset)
  const numProperties = is64
    ? Number(view.getBigUint64(offset + wordSize, true))
    : view.getUint32(offset + wordSize, true)
  const nameLen = bytes[offset + wordSize * 3]
  const name = new TextDecoder().decode(bytes.subarray(offset + wordSize * 3 + 1, offset + wordSize * 3 + 1 + nameLen))

  let pos = offset + wordSize * 3 + 1 + nameLen
  const properties: unknown[] = []
  for (let i = 0; i < numProperties; i++) {
    const [value, next] = readProperty(view, bytes, pos)
    properties.push(value)
    pos = next
  }
  const propsEnd = pos
  const singleProperty = numProperties === 1 && propsEnd === end

  const children: FbxNode[] = []
  while (pos < end) {
    const rec = readNode(view, bytes, pos, version)
    if (rec === null) {
      pos += 13
      break
    }
    children.push(rec.node)
    pos = rec.end
  }

  return { node: { name, properties, children, singleProperty }, end }
}

function readProperty(view: DataView, bytes: Uint8Array, pos: number): [unknown, number] {
  const type = String.fromCharCode(bytes[pos])
  let p = pos + 1
  switch (type) {
    case 'C':
      return [bytes[p] !== 0, p + 1]
    case 'I':
      return [view.getInt32(p, true), p + 4]
    case 'D':
      return [view.getFloat64(p, true), p + 8]
    case 'L':
      return [Number(view.getBigInt64(p, true)), p + 8]
    case 'S':
    case 'R': {
      const length = view.getUint32(p, true)
      p += 4
      const raw = bytes.slice(p, p + length)
      const value = type === 'S' ? new TextDecoder().decode(raw) : raw
      return [value, p + length]
    }
    case 'f':
    case 'd':
    case 'l':
    case 'i':
    case 'b': {
      const arrayLength = view.getUint32(p, true)
      const encoding = view.getUint32(p + 4, true)
      const compressedLength = view.getUint32(p + 8, true)
      p += 12
      const payload = bytes.slice(p, p + compressedLength)
      const raw = encoding === 0 ? payload : unzlibSync(payload)
      const values = decodeRawArray(raw, type, arrayLength)
      return [values, p + compressedLength]
    }
    default:
      throw new Error(`unknown property type '${type}' at offset ${pos}`)
  }
}

function decodeRawArray(payload: Uint8Array, type: string, length: number): unknown[] {
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength)
  const size = ARRAY_ITEM_SIZE[type]!
  const out: unknown[] = new Array(length)
  for (let i = 0; i < length; i++) {
    const at = i * size
    if (type === 'f') out[i] = view.getFloat32(at, true)
    else if (type === 'd') out[i] = view.getFloat64(at, true)
    else if (type === 'l') out[i] = Number(view.getBigInt64(at, true))
    else if (type === 'i') out[i] = view.getInt32(at, true)
    else out[i] = payload[at] !== 0
  }
  return out
}
