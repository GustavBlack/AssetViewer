// SPDX-License-Identifier: MIT
//
// Sdf_IntegerCompression (the integer coder USDC uses for TOKENS indices,
// FIELDS/FIELDSETS/SPECS/PATHS arrays) reads as:
//
//   i32 commonValue
//   2-bit-per-integer codes, packed 4 per byte, ceil(numInts * 2 / 8) bytes
//   variable-width operands for the codes that need them
//
// Each 2-bit code says how the *delta* from the previous value is stored:
// 0 = commonValue, 1 = i8, 2 = i16, 3 = i32. The decoder accumulates deltas.
//
// We always emit code 3 (a full i32 delta) with commonValue 0, which is a
// valid encoding for any input and keeps the encoder trivial; the buffer is
// exactly the size the decoder expects for `numInts` values. The decoder's
// accumulator is 32-bit, so consecutive deltas must fit in an int32 — always
// true for the crate's own arrays (token, field, field-set, path and spec
// indices, plus the small jump codes).

import { ByteWriter } from './byteio.js'
import { tfCompress } from './lz4.js'

/** Size of the uncompressed encoded buffer for `numInts` 32-bit integers. */
export function encodedIntBufferSize(numInts: number): number {
  return numInts * 4 + ((numInts * 2 + 7) >> 3) + 4
}

/** Encodes integers into the uncompressed Sdf_IntegerCompression layout. */
export function encodeInts(values: readonly number[]): Uint8Array {
  const numInts = values.length
  const numCodeBytes = (numInts * 2 + 7) >> 3
  const out = new Uint8Array(encodedIntBufferSize(numInts))
  const view = new DataView(out.buffer)

  view.setInt32(0, 0, true) // commonValue = 0: every delta is explicit
  out.fill(0xff, 4, 4 + numCodeBytes) // every 2-bit code = 3 (i32 delta)

  let previous = 0
  for (let i = 0; i < numInts; i++) {
    const value = Math.trunc(values[i])
    view.setInt32(4 + numCodeBytes + i * 4, (value - previous) | 0, true)
    previous = value
  }
  return out
}

/** LZ4-compresses the integer encoding: the bytes stored after the size prefix. */
export function compressInts(values: readonly number[]): Uint8Array {
  return tfCompress(encodeInts(values))
}

/**
 * Writes an integer-coded array the way every integer-coded section stores it:
 * a u64 compressed size followed by the LZ4-compressed encoded buffer.
 */
export function writeCompressedInts(writer: ByteWriter, values: readonly number[]): void {
  const compressed = compressInts(values)
  writer.u64(compressed.length)
  writer.bytes(compressed)
}
