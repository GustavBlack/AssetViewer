// Icon asset gates: the ICO/PNG shipped with releases must be structurally
// valid and carry the sizes the file-association ProgIDs and electron-builder
// rely on.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as path from 'node:path'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const ICO_SIZES = [16, 24, 32, 48, 64, 96, 128, 256]
const PNG_SIG_1_2 = [0x89, 0x50]

interface IcoDirEntry {
  width: number
  height: number
  byteLength: number
  dataOffset: number
  isPng: boolean
}

function parseIco(buf: Buffer): { count: number; entries: IcoDirEntry[] } {
  // ICONDIR: reserved u16 == 0, type u16 == 1, count u16.
  assert.equal(buf.readUInt16LE(0), 0, 'ICONDIR reserved field must be 0')
  assert.equal(buf.readUInt16LE(2), 1, 'ICONDIR type must be 1 (icon)')
  const count = buf.readUInt16LE(4)
  const entries: IcoDirEntry[] = []
  for (let i = 0; i < count; i++) {
    const base = 6 + i * 16
    const width = buf.readUInt8(base + 0) || 256 // 0 encodes 256
    const height = buf.readUInt8(base + 1) || 256
    const byteLength = buf.readUInt32LE(base + 8)
    const dataOffset = buf.readUInt32LE(base + 12)
    const isPng =
      buf[dataOffset] === PNG_SIG_1_2[0] &&
      buf[dataOffset + 1] === PNG_SIG_1_2[1] &&
      buf[dataOffset + 2] === 0x4e && // 'N'
      buf[dataOffset + 3] === 0x47 // 'G'
    entries.push({ width, height, byteLength, dataOffset, isPng })
  }
  return { count, entries }
}

test('icon.ico exists and is a structurally valid multi-image ICO', () => {
  const buf = readFileSync(path.join(ROOT, 'build', 'icon.ico'))
  const { count, entries } = parseIco(buf)
  assert.equal(count, ICO_SIZES.length)
  assert.equal(entries.length, count)

  for (const entry of entries) {
    assert.ok(entry.isPng, `entry ${entry.width}x${entry.height} must be PNG-encoded`)
    assert.ok(entry.byteLength > 0, `entry ${entry.width}x${entry.height} must have data`)
  }

  // Directory offsets must tile the data region exactly, in order.
  let expectedOffset = 6 + count * 16
  for (const entry of entries) {
    assert.equal(entry.dataOffset, expectedOffset, `entry ${entry.width}x${entry.height} offset`)
    expectedOffset += entry.byteLength
  }
  assert.equal(buf.length, expectedOffset, 'ICO must contain no trailing bytes')
})

test('icon.ico carries the expected size ladder with 256px as the largest entry', () => {
  const buf = readFileSync(path.join(ROOT, 'build', 'icon.ico'))
  const { entries } = parseIco(buf)
  const sizes = entries.map((e) => e.width).sort((a, b) => a - b)
  assert.deepEqual(sizes, ICO_SIZES)
  const largest = entries.at(-1)!
  assert.equal(largest.width, 256)
  assert.equal(largest.height, 256)
})

test('icon.png is a 256x256 RGBA PNG', () => {
  const buf = readFileSync(path.join(ROOT, 'build', 'icon.png'))
  assert.equal(buf[0], 0x89, 'PNG signature')
  assert.equal(buf[1], 0x50)
  assert.equal(buf.readUInt32BE(16), 256, 'width')
  assert.equal(buf.readUInt32BE(20), 256, 'height')
  assert.equal(buf[24], 8, 'bit depth (8)')
  assert.equal(buf[25], 6, 'color type 6 = RGBA')
})
