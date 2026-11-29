// SPDX-License-Identifier: MIT
//
// LZ4 block encoding in the framing OpenUSD's TfFastCompression uses:
// a leading chunk-count byte (0 = one LZ4 block for the whole payload)
// followed by the raw LZ4 block.
//
// We emit literal-only LZ4 blocks. That is a valid, maximally simple encoding:
// every byte of the input becomes one literal run, and the final sequence has
// no match, which LZ4's decoder accepts as end-of-stream. It costs bytes but
// needs no match finder and no compressor.

/** Emits `input` as a single literal-only LZ4 block (no chunk framing). */
export function lz4CompressLiterals(input: Uint8Array): Uint8Array {
  const length = input.length
  if (length === 0) return new Uint8Array(0)

  // Literal length >= 15 is encoded as 15 plus a chain of 255s and a final
  // remainder byte; shorter runs live directly in the token's high nibble.
  const extensionBytes = length >= 15 ? Math.floor((length - 15) / 255) + 1 : 0
  const out = new Uint8Array(1 + extensionBytes + length)
  let cursor = 0

  out[cursor++] = length >= 15 ? 0xf0 : (length << 4)
  if (length >= 15) {
    let remaining = length - 15
    while (remaining >= 255) {
      out[cursor++] = 255
      remaining -= 255
    }
    out[cursor++] = remaining
  }

  out.set(input, cursor)
  return out
}

/** TfFastCompression framing for inputs that fit in a single chunk. */
export function tfCompress(input: Uint8Array): Uint8Array {
  const block = lz4CompressLiterals(input)
  const out = new Uint8Array(block.length + 1)
  out[0] = 0 // zero chunk count => one LZ4 block covers the whole payload
  out.set(block, 1)
  return out
}
