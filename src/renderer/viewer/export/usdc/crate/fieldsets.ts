// SPDX-License-Identifier: MIT
//
// FIELDSETS section: one flat integer array holding every spec's run of field
// indices, each run terminated by a default-constructed FieldIndex
// (0xFFFFFFFF). Specs point at the start of their run.
//
//   u64 value count
//   u64 compressed size, then LZ4-compressed integer-coded values

import { ByteWriter } from './byteio.js'
import { writeCompressedInts } from './intcodec.js'

/** The terminator OpenUSD's writer appends to each field-set run. */
export const FIELD_SET_TERMINATOR = -1

/** Serializes a flat field-set array (field indices, `-1` between runs). */
export function serializeFieldSets(values: readonly number[]): Uint8Array {
  const writer = new ByteWriter(16 + values.length * 4)
  writer.u64(values.length)
  writeCompressedInts(writer, values)
  return writer.toUint8Array()
}

/**
 * Flattens per-spec field index runs into the array the section stores, and
 * returns each spec's starting index.
 */
export function buildFieldSets(runs: readonly (readonly number[])[]): {
  values: number[]
  starts: number[]
} {
  const values: number[] = []
  const starts: number[] = []
  for (const run of runs) {
    starts.push(values.length)
    values.push(...run, FIELD_SET_TERMINATOR)
  }
  return { values, starts }
}
