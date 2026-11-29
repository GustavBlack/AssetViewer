// SPDX-License-Identifier: MIT
//
// PATHS section: the path table plus a compressed description of the path tree.
//
//   u64 path table size
//   u64 encoded path count (paths are stored in SdfPath order, empty paths dropped)
//   u64 compressed size, then LZ4-compressed integer-coded path indices
//   u64 compressed size, then LZ4-compressed integer-coded element token indices
//   u64 compressed size, then LZ4-compressed integer-coded jump codes
//
// Element token indices are negated for prim-property paths. The jump code says
// how to walk the tree: 0 = the next entry is this entry's sibling, -1 = only a
// child follows, -2 = leaf, > 0 = both child and sibling, where the value is the
// offset from this entry to the sibling's entry.
//
// The tree walk below is a direct port of OpenUSD's
// `_BuildCompressedPathDataRecursive`, so the produced encoding is exactly what
// its reader (and the vendored `USDCParser`) expects.

import { ByteWriter } from './byteio.js'
import { writeCompressedInts } from './intcodec.js'
import type { TokenTable } from './tokens.js'

/** A path table entry: its index in the table and its absolute path. */
export interface CratePath {
  readonly index: number
  readonly path: string
}

export interface EncodedPathData {
  readonly pathIndices: number[]
  readonly elementTokenIndices: number[]
  readonly jumps: number[]
}

function splitElements(primPath: string): string[] {
  return primPath.split('/').filter((element) => element.length > 0)
}

function primPartOf(path: string): string[] {
  if (path === '/') return []
  const lastDot = path.lastIndexOf('.')
  const lastSlash = path.lastIndexOf('/')
  return splitElements(lastDot > lastSlash ? path.slice(0, lastDot) : path)
}

function propertyOf(path: string): string {
  if (path === '/') return ''
  const lastDot = path.lastIndexOf('.')
  return lastDot > path.lastIndexOf('/') ? path.slice(lastDot + 1) : ''
}

/** SdfPath's ordering: prim part element-wise, then properties after the prim itself. */
function comparePaths(a: string, b: string): number {
  const aPrim = primPartOf(a)
  const bPrim = primPartOf(b)
  const shared = Math.min(aPrim.length, bPrim.length)
  for (let i = 0; i < shared; i++) {
    if (aPrim[i] !== bPrim[i]) return aPrim[i] < bPrim[i] ? -1 : 1
  }
  if (aPrim.length !== bPrim.length) return aPrim.length < bPrim.length ? -1 : 1

  const aProp = propertyOf(a)
  const bProp = propertyOf(b)
  if (aProp === bProp) return 0
  if (aProp.length === 0) return -1
  if (bProp.length === 0) return 1
  return aProp < bProp ? -1 : 1
}

function hasPathPrefix(path: string, prefix: string): boolean {
  if (prefix === '/') return true
  return path === prefix || path.startsWith(prefix + '/') || path.startsWith(prefix + '.')
}

function parentPathOf(path: string): string {
  if (path === '/') return '/'
  const lastDot = path.lastIndexOf('.')
  const lastSlash = path.lastIndexOf('/')
  if (lastDot > lastSlash) return path.slice(0, lastDot) || '/'
  const parent = path.slice(0, lastSlash)
  return parent === '' ? '/' : parent
}

function elementOf(path: string): string {
  if (path === '/') return ''
  const lastDot = path.lastIndexOf('.')
  const cut = lastDot > path.lastIndexOf('/') ? lastDot + 1 : path.lastIndexOf('/') + 1
  return path.slice(cut)
}

/**
 * Walks the SdfPath-ordered entries exactly like OpenUSD's writer, producing the
 * three parallel arrays the PATHS section stores.
 */
export function encodePathData(entries: readonly CratePath[], tokens: TokenTable): EncodedPathData {
  const items = [...entries].sort((a, b) => comparePaths(a.path, b.path))
  const pathIndices: number[] = new Array(items.length)
  const elementTokenIndices: number[] = new Array(items.length)
  const jumps: number[] = new Array(items.length)
  let cursor = 0

  const subtreeEnd = (start: number): number => {
    let end = start
    while (end < items.length && hasPathPrefix(items[end].path, items[start].path)) end++
    return end
  }

  const build = (start: number): number => {
    let cur = start
    let next = start
    while (cur < items.length) {
      const subtree = subtreeEnd(cur)
      next = cur + 1

      const hasChild = next !== subtree && parentPathOf(items[next].path) === items[cur].path
      const hasSibling =
        subtree < items.length && parentPathOf(items[subtree].path) === parentPathOf(items[cur].path)

      const property = propertyOf(items[cur].path).length > 0
      const tokenIndex = tokens.add(elementOf(items[cur].path))
      const thisIndex = cursor++

      pathIndices[thisIndex] = items[cur].index
      elementTokenIndices[thisIndex] = property ? -tokenIndex : tokenIndex

      if (hasChild) next = build(next)
      if (hasSibling && hasChild) jumps[thisIndex] = cursor - thisIndex
      else if (hasSibling) jumps[thisIndex] = 0
      else if (hasChild) jumps[thisIndex] = -1
      else jumps[thisIndex] = -2

      if (!hasSibling) return next
      cur = next
    }
    return next
  }

  build(0)
  return { pathIndices, elementTokenIndices, jumps }
}

/** Serializes the PATHS section for `entries` out of a `pathTableSize` table. */
export function serializePaths(
  pathTableSize: number,
  entries: readonly CratePath[],
  tokens: TokenTable,
): Uint8Array {
  const encoded = encodePathData(entries, tokens)
  const writer = new ByteWriter(64 + entries.length * 12)
  writer.u64(pathTableSize)
  writer.u64(entries.length)
  writeCompressedInts(writer, encoded.pathIndices)
  writeCompressedInts(writer, encoded.elementTokenIndices)
  writeCompressedInts(writer, encoded.jumps)
  return writer.toUint8Array()
}
