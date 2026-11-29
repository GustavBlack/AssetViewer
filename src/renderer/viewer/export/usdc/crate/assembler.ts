// SPDX-License-Identifier: MIT
//
// Crate assembly: lays out one file from the layer's structural content.
//
//   bootstrap (88 bytes)
//   out-of-line values (each aligned to 8 bytes, referenced by absolute offset)
//   TOKENS, STRINGS, FIELDS, FIELDSETS, PATHS, SPECS sections
//   table of contents
//
// Value offsets are absolute file offsets, so they are resolved before any
// section bytes are produced; the bootstrap's TOC offset is patched in last.

import { ByteWriter } from './byteio.js'
import {
  BOOTSTRAP_SIZE,
  CRATE_SECTIONS,
  serializeBootstrap,
  serializeToc,
  type CrateSection,
  type CrateSectionName,
} from './header.js'
import {
  fieldRep,
  planFields,
  serializeFields,
  type CrateField,
  type ResolvedField,
} from './fields.js'
import { serializeFieldSets } from './fieldsets.js'
import { serializePaths, type CratePath } from './paths.js'
import { serializeSpecs, type CrateSpec } from './specs.js'
import { serializeStrings, StringTable } from './strings.js'
import { TokenTable } from './tokens.js'

export interface CrateContents {
  readonly fields: readonly CrateField[]
  /** Flat field-index runs, one per spec, terminated by -1. */
  readonly fieldSets: readonly number[]
  readonly paths: readonly CratePath[]
  /** Total number of paths in the table (including any not encoded here). */
  readonly pathTableSize: number
  readonly specs: readonly CrateSpec[]
}

/** Builds a complete crate file from structural content. */
export function assembleCrate(contents: CrateContents): ArrayBuffer {
  const tokens = new TokenTable()
  // Path list-ops store path table indices, so the lookup is built before any
  // field is planned.
  const indexByPath = new Map(contents.paths.map((entry) => [entry.path, entry.index]))
  const strings = new StringTable()
  const planned = planFields(contents.fields, tokens, {
    strings,
    pathIndex: (path) => {
      const index = indexByPath.get(path)
      if (index === undefined) {
        throw new Error(`USDC crate: path '${path}' is not in the layer's path table`)
      }
      return index
    },
  })

  // Values are resolved before the token table is serialized, because their
  // token indices (and the path element tokens below) extend it.
  const paths = serializePaths(contents.pathTableSize, contents.paths, tokens)
  const resolved: ResolvedField[] = []
  const writer = new ByteWriter(1024)
  writer.fill(BOOTSTRAP_SIZE, 0) // bootstrap placeholder, patched at the end

  for (const field of planned) {
    const offset = field.mode === 'fileOffset' ? writer.align(8) : 0
    if (field.mode === 'fileOffset') writer.bytes(field.bytes)
    resolved.push({ tokenIndex: field.tokenIndex, rep: fieldRep(field, offset) })
  }

  const sectionBytes: Record<CrateSectionName, Uint8Array> = {
    TOKENS: tokens.serialize(),
    STRINGS: serializeStrings(strings.list),
    FIELDS: serializeFields(resolved),
    FIELDSETS: serializeFieldSets(contents.fieldSets),
    PATHS: paths,
    SPECS: serializeSpecs(contents.specs),
  }

  const sections: CrateSection[] = []
  for (const name of CRATE_SECTIONS) {
    const bytes = sectionBytes[name]
    sections.push({ name, start: writer.length, size: bytes.length })
    writer.bytes(bytes)
  }

  const tocOffset = writer.length
  writer.bytes(serializeToc(sections))

  const file = writer.toUint8Array()
  file.set(serializeBootstrap(tocOffset), 0)
  return file.buffer
}
