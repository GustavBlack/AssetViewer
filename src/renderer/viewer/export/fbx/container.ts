// SPDX-License-Identifier: MIT
//
// Binary FBX 7.4 (7400) container writer — node records, null-record
// termination, footer. See plannedUpdates/0.4.0/plan.md (FBX-1). Implemented
// from the public binary format description; the footer constants and the
// top-level skeleton order are data read from the repo's DCC-written
// RotationTest.fbx fixture. No code from GPL sources.
//
// 32-bit node record (version 7400):
//   EndOffset u32 · NumProperties u32 · PropertyListLen u32 · NameLen u8 ·
//   name bytes · property bytes · [nested records] ·
//   containers end with a 13-byte null record (three zeroed u32s)

import {
  blob,
  bool,
  f32Array,
  f64,
  f64Array,
  i32,
  i32Array,
  i64,
  i64Array,
  boolArray,
  propertySize,
  str,
  writeProperty,
  type FbxProp,
} from './properties.js'

export interface FbxNodeValue {
  name: string
  properties: FbxProp[]
  children: FbxNodeValue[]
}

export function node(name: string, properties: FbxProp[] = [], children: FbxNodeValue[] = []): FbxNodeValue {
  return { name, properties, children }
}

const HEADER_SIZE = 27
const NULL_RECORD_SIZE = 13
// Footer after the terminating null record of the node list:
//   16-byte ID · 4 fixed zeros · align pad so the version u32 lands on a
//   16-byte-aligned file offset · version u32 · 120 zeros · 16-byte magic.
const FOOTER_FIXED = 16 + 4 + 4 + 120 + 16
// Constants read from test-assets/fixtures/RotationTest.fbx (19228 bytes,
// DCC-written 7400): the loader only checks footer *length*, so the gate
// cannot catch a wrong ID/magic — the golden test asserts them byte-for-byte.
//
// This footer id is part of the fixed file stamp: the FBX SDK validates it
// together with the header `FileId` node and the `CreationTime` string, so all
// three must be written as one consistent triple (see sceneSerializer.ts
// `FBX_FILE_ID` for the measured SDK behaviour and the evidence).
export const FBX_FOOT_ID = Uint8Array.from([0xfa, 0xbc, 0xab, 0x09, 0xd0, 0xc8, 0xd4, 0x66, 0xb1, 0x76, 0xfb, 0x83, 0x1c, 0xf7, 0x26, 0x7e])
const FOOTER_MAGIC = Uint8Array.from(
  'f85a8c6adef5d97eece90ce3758f290b'.match(/../g)!.map((h) => parseInt(h, 16)),
)

const encoder = new TextEncoder()

/** Serializes the header + node list + footer into one ArrayBuffer. */
export function buildBinaryFbx(topLevel: FbxNodeValue[], version = 7400): ArrayBuffer {
  // Pass 1: total size so the whole file is written into one buffer with
  // exact EndOffsets (no reallocation, no stitching).
  const nodesSize = topLevel.reduce((sum, n) => sum + recordSize(n), 0) + NULL_RECORD_SIZE
  const contentEnd = HEADER_SIZE + nodesSize
  const versionOffset = align16(contentEnd + 16 + 4)
  const total = versionOffset + 4 + 120 + 16

  const out = new Uint8Array(total)
  const magic = 'Kaydara FBX Binary  \0'
  for (let i = 0; i < magic.length; i++) out[i] = magic.charCodeAt(i)
  out[21] = 0x1a
  out[22] = 0x00
  new DataView(out.buffer).setUint32(23, version, true)

  let offset = HEADER_SIZE
  for (const n of topLevel) offset = writeRecord(out, offset, n, version)
  writeNullRecord(out, offset)
  offset += NULL_RECORD_SIZE

  // Footer
  out.set(FBX_FOOT_ID, offset)
  let cursor = offset + 16
  cursor += 4 // fixed zeros included in the fresh buffer
  while (cursor % 16 !== 0) cursor++
  new DataView(out.buffer).setUint32(versionOffset, version, true)
  out.set(FOOTER_MAGIC, versionOffset + 4 + 120)

  return out.buffer
}

function recordSize(n: FbxNodeValue): number {
  const nameLen = 1 + encoder.encode(n.name).length
  const propsLen = n.properties.reduce((sum, p) => sum + propertySize(p), 0)
  const childrenLen = n.children.length > 0
    ? n.children.reduce((sum, c) => sum + recordSize(c), 0) + NULL_RECORD_SIZE
    : 0
  return 13 + nameLen - 1 + propsLen + childrenLen
}

function writeRecord(out: Uint8Array, offset: number, n: FbxNodeValue, version: number): number {
  const view = new DataView(out.buffer)
  const nameBytes = encoder.encode(n.name)
  const recordStart = offset
  let pos = recordStart + 13 + nameBytes.length

  for (const p of n.properties) {
    const bytes = writeProperty(p)
    out.set(bytes, pos)
    pos += bytes.length
  }
  const propsEnd = pos

  for (const child of n.children) {
    pos = writeRecord(out, pos, child, version)
  }
  if (n.children.length > 0) {
    writeNullRecord(out, pos)
    pos += NULL_RECORD_SIZE
  }

  const end = pos
  // 32-bit records at 7400; EndOffset, NumProperties, PropertyListLen
  view.setUint32(recordStart, end, true)
  view.setUint32(recordStart + 4, n.properties.length, true)
  view.setUint32(recordStart + 8, propsEnd - (recordStart + 13 + nameBytes.length), true)
  out[recordStart + 12] = nameBytes.length
  out.set(nameBytes, recordStart + 13)
  return end
}

function writeNullRecord(out: Uint8Array, offset: number): void {
  // three u32 zeros; the reader treats EndOffset === 0 as the list terminator
  new DataView(out.buffer).setUint32(offset, 0, true)
  new DataView(out.buffer).setUint32(offset + 4, 0, true)
  new DataView(out.buffer).setUint32(offset + 8, 0, true)
}

function align16(value: number): number {
  return value % 16 === 0 ? value : value + (16 - (value % 16))
}

// Re-exports keep sibling modules (FBXExporter.ts in FBX-2/3) on one import.
export {
  blob,
  bool,
  f32Array,
  f64,
  f64Array,
  i32,
  i32Array,
  i64,
  i64Array,
  boolArray,
  str,
}
export type { FbxProp }
