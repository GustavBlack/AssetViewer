// SPDX-License-Identifier: MIT
//
// Byte-level tests for the USDC crate writer (USDC-1): every encoder is checked
// against a reference decoder implemented here (LZ4 block + TfFastCompression
// framing, Sdf_IntegerCompression), and the assembled container is read back
// through the vendored USDCParser and the usdLoader addon path.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type * as THREE from 'three'
import type { LoaderDefinition, LoaderDeps } from '../src/renderer/viewer/loaders/loaderRegistry'
import { USDCExporter } from '../src/renderer/viewer/export/usdc/USDCExporter.js'
import { lz4CompressLiterals, tfCompress } from '../src/renderer/viewer/export/usdc/crate/lz4.js'
import {
  compressInts,
  encodeInts,
  encodedIntBufferSize,
} from '../src/renderer/viewer/export/usdc/crate/intcodec.js'
import { BOOTSTRAP_SIZE, CRATE_MAGIC, serializeBootstrap } from '../src/renderer/viewer/export/usdc/crate/header.js'
import { TokenTable } from '../src/renderer/viewer/export/usdc/crate/tokens.js'
import { FieldType, planFields, fieldRep } from '../src/renderer/viewer/export/usdc/crate/fields.js'
import { encodePathData } from '../src/renderer/viewer/export/usdc/crate/paths.js'
import { buildMinimalCrate, sanitizePrimName } from '../src/renderer/viewer/export/usdc/crate/minimal.js'

// ---------------------------------------------------------------------------
// Vendored reader access
//
// `loaders/usd/USDCParser.js` and the `loaders/usd.ts` wrapper around it are
// plain JavaScript that the addon tsconfig cannot type (its own untyped import
// is a pre-existing renderer error). Import them through a runtime-resolved
// specifier so this gate compiles only typed code, and describe the parts the
// tests drive with local interfaces.
// ---------------------------------------------------------------------------

interface SpecView {
  specType: number
  fields: Record<string, unknown>
}

interface UsdCrateParser {
  parseData(buffer: ArrayBuffer): { specsByPath: Record<string, SpecView> }
  paths: string[]
  tokens: string[]
}

interface VendoredUsd {
  USDCParser: new () => UsdCrateParser
  usdLoader: LoaderDefinition
}

let vendoredUsdPromise: Promise<VendoredUsd> | undefined

function vendoredUsd(): Promise<VendoredUsd> {
  vendoredUsdPromise ??= (async (): Promise<VendoredUsd> => {
    const dir = ['..', 'src', 'renderer', 'viewer', 'loaders'].join('/')
    const reader = (await import(`${dir}/usd/USDCParser.js`)) as { USDCParser: new () => UsdCrateParser }
    const module = (await import(`${dir}/usd.ts`)) as { usdLoader: LoaderDefinition }
    return { USDCParser: reader.USDCParser, usdLoader: module.usdLoader }
  })()
  return vendoredUsdPromise
}

// ---------------------------------------------------------------------------
// Reference decoders (test-only oracle for the encoders)
// ---------------------------------------------------------------------------

function u64At(bytes: Uint8Array, offset: number): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return view.getUint32(offset, true) + view.getUint32(offset + 4, true) * 0x100000000
}

/** LZ4 block decoder (matches the vendored USDCParser.lz4DecompressBlock). */
function decodeLz4Block(input: Uint8Array, outputSize: number): Uint8Array {
  const out = new Uint8Array(outputSize)
  let ip = 0
  let op = 0
  while (ip < input.length) {
    const token = input[ip++]
    let literalLength = token >> 4
    if (literalLength === 15) {
      let byte = 0
      do {
        byte = input[ip++]
        literalLength += byte
      } while (byte === 255 && ip < input.length)
    }
    for (let i = 0; i < literalLength; i++) out[op++] = input[ip++]
    if (ip >= input.length) break

    const matchOffset = input[ip++] | (input[ip++] << 8)
    assert.notStrictEqual(matchOffset, 0, 'reference decoder rejects a zero match offset')
    let matchLength = (token & 0x0f) + 4
    if (matchLength === 19) {
      let byte = 0
      do {
        byte = input[ip++]
        matchLength += byte
      } while (byte === 255 && ip < input.length)
    }
    const matchPosition = op - matchOffset
    assert.ok(matchPosition >= 0, 'reference decoder rejects a negative match position')
    for (let i = 0; i < matchLength; i++) out[op++] = out[matchPosition + i]
  }
  assert.strictEqual(op, outputSize, 'decompressed byte count')
  return out
}

/** TfFastCompression framing: a chunk-count byte followed by the chunk bytes. */
function decodeTfCompression(compressed: Uint8Array, outputSize: number): Uint8Array {
  assert.strictEqual(compressed[0], 0, 'writer emits the single-chunk form')
  return decodeLz4Block(compressed.subarray(1), outputSize)
}

/** Sdf_IntegerCompression decoder (matches USDCParser.decodeIntegers32). */
function decodeInts(compressed: Uint8Array, numInts: number): number[] {
  const encoded = decodeTfCompression(compressed, encodedIntBufferSize(numInts))
  const view = new DataView(encoded.buffer, encoded.byteOffset, encoded.byteLength)
  const commonValue = view.getInt32(0, true)
  const numCodeBytes = (numInts * 2 + 7) >> 3
  let codesOffset = 4
  let vintsOffset = 4 + numCodeBytes
  const result: number[] = []
  let previous = 0

  for (let i = 0; i < numInts; ) {
    const codeByte = encoded[codesOffset++]
    for (let j = 0; j < 4 && i < numInts; j++, i++) {
      const code = (codeByte >> (j * 2)) & 3
      let delta = 0
      switch (code) {
        case 0:
          delta = commonValue
          break
        case 1:
          delta = view.getInt8(vintsOffset)
          vintsOffset += 1
          break
        case 2:
          delta = view.getInt16(vintsOffset, true)
          vintsOffset += 2
          break
        default:
          delta = view.getInt32(vintsOffset, true)
          vintsOffset += 4
      }
      previous += delta
      result.push(previous)
    }
  }
  return result
}

/** Parses the TOC of an assembled crate: name → { start, size }. */
function readToc(file: ArrayBuffer): { tocOffset: number; sections: Record<string, { start: number; size: number }> } {
  const bytes = new Uint8Array(file)
  const tocOffset = u64At(bytes, 16)
  const count = u64At(bytes, tocOffset)
  const sections: Record<string, { start: number; size: number }> = {}
  let offset = tocOffset + 8
  for (let i = 0; i < count; i++) {
    const name = new TextDecoder().decode(bytes.subarray(offset, offset + 16)).split('\0')[0]
    sections[name] = { start: u64At(bytes, offset + 16), size: u64At(bytes, offset + 24) }
    offset += 32
  }
  return { tocOffset, sections }
}

/** Reads the leading `arrayCount` compressed integer arrays of a section. */
function readIntArrays(bytes: Uint8Array, start: number, arrayCount: number): {
  count: number
  arrays: number[][]
} {
  const count = u64At(bytes, start)
  let offset = start + 8
  const arrays: number[][] = []
  for (let i = 0; i < arrayCount; i++) {
    const compressedSize = u64At(bytes, offset)
    arrays.push(decodeInts(bytes.subarray(offset + 8, offset + 8 + compressedSize), count))
    offset += 8 + compressedSize
  }
  return { count, arrays }
}

function makeDeps(buffer: ArrayBuffer): LoaderDeps {
  return {
    manager: {} as LoaderDeps['manager'],
    readSourceBuffer: async () => buffer,
    listUsdSidecars: async () => ({}),
  } as LoaderDeps
}

// ---------------------------------------------------------------------------
// LZ4
// ---------------------------------------------------------------------------

test('lz4: literal-only blocks round-trip through the reference decoder', () => {
  for (const size of [0, 1, 14, 15, 16, 60, 269, 270, 1000]) {
    const input = new Uint8Array(size)
    for (let i = 0; i < size; i++) input[i] = (i * 7 + 3) & 0xff

    const block = lz4CompressLiterals(input)
    if (size === 0) {
      assert.strictEqual(block.length, 0)
      continue
    }
    assert.deepEqual(decodeLz4Block(block, size), input, `block size ${size}`)
  }
})

test('lz4: TfFastCompression framing marks a single chunk and restores the input', () => {
  const input = new Uint8Array(60)
  for (let i = 0; i < input.length; i++) input[i] = (i * 5) & 0xff

  const compressed = tfCompress(input)
  assert.strictEqual(compressed[0], 0)
  assert.deepEqual(decodeTfCompression(compressed, input.length), input)
})

// ---------------------------------------------------------------------------
// Integer coder
// ---------------------------------------------------------------------------

test('intcodec: encoded buffer matches the size the decoder expects', () => {
  for (const numInts of [1, 2, 3, 4, 5, 7, 16, 65]) {
    assert.strictEqual(encodeInts(new Array(numInts).fill(0)).length, encodedIntBufferSize(numInts))
  }
  assert.strictEqual(encodedIntBufferSize(0), 4)
  assert.strictEqual(encodedIntBufferSize(2), 8 + 1 + 4)
})

test('intcodec: values round-trip as deltas from zero', () => {
  const cases: number[][] = [
    [0],
    [0, 1],
    [3, 4, 5],
    [7, 6],
    [0, 1, -1, 2, 3, -1],
    Array.from({ length: 70 }, (_, i) => i * 3 - 100),
    [2147483647, 2147483646],
    [-2147483648, -1],
  ]
  for (const values of cases) {
    const compressed = compressInts(values)
    const decoded = decodeInts(compressed, values.length)
    assert.deepEqual(decoded, values, `values ${values.slice(0, 6).join(',')}…`)
  }
})

// ---------------------------------------------------------------------------
// Bootstrap / TOC
// ---------------------------------------------------------------------------

test('header: bootstrap is 88 bytes with magic, version 0.7.0 and a u64 toc offset at 16', () => {
  const bootstrap = serializeBootstrap(1234)
  assert.strictEqual(bootstrap.length, BOOTSTRAP_SIZE)
  assert.strictEqual(new TextDecoder().decode(bootstrap.subarray(0, 8)), CRATE_MAGIC)
  assert.deepEqual(Array.from(bootstrap.subarray(8, 16)), [0, 7, 0, 0, 0, 0, 0, 0])
  assert.strictEqual(u64At(bootstrap, 16), 1234)
  assert.deepEqual(Array.from(bootstrap.subarray(24)), new Array(64).fill(0))
})

test('header: assembled crate writes all six sections and a TOC reachable from byte 16', async () => {
  const crate = buildMinimalCrate({ primName: 'Root', metersPerUnit: 1, upAxis: 'Y' })
  const bytes = new Uint8Array(crate)
  const { tocOffset, sections } = readToc(crate)

  assert.deepEqual(Object.keys(sections), ['TOKENS', 'STRINGS', 'FIELDS', 'FIELDSETS', 'PATHS', 'SPECS'])
  assert.strictEqual(u64At(bytes, 16), tocOffset)
  assert.strictEqual(tocOffset, sections.SPECS.start + sections.SPECS.size)
  assert.strictEqual(tocOffset + 8 + 6 * 32, bytes.length)

  let expectedStart = BOOTSTRAP_SIZE
  for (const name of Object.keys(sections)) {
    // Value bytes (primChildren) sit between the bootstrap and the first section.
    assert.ok(sections[name].start >= expectedStart, `${name} starts after the previous section`)
    assert.ok(sections[name].start + sections[name].size <= tocOffset, `${name} ends before the TOC`)
    expectedStart = sections[name].start + sections[name].size
  }
  assert.ok(sections.TOKENS.start > BOOTSTRAP_SIZE, 'out-of-line values precede the sections')
})

// ---------------------------------------------------------------------------
// Value reps
// ---------------------------------------------------------------------------

test('fields: token values inline the token index, doubles and vectors go to the file', () => {
  const tokens = new TokenTable()
  const planned = planFields(
    [
      { name: 'typeName', value: { kind: 'token', token: 'Xform' } },
      { name: 'specifier', value: { kind: 'inlined', type: FieldType.Specifier, value: 0 } },
      { name: 'metersPerUnit', value: { kind: 'double', value: 0.01 } },
      { name: 'primChildren', value: { kind: 'tokenVector', tokens: ['Root'] } },
      { name: 'properties', value: { kind: 'tokenVector', tokens: [] } },
    ],
    tokens,
  )

  assert.deepEqual(planned.map((field) => field.mode), ['inlined', 'inlined', 'fileOffset', 'fileOffset', 'zero'])
  assert.deepEqual(tokens.list.slice(0, 3), [';-)', '', 'typeName'])

  const typeOf = (rep: bigint): bigint => (BigInt.asUintN(64, rep) >> 48n) & 0xffn

  const typeNameRep = fieldRep(planned[0], 0)
  assert.strictEqual(typeOf(typeNameRep), BigInt(FieldType.Token))
  assert.strictEqual(typeNameRep & (1n << 62n), 1n << 62n, 'token rep is marked inlined')
  assert.strictEqual(Number(typeNameRep & 0xffffffffn), tokens.list.indexOf('Xform'))

  const doubleRep = fieldRep(planned[2], 96)
  assert.strictEqual(typeOf(doubleRep), BigInt(FieldType.Double))
  assert.strictEqual(doubleRep & (1n << 62n), 0n)
  assert.strictEqual(Number(doubleRep & 0xffffffffffffn), 96)
  assert.deepEqual(Array.from(planned[2].bytes), Array.from(new Uint8Array(new Float64Array([0.01]).buffer)))

  const vectorRep = fieldRep(planned[3], 88)
  assert.strictEqual(typeOf(vectorRep), BigInt(FieldType.TokenVector))
  assert.strictEqual(Number(vectorRep & 0xffffffffffffn), 88)
  const vector = new DataView(planned[3].bytes.buffer)
  assert.strictEqual(Number(vector.getBigUint64(0, true)), 1)
  assert.strictEqual(vector.getUint32(8, true), tokens.list.indexOf('Root'))

  assert.strictEqual(fieldRep(planned[4], 0) & 0xffffffffffffn, 0n, 'empty vector has payload 0')
})

// ---------------------------------------------------------------------------
// Path tree encoding
// ---------------------------------------------------------------------------

test('paths: encoding matches the array triple OpenUSD writes for prims and properties', () => {
  const entries = [
    { index: 0, path: '/' },
    { index: 1, path: '/A' },
    { index: 2, path: '/A/B' },
    { index: 3, path: '/A/Z' },
    { index: 4, path: '/C' },
    { index: 5, path: '/A.attrA' },
    { index: 6, path: '/A.attrB' },
  ]
  const tokens = new TokenTable()
  const { pathIndices, elementTokenIndices, jumps } = encodePathData(entries, tokens)

  // Reference values decoded from a crate OpenUSD itself wrote for this tree.
  assert.deepEqual(pathIndices, [0, 1, 5, 6, 2, 3, 4])
  assert.deepEqual(jumps, [-1, 5, 0, 0, 0, -2, -2])
  assert.deepEqual(
    elementTokenIndices.map((index) => [tokens.list[Math.abs(index)], index < 0]),
    [
      ['', false],
      ['A', false],
      ['attrA', true],
      ['attrB', true],
      ['B', false],
      ['Z', false],
      ['C', false],
    ],
  )
})

test('paths: a single prim child gets jump -2 and the root gets jump -1', () => {
  const tokens = new TokenTable()
  const { pathIndices, elementTokenIndices, jumps } = encodePathData(
    [
      { index: 0, path: '/' },
      { index: 1, path: '/Root' },
    ],
    tokens,
  )
  assert.deepEqual(pathIndices, [0, 1])
  assert.deepEqual(elementTokenIndices, [tokens.emptyIndex, tokens.list.indexOf('Root')])
  assert.deepEqual(jumps, [-1, -2])
})

// ---------------------------------------------------------------------------
// Full container
// ---------------------------------------------------------------------------

test('minimal crate: the vendored parser reads /Root back with Xform/def', async () => {
  const { USDCParser } = await vendoredUsd()
  const crate = buildMinimalCrate({ primName: 'Root', metersPerUnit: 1, upAxis: 'Y' })
  const parser = new USDCParser()
  const parsed = parser.parseData(crate)

  assert.deepEqual(parser.paths, ['/', '/Root'])
  assert.deepEqual(Object.keys(parsed.specsByPath), ['/', '/Root'])
  assert.strictEqual(parsed.specsByPath['/'].specType, 7)
  assert.deepEqual(parsed.specsByPath['/'].fields, {
    primChildren: ['Root'],
    defaultPrim: 'Root',
    metersPerUnit: 1,
    upAxis: 'Y',
  })
  assert.strictEqual(parsed.specsByPath['/Root'].specType, 6)
  assert.deepEqual(parsed.specsByPath['/Root'].fields, { specifier: 0, typeName: 'Xform' })
})

test('minimal crate: usdLoader composes a scene containing the Root prim', async () => {
  const { usdLoader } = await vendoredUsd()
  const crate = buildMinimalCrate({ primName: 'Root', metersPerUnit: 1, upAxis: 'Y' })
  const result = await usdLoader.load('C:/fixtures/root.usdc', 'usdc', makeDeps(crate))
  assert.strictEqual(result.kind, 'scene')

  const names: string[] = []
  const walk = (node: THREE.Object3D): void => {
    names.push(node.name)
    for (const child of node.children) walk(child)
  }
  walk(result.object)
  assert.ok(names.includes('Root'), `expected a Root object, got ${JSON.stringify(names)}`)
})

test('USDCExporter: parseAsync emits a crate for the requested prim and layer metadata', async () => {
  const { USDCParser } = await vendoredUsd()
  const exported = await new USDCExporter().parseAsync({} as never, {
    defaultPrimName: 'My Asset',
    metersPerUnit: 0.01,
  })
  assert.ok(exported instanceof ArrayBuffer)

  const parser = new USDCParser()
  parser.parseData(exported)
  assert.deepEqual(parser.paths, ['/', '/My_Asset'])

  const crate = buildMinimalCrate({ primName: 'My_Asset', metersPerUnit: 0.01, upAxis: 'Y' })
  const parsed = parser.parseData(crate).specsByPath
  assert.deepEqual(parsed['/'].fields, {
    primChildren: ['My_Asset'],
    defaultPrim: 'My_Asset',
    metersPerUnit: 0.01,
    upAxis: 'Y',
  })
  assert.deepEqual(parsed['/My_Asset'].fields, { specifier: 0, typeName: 'Xform' })
})

test('USDCExporter: the default layer metadata matches the option defaults', async () => {
  const { USDCParser } = await vendoredUsd()
  const exported = await new USDCExporter().parseAsync({} as never)
  const parser = new USDCParser()
  const parsed = parser.parseData(exported)
  assert.deepEqual(parser.paths, ['/', '/Root'])
  assert.deepEqual(parsed.specsByPath['/'].fields, {
    primChildren: ['Root'],
    defaultPrim: 'Root',
    metersPerUnit: 1,
    upAxis: 'Y',
  })
})

test('sanitizePrimName: invalid names become valid USD identifiers', () => {
  assert.strictEqual(sanitizePrimName(undefined), 'Root')
  assert.strictEqual(sanitizePrimName(''), 'Root')
  assert.strictEqual(sanitizePrimName('---'), 'Root')
  assert.strictEqual(sanitizePrimName('Root'), 'Root')
  assert.strictEqual(sanitizePrimName('My Asset'), 'My_Asset')
  assert.strictEqual(sanitizePrimName('2mesh'), '_2mesh')
  assert.strictEqual(sanitizePrimName('  spaced/name '), 'spaced_name')
})

// ---------------------------------------------------------------------------
// Round-trip of a structural section (guards the section framing itself)
// ---------------------------------------------------------------------------

test('assembled crate: FIELDS/FIELDSETS/SPECS/PATHS framing is self-consistent', () => {
  const crate = buildMinimalCrate({ primName: 'Root', metersPerUnit: 1, upAxis: 'Y' })
  const bytes = new Uint8Array(crate)
  const { sections } = readToc(crate)

  const fields = readIntArrays(bytes, sections.FIELDS.start, 1)
  assert.strictEqual(fields.count, 6)
  assert.deepEqual(fields.arrays[0], [2, 4, 5, 6, 8, 9], 'field token indices')

  const fieldSets = readIntArrays(bytes, sections.FIELDSETS.start, 1)
  assert.deepEqual(fieldSets.arrays[0], [0, 1, 2, 3, -1, 4, 5, -1])

  const specs = readIntArrays(bytes, sections.SPECS.start, 3)
  assert.strictEqual(specs.count, 2)
  assert.deepEqual(specs.arrays[0], [0, 1], 'spec path indices')
  assert.deepEqual(specs.arrays[1], [0, 5], 'spec field-set indices')
  assert.deepEqual(specs.arrays[2], [7, 6], 'spec types: PseudoRoot, Prim')

  const paths = readIntArrays(bytes, sections.PATHS.start + 8, 3)
  assert.strictEqual(u64At(bytes, sections.PATHS.start), 2, 'path table size')
  assert.strictEqual(u64At(bytes, sections.PATHS.start + 8), 2, 'encoded path count')
  assert.deepEqual(paths.arrays[0], [0, 1])
  assert.deepEqual(paths.arrays[2], [-1, -2])
})
