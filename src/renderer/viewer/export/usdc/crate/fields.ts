// SPDX-License-Identifier: MIT
//
// FIELDS section: the deduplicated (token, value) pairs every spec's field set
// points into.
//
//   u64 field count
//   u64 compressed size, then LZ4-compressed integer-coded token indices
//   u64 compressed size, then LZ4-compressed 8-byte-a-field value reps
//
// A ValueRep is a u64: the top byte is the value's TypeEnum, bit 62 marks an
// inlined value (the payload *is* the data), bit 63 marks an array-of-array
// value, and the low 48 bits carry either the inlined data or the absolute
// file offset of the value.

import { ByteWriter } from './byteio.js'
import { writeCompressedInts } from './intcodec.js'
import { tfCompress } from './lz4.js'
import { StringTable } from './strings.js'
import type { TokenTable } from './tokens.js'

/** TypeEnum values from crateDataTypes.h that a layer can author. */
export const FieldType = {
  Bool: 1,
  Int: 3,
  Float: 8,
  Double: 9,
  String: 10,
  Token: 11,
  AssetPath: 12,
  Matrix4d: 15,
  Vec2f: 20,
  Vec3f: 24,
  TokenListOp: 32,
  PathListOp: 34,
  PathVector: 40,
  TokenVector: 41,
  Specifier: 42,
  Variability: 44,
  StringVector: 50,
} as const

const ARRAY_BIT = 1n << 63n
const INLINED_BIT = 1n << 62n
const EMPTY = new Uint8Array(0)

/** `variability` field values (SdfVariability). */
export const Variability = { Varying: 0, Uniform: 1 } as const

/** SdfSpecifierDef — the `specifier` field of a `def` spec. */
export const SPECIFIER_DEF = 0

/** The `def Xform` marker the scene tree hangs off. */
export const XFORM_TYPE_NAME = 'Xform'

/**
 * A field value in the form the layer author thinks in. Array-valued kinds
 * (intArray / floatArray / vec2fArray / vec3fArray) carry the ValueRep array
 * bit; the container kinds (tokenVector / pathListOp / tokenListOp) do not —
 * verified against a crate OpenUSD itself wrote (its `primChildren` is a
 * TokenVector "scalar", while `default` of type `point3f[]` is a Vec3f ARRAY).
 */
export type FieldValue =
  | { readonly kind: 'inlined'; readonly type: number; readonly value: number }
  | { readonly kind: 'token'; readonly token: string }
  /** An Sdf `string` value (stored as an index into the STRINGS table). */
  | { readonly kind: 'string'; readonly value: string }
  | { readonly kind: 'double'; readonly value: number }
  | { readonly kind: 'float'; readonly value: number }
  | { readonly kind: 'assetPath'; readonly path: string }
  | { readonly kind: 'tokenVector'; readonly tokens: readonly string[] }
  | { readonly kind: 'matrix4d'; readonly values: readonly number[] }
  /** One `float3`/`color3f`/`normal3f` scalar (3 raw float32). */
  | { readonly kind: 'vec3f'; readonly values: readonly number[] }
  | { readonly kind: 'intArray'; readonly values: readonly number[] }
  | { readonly kind: 'floatArray'; readonly values: readonly number[] }
  /** Flat (u, v) pairs; the crate count is the number of v2 values. */
  | { readonly kind: 'vec2fArray'; readonly values: readonly number[] }
  /** Flat (x, y, z) triples; the crate count is the number of v3 values. */
  | { readonly kind: 'vec3fArray'; readonly values: readonly number[] }
  /** Path indices into the layer's path table (`targetPaths`, `connectionPaths`). */
  | { readonly kind: 'pathListOp'; readonly paths: readonly string[] }
  /** `apiSchemas`: token indices, prepended-list form. */
  | { readonly kind: 'tokenListOp'; readonly tokens: readonly string[] }

export interface CrateField {
  readonly name: string
  readonly value: FieldValue
}

/** Where a planned field's payload lives. */
export type PayloadMode = 'inlined' | 'fileOffset' | 'zero'

export interface PlannedField {
  readonly tokenIndex: number
  readonly type: number
  readonly mode: PayloadMode
  /** Inlined data for `inlined`; unused otherwise. */
  readonly payload: number
  /** Value bytes to place in the file for `fileOffset`; empty otherwise. */
  readonly bytes: Uint8Array
  /** Sets the ValueRep array bit (array-valued `default` fields). */
  readonly array: boolean
}

/**
 * Resolves an SdfPath to its index in the layer's path table. Path list-ops
 * (`targetPaths`, `connectionPaths`) store those indices rather than the paths,
 * so the caller must supply the table the layer was built with.
 */
export type PathIndexLookup = (path: string) => number

/** Everything `planFields` needs beyond the token table itself. */
export interface PlanContext {
  /** String values are indices into this table (the STRINGS section). */
  readonly strings: StringTable
  /** Required as soon as a field is a path list-op. */
  readonly pathIndex?: PathIndexLookup
}

/** SdfListOp flags (AOUSD crate spec 16.3.10.25, verified against OpenUSD output). */
const LIST_OP_EXPLICIT = 0x01
const LIST_OP_HAS_EXPLICIT_ITEMS = 0x02
const LIST_OP_HAS_PREPENDED = 0x20

export interface ResolvedField {
  readonly tokenIndex: number
  readonly rep: bigint
}

/** Resolves a value's type, payload mode and file bytes against the token table. */
function planValue(
  value: FieldValue,
  tokens: TokenTable,
  context: PlanContext,
): Omit<PlannedField, 'tokenIndex'> {
  switch (value.kind) {
    case 'inlined':
      return { type: value.type, mode: 'inlined', payload: value.value, bytes: EMPTY, array: false }
    case 'token':
      return {
        type: FieldType.Token,
        mode: 'inlined',
        payload: tokens.add(value.token),
        bytes: EMPTY,
        array: false,
      }
    case 'string':
      // A string value inlines its index into the STRINGS table, which in turn
      // holds token indices (verified against a crate OpenUSD wrote for
      // `uniform string inputs:varname`).
      return {
        type: FieldType.String,
        mode: 'inlined',
        payload: context.strings.add(value.value, tokens.add(value.value)),
        bytes: EMPTY,
        array: false,
      }
    case 'assetPath':
      // Asset paths are stored as an inlined token index (verified against a
      // crate OpenUSD wrote: `inputs:file` = AssetPath scalar INLINED).
      return {
        type: FieldType.AssetPath,
        mode: 'inlined',
        payload: tokens.add(value.path),
        bytes: EMPTY,
        array: false,
      }
    case 'float': {
      // A `float` value inlines its 32-bit payload (the whole value fits).
      const bits = new Uint8Array(4)
      new DataView(bits.buffer).setFloat32(0, value.value, true)
      return {
        type: FieldType.Float,
        mode: 'inlined',
        payload: new DataView(bits.buffer).getUint32(0, true),
        bytes: EMPTY,
        array: false,
      }
    }
    case 'double': {
      const bytes = new Uint8Array(8)
      new DataView(bytes.buffer).setFloat64(0, value.value, true)
      return { type: FieldType.Double, mode: 'fileOffset', payload: 0, bytes, array: false }
    }
    case 'tokenVector': {
      if (value.tokens.length === 0) {
        // Empty vectors are stored as rep payload 0, which readers treat as the
        // empty-array sentinel.
        return { type: FieldType.TokenVector, mode: 'zero', payload: 0, bytes: EMPTY, array: false }
      }
      const vector = new ByteWriter(8 + value.tokens.length * 4)
      vector.u64(value.tokens.length)
      for (const token of value.tokens) vector.u32(tokens.add(token))
      return {
        type: FieldType.TokenVector,
        mode: 'fileOffset',
        payload: 0,
        bytes: vector.toUint8Array(),
        array: false,
      }
    }
    case 'tokenListOp': {
      // `prepend apiSchemas = [...]`: flags bit 5 (HasPrependedItems), then the
      // u64 count and the token indices — the exact bytes OpenUSD writes.
      const list = new ByteWriter(13 + value.tokens.length * 4)
      list.u8(LIST_OP_HAS_PREPENDED)
      list.u64(value.tokens.length)
      for (const token of value.tokens) list.u32(tokens.add(token))
      return {
        type: FieldType.TokenListOp,
        mode: 'fileOffset',
        payload: 0,
        bytes: list.toUint8Array(),
        array: false,
      }
    }
    case 'pathListOp': {
      // `rel material:binding = </target>` / attribute connections: flags bit 0
      // (make explicit) + bit 1 (has explicit items). Verified byte-for-byte
      // against OpenUSD's own output (13 bytes for a one-target list op).
      if (context.pathIndex === undefined) {
        throw new Error('USDC crate: a path list-op needs a path index lookup')
      }
      const list = new ByteWriter(13 + value.paths.length * 4)
      list.u8(LIST_OP_EXPLICIT | LIST_OP_HAS_EXPLICIT_ITEMS)
      list.u64(value.paths.length)
      for (const path of value.paths) list.u32(context.pathIndex(path))
      return {
        type: FieldType.PathListOp,
        mode: 'fileOffset',
        payload: 0,
        bytes: list.toUint8Array(),
        array: false,
      }
    }
    case 'matrix4d': {
      if (value.values.length !== 16) {
        throw new Error(`USDC crate: matrix4d needs 16 values, got ${value.values.length}`)
      }
      const bytes = new Uint8Array(16 * 8)
      const view = new DataView(bytes.buffer)
      for (let i = 0; i < 16; i++) view.setFloat64(i * 8, value.values[i], true)
      return { type: FieldType.Matrix4d, mode: 'fileOffset', payload: 0, bytes, array: false }
    }
    case 'vec3f': {
      if (value.values.length !== 3) {
        throw new Error(`USDC crate: vec3f needs 3 values, got ${value.values.length}`)
      }
      const bytes = new Uint8Array(12)
      const view = new DataView(bytes.buffer)
      for (let i = 0; i < 3; i++) view.setFloat32(i * 4, value.values[i], true)
      return { type: FieldType.Vec3f, mode: 'fileOffset', payload: 0, bytes, array: false }
    }
    case 'intArray':
      return planArray(FieldType.Int, value.values, 1, (view, index, item, base) =>
        view.setInt32(base + index * 4, item, true),
      )
    case 'floatArray':
      return planArray(FieldType.Float, value.values, 1, (view, index, item, base) =>
        view.setFloat32(base + index * 4, item, true),
      )
    case 'vec2fArray':
      return planArray(FieldType.Vec2f, value.values, 2, (view, index, item, base) =>
        view.setFloat32(base + index * 4, item, true),
      )
    case 'vec3fArray':
      return planArray(FieldType.Vec3f, value.values, 3, (view, index, item, base) =>
        view.setFloat32(base + index * 4, item, true),
      )
  }
}

/** Packs one flat numeric array as `u64 count` + raw items (uncompressed). */
function planArray(
  type: number,
  values: readonly number[],
  components: number,
  write: (view: DataView, index: number, item: number, base: number) => void,
): Omit<PlannedField, 'tokenIndex'> {
  if (values.length % components !== 0) {
    throw new Error(`USDC crate: array of ${values.length} values is not a multiple of ${components}`)
  }
  const count = values.length / components
  if (count === 0) {
    // Empty array: rep payload 0 with the array bit is the empty sentinel.
    return { type, mode: 'zero', payload: 0, bytes: EMPTY, array: true }
  }
  const bytes = new Uint8Array(8 + values.length * 4)
  const view = new DataView(bytes.buffer)
  // The array payload is a u64 element count followed by the raw items
  // (verified against OpenUSD's own output: `extent` starts with 02 00 …).
  view.setBigUint64(0, BigInt(count), true)
  for (let i = 0; i < values.length; i++) write(view, i, values[i], 8)
  return { type, mode: 'fileOffset', payload: 0, bytes, array: true }
}

/** Plans every field: token/string indices are assigned here, offsets later. */
export function planFields(
  fields: readonly CrateField[],
  tokens: TokenTable,
  context: PlanContext = { strings: new StringTable() },
): PlannedField[] {
  return fields.map((field) => ({
    tokenIndex: tokens.add(field.name),
    ...planValue(field.value, tokens, context),
  }))
}

/** Builds a field's ValueRep given the file offset of its value bytes. */
export function fieldRep(field: PlannedField, offset: number): bigint {
  const payload = field.mode === 'inlined' ? field.payload : field.mode === 'fileOffset' ? offset : 0
  const flags = (field.mode === 'inlined' ? INLINED_BIT : 0n) | (field.array ? ARRAY_BIT : 0n)
  return flags | (BigInt(field.type) << 48n) | BigInt(payload)
}

/** Serializes the FIELDS section from resolved (token index, rep) pairs. */
export function serializeFields(fields: readonly ResolvedField[]): Uint8Array {
  const raw = new Uint8Array(fields.length * 8)
  const rawView = new DataView(raw.buffer)
  for (let i = 0; i < fields.length; i++) rawView.setBigUint64(i * 8, fields[i].rep, true)

  const compressedReps = tfCompress(raw)
  const writer = new ByteWriter(32 + compressedReps.length + fields.length * 4)
  writer.u64(fields.length)
  writeCompressedInts(
    writer,
    fields.map((field) => field.tokenIndex),
  )
  writer.u64(compressedReps.length)
  writer.bytes(compressedReps)
  return writer.toUint8Array()
}
