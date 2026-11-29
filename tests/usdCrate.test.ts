import { test } from 'node:test'
import assert from 'node:assert'
import { usdLoader } from '../src/renderer/viewer/loaders/usd'
import type { LoaderDefinitionDeps } from '../src/renderer/viewer/loaders/loaderRegistry'

// ---------------------------------------------------------------------------
// Synthetic minimal USDC crate (crate version 0.3.0 — uncompressed sections,
// the simplest layout the crate format defines).
// ---------------------------------------------------------------------------

const encoder = new TextEncoder()

function u64(value: number): Uint8Array {
  const bytes = new Uint8Array(8)
  const view = new DataView(bytes.buffer)
  view.setBigUint64(0, BigInt(value), true)
  return bytes
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

function section(name: string, start: number, size: number): Uint8Array {
  const nameBytes = encoder.encode(name).subarray(0, 16)
  const namePadded = new Uint8Array(16)
  namePadded.set(nameBytes)
  return concat(namePadded, u64(start), u64(size))
}

/**
 * Builds a minimal but structurally valid crate file:
 * root prim "/" with no fields → composer yields an empty scene Group.
 */
function buildCrate(): ArrayBuffer {
  // TOKENS section: 1 token ("test"), uncompressed
  const tokenData = encoder.encode('test\0')
  const tokens = concat(u64(1), u64(tokenData.length), tokenData)

  // PATHS section (uncompressed, v<0.4): numPaths=1, root path item
  // path item: index u32, elementTokenIndex u32, bits u8 (no child/sibling/property)
  const paths = concat(u64(1), new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 0]))

  // FIELDSETS section: one terminator-only field set (no fields)
  const fieldSets = new Uint8Array([0xff, 0xff, 0xff, 0xff])

  // SPECS section: one Prim spec at path 0, fieldSet 0, specType Prim(6)
  const specs = concat(
    new Uint8Array([0, 0, 0, 0]), // pathIndex = 0
    new Uint8Array([0, 0, 0, 0]), // fieldSetIndex = 0
    new Uint8Array([6, 0, 0, 0]) // specType = Prim
  )

  // Layout sections after the 128-byte bootstrap
  const TOKENS_START = 128
  const PATHS_START = TOKENS_START + tokens.length
  const FIELDSETS_START = PATHS_START + paths.length
  const SPECS_START = FIELDSETS_START + fieldSets.length
  const TOC_START = SPECS_START + specs.length

  const toc = concat(
    u64(4), // numSections
    section('TOKENS', TOKENS_START, tokens.length),
    section('PATHS', PATHS_START, paths.length),
    section('FIELDSETS', FIELDSETS_START, fieldSets.length),
    section('SPECS', SPECS_START, specs.length)
  )

  const bootstrap = new Uint8Array(128)
  bootstrap.set(encoder.encode('PXR-USDC'), 0)
  bootstrap.set([0, 3, 0], 8) // version 0.3.0
  bootstrap.set(u64(TOC_START), 16) // toc offset

  return concat(bootstrap, tokens, paths, fieldSets, specs, toc).buffer
}

/** Crate whose TOC offset points past the end of the buffer → must fail cleanly. */
function buildBombedCrate(): ArrayBuffer {
  const buffer = new Uint8Array(128)
  buffer.set(encoder.encode('PXR-USDC'), 0)
  buffer.set([0, 3, 0], 8)
  buffer.set(u64(0xffffffff), 16) // TOC far beyond the buffer
  return buffer.buffer
}

function makeDeps(buffer: ArrayBuffer): LoaderDefinitionDeps {
  return {
    readSourceBuffer: async () => buffer,
    manager: {} as never,
    listUsdSidecars: async () => ({}),
  } as LoaderDefinitionDeps
}

const crateBuffer = buildCrate()

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test('plain .usdc crate loads as a scene', async () => {
  const result = await usdLoader.load('C:/fixtures/root.usdc', 'usdc', makeDeps(crateBuffer))
  assert.strictEqual(result.kind, 'scene')
  assert.ok(result.object, 'expected an object')
})

test('crate-root .usdz package loads as a scene', async () => {
  const { zipSync } = await import('three/addons/libs/fflate.module.js')
  const zip = zipSync({ 'root.usdc': new Uint8Array(crateBuffer) }, { level: 0 })
  const usdzBuffer = zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength)
  const result = await usdLoader.load('C:/fixtures/model.usdz', 'usdz', makeDeps(usdzBuffer))
  assert.strictEqual(result.kind, 'scene')
  assert.ok(result.object, 'expected an object')
})

test('text USDA path still routes to the ascii loader', async () => {
  const usda = '#usda 1.0\n'
  const buffer = encoder.encode(usda).buffer as ArrayBuffer
  const result = await usdLoader.load('C:/fixtures/model.usda', 'usda', makeDeps(buffer))
  assert.strictEqual(result.kind, 'scene')
  assert.ok(result.object, 'expected an object')
})

test('crate data claiming more bytes than the buffer fails with decode-failed, never OOM', async () => {
  await assert.rejects(
    usdLoader.load('C:/fixtures/bomb.usdc', 'usdc', makeDeps(buildBombedCrate())),
    (err: unknown) => {
      assert.ok(err instanceof Error)
      const message = (err as Error & { code?: string }).message
      assert.match(message, /could not be parsed|crate/i)
      return true
    }
  )
})
