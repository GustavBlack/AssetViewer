// SPDX-License-Identifier: MIT
//
// SPECS section: three parallel integer-coded arrays describing every spec.
//
//   u64 spec count
//   u64 compressed size, then LZ4-compressed integer-coded path indices
//   u64 compressed size, then LZ4-compressed integer-coded field-set indices
//   u64 compressed size, then LZ4-compressed integer-coded spec types

import { ByteWriter } from './byteio.js'
import { writeCompressedInts } from './intcodec.js'

/** SdfSpecType values a crate stores. */
export const SpecType = { Attribute: 1, Prim: 6, PseudoRoot: 7, Relationship: 8 } as const

export interface CrateSpec {
  readonly pathIndex: number
  readonly fieldSetIndex: number
  readonly specType: number
}

/** Serializes the SPECS section from the layer's spec triples. */
export function serializeSpecs(specs: readonly CrateSpec[]): Uint8Array {
  const writer = new ByteWriter(32 + specs.length * 12)
  writer.u64(specs.length)
  writeCompressedInts(
    writer,
    specs.map((spec) => spec.pathIndex),
  )
  writeCompressedInts(
    writer,
    specs.map((spec) => spec.fieldSetIndex),
  )
  writeCompressedInts(
    writer,
    specs.map((spec) => spec.specType),
  )
  return writer.toUint8Array()
}
