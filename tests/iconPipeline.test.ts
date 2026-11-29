// 0.6.0: every shipped icon derives from the raw art
// (icon/assetViewer_icon_rawArt.png through scripts/render-icons.ts).
// tests/iconAssets.test.ts keeps gating the ICO/PNG structure; this file ties
// the committed artifacts to the pipeline and checks what the pipeline promises.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import sharp from 'sharp'
import {
  ICO_PATH,
  ICO_SIZES,
  PNG_PATH,
  RAW_ART_PATH,
  REDRAWN_MAX_SIZE,
  TITLEBAR_SIZES,
  buildIconSet,
  renderMaster,
  smallMarkSvg,
  titlebarIconPath,
  type IconSet,
} from '../scripts/render-icons'

let cached: Promise<IconSet> | null = null
const iconSet = (): Promise<IconSet> => (cached ??= buildIconSet())

async function pixels(png: Buffer): Promise<{ width: number; height: number; at(x: number, y: number): number[] }> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return {
    width: info.width,
    height: info.height,
    at: (x, y) => [...data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4)],
  }
}

test('the raw art is the source and is present', () => {
  assert.ok(existsSync(RAW_ART_PATH))
})

test('the committed ICO and PNG are exactly what the pipeline builds from the raw art', async () => {
  const set = await iconSet()
  assert.ok(set.ico.equals(readFileSync(ICO_PATH)), 'build/icon.ico is stale: run `npm run icons`')
  assert.ok(set.png.equals(readFileSync(PNG_PATH)), 'build/icon.png is stale: run `npm run icons`')
})

test('the titlebar marks are the same pictures as the ICO entries', async () => {
  const set = await iconSet()
  assert.deepEqual([...TITLEBAR_SIZES], [16, 20, 24, 32])
  for (const size of TITLEBAR_SIZES) {
    const onDisk = readFileSync(titlebarIconPath(size))
    assert.ok(set.titlebar.get(size)!.equals(onDisk), `app-icon-${size}.png is stale: run npm run icons`)
    const entry = set.entries.get(size)
    if (entry) assert.ok(entry.equals(onDisk), `titlebar ${size} = ICO entry ${size}`)
    const px = await pixels(onDisk)
    assert.equal(px.width, size)
    assert.equal(px.height, size)
  }
})

test('the pipeline is deterministic', async () => {
  const [a, b] = [await buildIconSet(), await iconSet()]
  assert.ok(a.ico.equals(b.ico))
  for (const size of TITLEBAR_SIZES) assert.ok(a.titlebar.get(size)!.equals(b.titlebar.get(size)!))
})

test('the background is transparent outside the hexagon at every size', async () => {
  const set = await iconSet()
  for (const size of ICO_SIZES) {
    const px = await pixels(set.entries.get(size)!)
    for (const [x, y] of [[0, 0], [size - 1, 0], [0, size - 1], [size - 1, size - 1]]) {
      assert.equal(px.at(x, y)[3], 0, `${size}px corner (${x},${y}) is transparent`)
    }
    // The middle of the mark is opaque.
    assert.equal(px.at(Math.floor(size / 2) - 1, Math.floor(size * 0.3))[3], 255, `${size}px top face is opaque`)
  }
})

test('the master keeps the art: palette intact, mark filling the canvas', async () => {
  const master = await renderMaster()
  const px = await pixels(master)
  assert.equal(px.width, px.height)
  const close = (actual: number[], expected: number[], what: string): void => {
    for (let i = 0; i < 3; i++) {
      assert.ok(Math.abs(actual[i] - expected[i]) <= 6, `${what}: ${actual.slice(0, 3)} vs ${expected}`)
    }
  }
  const at = (fx: number, fy: number): number[] => px.at(Math.round(fx * px.width), Math.round(fy * px.height))
  // Sampled where the art has them: top face, left face, right face.
  close(at(0.5, 0.2), [194, 193, 196], 'top face')
  close(at(0.3, 0.55), [143, 143, 143], 'left face')
  close(at(0.7, 0.55), [82, 84, 87], 'right face')
  // The hexagon's top and bottom points sit within the 3% margin of the edges.
  assert.equal(at(0.5, 0.01)[3], 0)
  assert.ok(at(0.5, 0.045)[3] > 200, 'the outline starts just inside the top edge')
})

test('small sizes are redrawn with solid one-pixel walls', async () => {
  assert.equal(REDRAWN_MAX_SIZE, 32)
  const set = await iconSet()
  for (const size of [16, 24]) {
    const px = await pixels(set.entries.get(size)!)
    const row = Math.floor(size / 2)
    // Left to right across the middle: transparent margin, outline, dark gap, face.
    let x = 0
    while (px.at(x, row)[3] === 0) x++
    const outline = px.at(x, row)
    assert.ok(outline[0] > 240 && outline[3] === 255, `${size}px: the outline is a solid light pixel, got ${outline}`)
    const gap = px.at(x + 1, row)
    assert.ok(gap[0] < 70, `${size}px: a dark gap follows the outline, got ${gap}`)
    const face = px.at(x + 2, row)
    assert.ok(face[0] > 120 && face[0] < 170, `${size}px: then the left face, got ${face}`)
  }
  assert.ok(smallMarkSvg(16).includes('#fef4f2'), 'the redraw uses the outline colour of the art')
})
