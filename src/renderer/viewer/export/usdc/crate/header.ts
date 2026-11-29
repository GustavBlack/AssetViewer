// SPDX-License-Identifier: MIT
//
// Crate bootstrap and table of contents. Layout (all little-endian):
//
//   bootstrap (88 bytes)
//     0..7    "PXR-USDC"
//     8..15   version: major, minor, patch, then 5 unused bytes
//     16..23  i64 offset of the TOC
//     24..87  i64 reserved[8], zero
//
//   TOC
//     u64 section count
//     per section: 16-byte zero-padded name, i64 start, i64 size

import { ByteWriter } from './byteio.js'

export const CRATE_MAGIC = 'PXR-USDC'

/** The bootstrap struct is a fixed 88 bytes; sections and value data follow it. */
export const BOOTSTRAP_SIZE = 88

export const SECTION_NAME_LENGTH = 16

/** Section names and the order OpenUSD's own writer emits them in. */
export const CRATE_SECTIONS = ['TOKENS', 'STRINGS', 'FIELDS', 'FIELDSETS', 'PATHS', 'SPECS'] as const

export type CrateSectionName = (typeof CRATE_SECTIONS)[number]

/** Crate version we author. OpenUSD reads 0.4.0 upward; 0.7.0 gives u64 array sizes. */
export const CRATE_VERSION = { major: 0, minor: 7, patch: 0 } as const

export interface CrateSection {
  readonly name: string
  readonly start: number
  readonly size: number
}

/** The 88-byte file header, with `tocOffset` pointing at the table of contents. */
export function serializeBootstrap(tocOffset: number): Uint8Array {
  const writer = new ByteWriter(BOOTSTRAP_SIZE)
  for (const char of CRATE_MAGIC) writer.u8(char.charCodeAt(0))
  writer.u8(CRATE_VERSION.major)
  writer.u8(CRATE_VERSION.minor)
  writer.u8(CRATE_VERSION.patch)
  writer.fill(5, 0)
  writer.u64(tocOffset)
  writer.fill(64, 0) // reserved[8]
  return writer.toUint8Array()
}

/** u64 count followed by one fixed-size record per section. */
export function serializeToc(sections: readonly CrateSection[]): Uint8Array {
  const writer = new ByteWriter(8 + sections.length * 32)
  writer.u64(sections.length)
  for (const section of sections) {
    const name = new Uint8Array(SECTION_NAME_LENGTH)
    for (let i = 0; i < section.name.length && i < SECTION_NAME_LENGTH; i++) {
      name[i] = section.name.charCodeAt(i)
    }
    writer.bytes(name)
    writer.u64(section.start)
    writer.u64(section.size)
  }
  return writer.toUint8Array()
}
