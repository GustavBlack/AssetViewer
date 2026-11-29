// SPDX-License-Identifier: MIT
//
// TOKENS section: the deduplicated token table, stored as one NUL-separated
// blob compressed with TfFastCompression.
//
//   u64 token count
//   u64 uncompressed blob size
//   u64 compressed size
//   compressed bytes
//
// OpenUSD seeds every crate with the ";-)" sentinel at index 0 (see
// crateFile.cpp `_AddToken(TfToken(";-)"))`) and the empty token right after,
// so both are pre-seeded here and never counted as author payload.

import { ByteWriter } from './byteio.js'
import { tfCompress } from './lz4.js'

const TOKEN_SENTINEL = ';-)'
const EMPTY_TOKEN = ''

const textEncoder = new TextEncoder()

/** Deduplicating token table; indices are positions in the emitted table. */
export class TokenTable {
  private readonly tokens: string[] = [TOKEN_SENTINEL, EMPTY_TOKEN]
  private readonly indices = new Map<string, number>([
    [TOKEN_SENTINEL, 0],
    [EMPTY_TOKEN, 1],
  ])

  /** Index of `token`, adding it to the table if it is new. */
  add(token: string): number {
    const existing = this.indices.get(token)
    if (existing !== undefined) return existing
    const index = this.tokens.length
    this.tokens.push(token)
    this.indices.set(token, index)
    return index
  }

  /** Index of the empty token, which is the element token of the root path. */
  get emptyIndex(): number {
    return 1
  }

  get list(): readonly string[] {
    return this.tokens
  }

  /** Serializes the TOKENS section for the current table. */
  serialize(): Uint8Array {
    const blob = new ByteWriter(64)
    for (const token of this.tokens) {
      blob.bytes(textEncoder.encode(token))
      blob.u8(0)
    }
    const uncompressed = blob.toUint8Array()
    const compressed = tfCompress(uncompressed)

    const writer = new ByteWriter(24 + compressed.length)
    writer.u64(this.tokens.length)
    writer.u64(uncompressed.length)
    writer.u64(compressed.length)
    writer.bytes(compressed)
    return writer.toUint8Array()
  }
}
