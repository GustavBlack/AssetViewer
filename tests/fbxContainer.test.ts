// FBX-1 — binary FBX 7.4 container writer tests.
// Layers, bottom-up:
//   1. property writers  — byte-level assertions for every scalar/array type
//   2. record tree writer — EndOffset arithmetic, nesting, null records
//   3. golden skeleton    — top-level node order + footer layout vs the
//                           DCC-written RotationTest.fbx fixture
//   4. gate               — three's FBXLoader parses our minimal file
// See plannedUpdates/0.4.0/plan.md — FBX-1.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as path from 'node:path'
import {
  propertySize,
  writeProperty,
} from '../src/renderer/viewer/export/fbx/properties.js'
import {
  blob,
  bool,
  buildBinaryFbx,
  f64,
  i32,
  i64,
  node,
  str,
} from '../src/renderer/viewer/export/fbx/container.js'
import { FBX_FILE_ID } from '../src/renderer/viewer/export/fbx/sceneSerializer.js'
import { parseBinaryFbx } from './helpers/fbxReader.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const FIXTURE = path.join(ROOT, 'test-assets', 'fixtures', 'RotationTest.fbx')

// Footer id read from the repo fixture (DCC-written binary 7400). It is half of
// the fixed file stamp the SDK validates (see sceneSerializer.ts FBX_FILE_ID).
const FIXTURE_FOOT_ID = Uint8Array.from([0xfa, 0xbc, 0xab, 0x09, 0xd0, 0xc8, 0xd4, 0x66, 0xb1, 0x76, 0xfb, 0x83, 0x1c, 0xf7, 0x26, 0x7e])
const FIXTURE_FOOTER_MAGIC = Uint8Array.from(
  'f85a8c6adef5d97eece90ce3758f290b'.match(/../g)!.map((h) => parseInt(h, 16)),
)

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ')
}

// ---------------------------------------------------------------- properties

test('property writers emit typecode + little-endian scalar bytes', () => {
  assert.equal(hex(writeProperty(i32(42))), '49 2a 00 00 00')
  assert.equal(hex(writeProperty(f64(1))), '44 00 00 00 00 00 00 f0 3f')
})

test('bool/int64/string/binary writers emit the documented layouts', () => {
  assert.equal(hex(writeProperty(bool(true))), '43 01')
  assert.equal(hex(writeProperty(bool(false))), '43 00')
  // L = i64: typecode 0x4C + little-endian value
  assert.equal(hex(writeProperty(i64(1))), '4c 01 00 00 00 00 00 00 00')
  assert.equal(hex(writeProperty(i64(-1))), '4c ff ff ff ff ff ff ff ff')
  // S: typecode + u32 length + utf8 bytes (no terminator — verified in fixture)
  assert.equal(hex(writeProperty(str('AB'))), '53 02 00 00 00 41 42')
  assert.equal(hex(writeProperty(str(''))), '53 00 00 00 00')
  // R: typecode + u32 length + raw bytes
  assert.equal(hex(writeProperty(blob(Uint8Array.from([0xde, 0xad])))), '52 02 00 00 00 de ad')
})

// ------------------------------------------------------------------ container

test('buildBinaryFbx emits the 27-byte header with version 7400', () => {
  const buffer = buildBinaryFbx([])
  const bytes = new Uint8Array(buffer)
  const magic = 'Kaydara FBX Binary  \0'
  for (let i = 0; i < magic.length; i++) assert.equal(bytes[i], magic.charCodeAt(i))
  assert.equal(bytes[21], 0x1a)
  assert.equal(bytes[22], 0x00)
  const view = new DataView(buffer)
  assert.equal(view.getUint32(23, true), 7400)
  assert.equal(bytes[27], 0) // node list starts immediately after header
})

test('footer layout matches the fixture: ID, align pad, version, magic', () => {
  const buffer = buildBinaryFbx([])
  const parsed = parseBinaryFbx(buffer)
  assert.equal(parsed.footer.version, 7400)
  assert.equal(parsed.footer.fileId.length, 16)
  assert.deepEqual(Array.from(parsed.footer.fileId), Array.from(FIXTURE_FOOT_ID))
  assert.deepEqual(Array.from(parsed.footer.magic), Array.from(FIXTURE_FOOTER_MAGIC))
  // the version u32 must land on a 16-byte-aligned file offset (fixture rule)
  const view = new DataView(buffer)
  let versionOffset = buffer.byteLength - 140
  while (versionOffset % 16 !== 0) versionOffset--
  assert.equal(view.getUint32(versionOffset, true), 7400)
})

test('golden: top-level node order matches RotationTest.fbx', () => {
  const fixtureBytes = readFileSync(FIXTURE)
  // readFileSync may hand back a pooled ArrayBuffer; slice to the exact bytes
  const fixture = parseBinaryFbx(
    fixtureBytes.buffer.slice(fixtureBytes.byteOffset, fixtureBytes.byteOffset + fixtureBytes.byteLength) as ArrayBuffer,
  )
  const expectedNames = fixture.topLevel.map((n) => n.name)
  assert.deepEqual(expectedNames, [
    'FBXHeaderExtension',
    'FileId',
    'CreationTime',
    'Creator',
    'GlobalSettings',
    'Documents',
    'References',
    'Definitions',
    'Objects',
    'Connections',
    'Takes',
  ])

  const buffer = buildBinaryFbx(minimalSkeleton())
  const ours = parseBinaryFbx(buffer)
  assert.deepEqual(
    ours.topLevel.map((n) => n.name),
    expectedNames,
  )
  // footer field comparison against the fixture's bytes
  assert.deepEqual(Array.from(ours.footer.fileId), Array.from(fixture.footer.fileId))
  assert.deepEqual(Array.from(ours.footer.magic), Array.from(fixture.footer.magic))
  assert.equal(ours.footer.version, fixture.footer.version)
  // the padding *rule* matches: 4 fixed zeros + align pad so the version u32
  // lands on a 16-byte-aligned offset (pad count itself varies with content
  // length — the fixture's content ends elsewhere than ours)
  assert.equal((ours.footer.pad >= 4), true)
  assert.equal(((buffer.byteLength - 140) % 16), 0)
  assert.equal(((readFileSync(FIXTURE).byteLength - 140) % 16), 0)
})

test('nested records carry correct EndOffsets (deep nesting)', () => {
  const leaf = node('Leaf', [i32(7)])
  const mid = node('Mid', [], [leaf])
  const top = node('Top', [], [mid, node('Sibling')])
  const buffer = buildBinaryFbx([top])
  const parsed = parseBinaryFbx(buffer)
  assert.equal(parsed.topLevel.length, 1)
  const [root] = parsed.topLevel
  assert.equal(root.name, 'Top')
  assert.equal(root.children.length, 2)
  assert.equal(root.children[0].name, 'Mid')
  assert.equal(root.children[0].children[0].properties[0], 7)
  assert.equal(root.children[1].name, 'Sibling')
})

test('a 50-level nested tree round-trips without offset drift', () => {
  let innermost = node('L0', [str('bottom')])
  for (let depth = 1; depth <= 50; depth++) {
    innermost = node(`L${depth}`, [], [innermost])
  }
  const parsed = parseBinaryFbx(buildBinaryFbx([innermost]))
  let cursor = parsed.topLevel[0]
  let depth = 50
  while (cursor.children.length > 0) {
    cursor = cursor.children[0]
    depth--
  }
  assert.equal(depth, 0)
  assert.equal(cursor.properties[0], 'bottom')
})

// ---------------------------------------------------------------- gate (three)

test('gate: three FBXLoader parses our minimal binary FBX', async () => {
  const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js')
  const buffer = buildBinaryFbx(minimalSkeleton())
  const group = new FBXLoader().parse(buffer, '')
  assert.ok(group && (group as { isObject3D?: boolean }).isObject3D)
})

function minimalSkeleton() {
  const p = (...parts: (string | number | boolean)[]) => parts.map((v) => (typeof v === 'boolean' ? v : typeof v === 'number' ? i32(v) : str(v)))
  return [
    node('FBXHeaderExtension', [], [
      node('FBXHeaderVersion', [i32(1003)]),
      node('FBXVersion', [i32(7400)]),
      node('EncryptionType', [i32(0)]),
      node('CreationTimeStamp', [], [
        node('Version', [i32(1000)]),
        node('Year', [i32(2026)]),
        node('Month', [i32(10)]),
        node('Day', [i32(10)]),
        node('Hour', [i32(0)]),
        node('Minute', [i32(0)]),
        node('Second', [i32(0)]),
        node('Millisecond', [i32(0)]),
      ]),
      node('Creator', [str('AssetViewer FBXExporter')]),
    ]),
    node('FileId', [blob(FBX_FILE_ID)]),
    node('CreationTime', [str('1970-01-01 10:00:00:000')]),
    node('Creator', [str('AssetViewer FBXExporter')]),
    node('GlobalSettings', [], [
      node('Version', [i32(1000)]),
      node('Properties70', [], [
        node('P', [...p('UpAxis', 'int', 'Integer', '', 1)]),
        node('P', [...p('UpAxisSign', 'int', 'Integer', '', 1)]),
        node('P', [...p('FrontAxis', 'int', 'Integer', '', 2)]),
        node('P', [...p('FrontAxisSign', 'int', 'Integer', '', 1)]),
        node('P', [...p('CoordAxis', 'int', 'Integer', '', 0)]),
        node('P', [...p('CoordAxisSign', 'int', 'Integer', '', 1)]),
        node('P', [...p('OriginalUpAxis', 'int', 'Integer', '', -1)]),
        node('P', [...p('OriginalUpAxisSign', 'int', 'Integer', '', 1)]),
        node('P', [str('UnitScaleFactor'), str('double'), str('Number'), str(''), f64(1)]),
        node('P', [str('OriginalUnitScaleFactor'), str('double'), str('Number'), str(''), f64(1)]),
        node('P', [
          str('AmbientColor'),
          str('ColorRGB'),
          str('Color'),
          str(''),
          f64(0),
          f64(0),
          f64(0),
        ]),
        node('P', [...p('DefaultCamera', 'KString', '', '', 'Producer Perspective')]),
      ]),
    ]),
    node('Documents', [], [
      node('Count', [i32(1)]),
      node('Document', [str('0'), str('Scene'), str('Scene')], [
        node('Properties70', [], [
          node('P', [...p('SourceObject', 'object', '', '')]),
          node('P', [...p('ActiveAnimStackName', 'KString', '', '', '')]),
        ]),
        node('RootNode', [str('0')]),
      ]),
    ]),
    node('References'),
    node('Definitions', [], [
      node('Version', [i32(100)]),
      node('Count', [i32(1)]),
      node('ObjectType', [str('GlobalSettings')], [node('Count', [i32(1)])]),
    ]),
    node('Objects'),
    // A truly empty Connections node makes three's FBXLoader throw
    // (parseConnections dereferences .connections unguarded), so the minimal
    // file carries one no-op OO connection to the scene root (0, 0).
    node('Connections', [], [node('C', [str('OO'), str('0'), str('0')])]),
    node('Takes', [], [
      node('Current', [str('')]),
      node('Take', [str('Take 001')], [
        node('FileName', [str('Take_001.tak')]),
        node('LocalTime', [str('0'), str('0')]),
        node('ReferenceTime', [str('0'), str('0')]),
      ]),
    ]),
  ]
}
