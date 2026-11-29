// SPDX-License-Identifier: MIT
//
// STRINGS section: the SdfStringIndex table — a u64 count followed by one
// u32 token index per string. String-valued fields index this table rather
// than the token table directly. OpenUSD writes the section even for an empty
// table (the count word alone), which is what we do too.

import { ByteWriter } from './byteio.js'

/** Serializes the STRINGS section for `tokenIndices` (one entry per string). */
export function serializeStrings(tokenIndices: readonly number[]): Uint8Array {
  const writer = new ByteWriter(8 + tokenIndices.length * 4)
  writer.u64(tokenIndices.length)
  for (const tokenIndex of tokenIndices) writer.u32(tokenIndex)
  return writer.toUint8Array()
}

/**
 * Deduplicating string table: a string value is stored as an index into this
 * table, whose entries are token indices (verified against a crate OpenUSD
 * wrote — `uniform string inputs:varname` inlines the string index).
 */
export class StringTable {
  private readonly entries: number[] = []
  private readonly indices = new Map<string, number>()

  /** Index of `token` in the string table, appending `tokenIndex` if new. */
  add(token: string, tokenIndex: number): number {
    const existing = this.indices.get(token)
    if (existing !== undefined) return existing
    const index = this.entries.length
    this.entries.push(tokenIndex)
    this.indices.set(token, index)
    return index
  }

  /** Token indices of every distinct string, in first-use order. */
  get list(): readonly number[] {
    return this.entries
  }
}
