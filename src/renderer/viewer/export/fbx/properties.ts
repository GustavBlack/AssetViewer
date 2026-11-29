// SPDX-License-Identifier: MIT
//
// Typed property writers for binary FBX 7.4 (7400) records — see
// plannedUpdates/0.4.0/plan.md (FBX-1). Implemented from the public binary
// format description and byte-verified against the repo's DCC-written
// RotationTest.fbx fixture; no code from GPL sources.
//
// Scalar layout: 1 typecode byte + little-endian value.
//   C bool · I i32 · D f64 · L i64 · S string · R binary
// Array layout: f/d/l/i/b typecode + ArrayLength u32 + Encoding u32
//   (0 raw, 1 zlib) + CompressedLength u32 + payload. The zlib payload is an
//   RFC 1950 stream (fflate.zlibSync) — what FBXLoader decodes with
//   unzlibSync; deflateSync emits raw DEFLATE and would be rejected.

import { zlibSync } from 'three/addons/libs/fflate.module.js'

export type FbxProp =
  | { kind: 'bool'; value: boolean }
  | { kind: 'i32'; value: number }
  | { kind: 'f64'; value: number }
  | { kind: 'i64'; value: number }
  | { kind: 'string'; value: string }
  | { kind: 'binary'; value: Uint8Array }
  | { kind: 'f32Array'; value: Float32Array }
  | { kind: 'f64Array'; value: Float64Array }
  | { kind: 'i64Array'; value: BigInt64Array }
  | { kind: 'i32Array'; value: Int32Array }
  | { kind: 'boolArray'; value: Uint8Array }

export const bool = (value: boolean): FbxProp => ({ kind: 'bool', value })
export const i32 = (value: number): FbxProp => ({ kind: 'i32', value })
export const f64 = (value: number): FbxProp => ({ kind: 'f64', value })
export const i64 = (value: number): FbxProp => ({ kind: 'i64', value })
export const str = (value: string): FbxProp => ({ kind: 'string', value })
export const blob = (value: Uint8Array): FbxProp => ({ kind: 'binary', value })
export const f32Array = (value: Float32Array): FbxProp => ({ kind: 'f32Array', value })
export const f64Array = (value: Float64Array): FbxProp => ({ kind: 'f64Array', value })
export const i64Array = (value: BigInt64Array): FbxProp => ({ kind: 'i64Array', value })
export const i32Array = (value: Int32Array): FbxProp => ({ kind: 'i32Array', value })
export const boolArray = (value: Uint8Array): FbxProp => ({ kind: 'boolArray', value })

const TYPE_CODES: Record<FbxProp['kind'], string> = {
  bool: 'C',
  i32: 'I',
  f64: 'D',
  i64: 'L',
  string: 'S',
  binary: 'R',
  f32Array: 'f',
  f64Array: 'd',
  i64Array: 'l',
  i32Array: 'i',
  boolArray: 'b',
}

const ARRAY_ITEM_SIZE: Record<'f32Array' | 'f64Array' | 'i64Array' | 'i32Array' | 'boolArray', number> = {
  f32Array: 4,
  f64Array: 8,
  i64Array: 8,
  i32Array: 4,
  boolArray: 1,
}

const encoder = new TextEncoder()

export function propertySize(prop: FbxProp): number {
  switch (prop.kind) {
    case 'bool': return 2
    case 'i32': return 5
    case 'f64': return 9
    case 'i64': return 9
    case 'string': return 5 + encoder.encode(prop.value).length
    case 'binary': return 5 + prop.value.length
    default: return 13 + encodedArrayPayload(prop).length
  }
}

/** Serializes one property: typecode byte + little-endian payload. */
export function writeProperty(prop: FbxProp): Uint8Array {
  const typeCode = TYPE_CODES[prop.kind]
  switch (prop.kind) {
    case 'bool': {
      const out = new Uint8Array(2)
      out[0] = typeCode.charCodeAt(0)
      out[1] = prop.value ? 1 : 0
      return out
    }
    case 'i32':
    case 'f64':
    case 'i64': {
      const out = new Uint8Array(prop.kind === 'i32' ? 5 : 9)
      out[0] = typeCode.charCodeAt(0)
      const view = new DataView(out.buffer)
      if (prop.kind === 'i32') view.setInt32(1, prop.value, true)
      else if (prop.kind === 'f64') view.setFloat64(1, prop.value, true)
      else view.setBigInt64(1, BigInt(prop.value), true)
      return out
    }
    case 'string':
    case 'binary': {
      const payload = prop.kind === 'string' ? encoder.encode(prop.value) : prop.value
      const out = new Uint8Array(5 + payload.length)
      out[0] = typeCode.charCodeAt(0)
      new DataView(out.buffer).setUint32(1, payload.length, true)
      out.set(payload, 5)
      return out
    }
    default: {
      const payload = encodedArrayPayload(prop)
      const out = new Uint8Array(13 + payload.length)
      out[0] = typeCode.charCodeAt(0)
      const view = new DataView(out.buffer)
      view.setUint32(1, prop.value.length, true) // ArrayLength (items)
      // Encoding: raw (0) in FBX-1; zlib is added once round-trip is green.
      view.setUint32(5, 0, true)
      view.setUint32(9, payload.length, true) // CompressedLength
      out.set(payload, 13)
      return out
    }
  }
}

/**
 * Array payload bytes in item order. Raw (uncompressed) in FBX-1; callers
 * enable zlib per-array via writeProperty once the raw round-trip is green.
 */
function encodedArrayPayload(prop: Extract<FbxProp, { kind: 'f32Array' | 'f64Array' | 'i64Array' | 'i32Array' | 'boolArray' }>): Uint8Array {
  switch (prop.kind) {
    case 'boolArray': return prop.value.slice()
    default: {
      const out = new Uint8Array(prop.value.length * ARRAY_ITEM_SIZE[prop.kind])
      const view = new DataView(out.buffer)
      for (let i = 0; i < prop.value.length; i++) {
        const at = i * ARRAY_ITEM_SIZE[prop.kind]
        switch (prop.kind) {
          case 'f32Array': view.setFloat32(at, prop.value[i]!, true); break
          case 'f64Array': view.setFloat64(at, prop.value[i]!, true); break
          case 'i64Array': view.setBigInt64(at, prop.value[i]!, true); break
          case 'i32Array': view.setInt32(at, prop.value[i]!, true); break
        }
      }
      return out
    }
  }
}

/** zlib (RFC 1950) payload for an array property — enabled after FBX-1 gate. */
export function zlibArrayPayload(prop: Extract<FbxProp, { kind: 'f32Array' | 'f64Array' | 'i64Array' | 'i32Array' | 'boolArray' }>): Uint8Array {
  return zlibSync(encodedArrayPayload(prop))
}
