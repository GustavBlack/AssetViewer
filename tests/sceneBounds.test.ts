// NAV-0: scene-bounds provider (src/renderer/viewer/sceneBounds.ts).
// Pure math only — no DOM, no three, no Electron: percentile clipping of
// 3DGS floaters, stride/truncation handling, the shared π-about-X flip, and
// corner transforms that must match what mountSplatRenderer applies.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  SPLAT_FLIP_ANGLE,
  SPLAT_FLIP_MATRIX,
  parsePlyPositionLayout,
  plySplatBounds,
  splatBoundsFromRecords,
  transformBoxCorners,
} from '../src/renderer/viewer/sceneBounds'

/** Build a .splat-layout buffer (32-byte records, position = first 3 floats). */
function makeSplatBuffer(
  positions: Array<[number, number, number]>,
  stride = 32
): ArrayBuffer {
  const buf = new ArrayBuffer(positions.length * stride)
  const view = new DataView(buf)
  positions.forEach(([x, y, z], i) => {
    view.setFloat32(i * stride, x, true)
    view.setFloat32(i * stride + 4, y, true)
    view.setFloat32(i * stride + 8, z, true)
  })
  return buf
}

// ---- empty / truncated / invalid input ------------------------------------

test('empty buffer returns null', () => {
  assert.equal(splatBoundsFromRecords(new ArrayBuffer(0)), null)
})

test('truncated-to-nothing buffer (fewer bytes than one record) returns null', () => {
  assert.equal(splatBoundsFromRecords(new ArrayBuffer(31)), null)
  assert.equal(splatBoundsFromRecords(new Uint8Array(7)), null)
})
test('stride shorter than the 12-byte position triple returns null', () => {
  // 8 bytes cannot hold the 12-byte position triple.
  const buf = new ArrayBuffer(8)
  new DataView(buf).setFloat32(0, 1, true)
  assert.equal(splatBoundsFromRecords(buf, 8), null)
})

test('a truncated final record is tolerated — count floors to complete records', () => {
  // 3 full records + 5 stray bytes: bounds must come from the 3 real splats.
  const full = makeSplatBuffer(
    [
      [0, 0, 0],
      [10, 0, 0],
      [0, 10, 10],
    ],
    32
  )
  const withTail = new Uint8Array(full.byteLength + 5)
  withTail.set(new Uint8Array(full))
  const bounds = splatBoundsFromRecords(withTail.buffer, 32, {
    lowPercentile: 0,
    highPercentile: 100,
    padFactor: 1,
  })
  assert.ok(bounds)
  assert.deepEqual(bounds.min, [0, 0, 0])
  assert.deepEqual(bounds.max, [10, 10, 10])
})

// ---- percentile clipping ---------------------------------------------------

test('floaters are clipped by the 0.5/99.5 percentiles', () => {
  const n = 10_000
  const positions: Array<[number, number, number]> = []
  for (let i = 0; i < n - 10; i++) {
    // Dense cluster along x: 0..1.
    positions.push([i / (n - 1), 0, 0])
  }
  // 0.1 % floaters far away (3DGS capture artifacts).
  for (let i = 0; i < 10; i++) {
    positions.push([10_000, 10_000, 10_000])
  }
  const bounds = splatBoundsFromRecords(makeSplatBuffer(positions))
  assert.ok(bounds)
  // A plain min/max would reach 10_000; the clipped box stays near the
  // cluster (span ≈ 1, padded 5 % on each side).
  assert.ok(bounds.min[0] > -0.1 && bounds.min[0] < 0.05, `min x ${bounds.min[0]}`)
  assert.ok(bounds.max[0] > 1.0 && bounds.max[0] < 1.2, `max x ${bounds.max[0]}`)
})

test('degenerate (all-zero) axes stay finite as points', () => {
  const bounds = splatBoundsFromRecords(
    makeSplatBuffer(
      [
        [0, 0, 0],
        [1, 0, 0],
        [0.5, 0, 0],
      ]
    )
  )
  assert.ok(bounds)
  for (const v of [...bounds.min, ...bounds.max]) {
    assert.ok(Number.isFinite(v))
  }
  // A zero-only axis pads to the point itself — finite, zero extent.
  assert.equal(bounds.min[1], 0)
  assert.equal(bounds.max[1], 0)
})

test('5 % pad widens the clipped span symmetrically', () => {
  const positions = Array.from({ length: 100 }, (_, i) => [i / 99, 0, 0] as [
    number,
    number,
    number,
  ])
  const noPad = splatBoundsFromRecords(makeSplatBuffer(positions), 32, {
    lowPercentile: 0,
    highPercentile: 100,
    padFactor: 1,
  })
  const padded = splatBoundsFromRecords(makeSplatBuffer(positions), 32, {
    lowPercentile: 0,
    highPercentile: 100,
  })
  assert.ok(noPad && padded)
  const spanNoPad = noPad.max[0] - noPad.min[0]
  const spanPadded = padded.max[0] - padded.min[0]
  assert.ok(Math.abs(spanPadded / spanNoPad - 1.05) < 0.01)
  const centerNoPad = (noPad.min[0] + noPad.max[0]) / 2
  const centerPadded = (padded.min[0] + padded.max[0]) / 2
  assert.ok(Math.abs(centerPadded - centerNoPad) < 1e-9)
})

test('a fully degenerate (all-equal) cloud stays a finite point', () => {
  const positions = Array.from({ length: 64 }, () => [5, 5, 5] as [
    number,
    number,
    number,
  ])
  const bounds = splatBoundsFromRecords(makeSplatBuffer(positions))
  assert.ok(bounds)
  // Zero span pads to the point itself — finite, exactly the value.
  assert.deepEqual(bounds.min, [5, 5, 5])
  assert.deepEqual(bounds.max, [5, 5, 5])
})

// ---- stride handling -------------------------------------------------------

test('minimum 12-byte stride works', () => {
  const buf = makeSplatBuffer(
    [
      [-1, -2, -3],
      [1, 2, 3],
    ],
    12
  )
  const bounds = splatBoundsFromRecords(buf, 12, {
    lowPercentile: 0,
    highPercentile: 100,
    padFactor: 1,
  })
  assert.ok(bounds)
  assert.deepEqual(bounds.min, [-1, -2, -3])
  assert.deepEqual(bounds.max, [1, 2, 3])
})

test('custom stride with the position triple at a nonzero offset', () => {
  // Record: 16 bytes of junk, then the 3 float32 positions.
  const buf = makeSplatBuffer(
    [
      [1, 1, 1],
      [9, 9, 9],
    ],
    40
  )
  const view = new DataView(buf)
  for (let i = 0; i < 2; i++) {
    view.setFloat32(i * 40 + 16, i === 0 ? 1 : 9, true)
    view.setFloat32(i * 40 + 20, i === 0 ? 1 : 9, true)
    view.setFloat32(i * 40 + 24, i === 0 ? 1 : 9, true)
  }
  const bounds = splatBoundsFromRecords(buf, 40, {
    positionOffset: 16,
    lowPercentile: 0,
    highPercentile: 100,
    padFactor: 1,
  })
  assert.ok(bounds)
  assert.deepEqual(bounds.min, [1, 1, 1])
  assert.deepEqual(bounds.max, [9, 9, 9])
})

test('fixed-stride sample cap keeps huge captures bounded', () => {
  const n = 300_000
  const positions = Array.from({ length: n }, (_, i) => [i / n, 0, 0] as [
    number,
    number,
    number,
  ])
  const t0 = Date.now()
  const bounds = splatBoundsFromRecords(makeSplatBuffer(positions), 32, {
    maxSamples: 200_000,
    lowPercentile: 0,
    highPercentile: 100,
    padFactor: 1,
  })
  assert.ok(bounds)
  assert.ok(bounds.min[0] >= 0 && bounds.min[0] < 0.01)
  assert.ok(bounds.max[0] > 0.99 && bounds.max[0] <= 1)
  assert.ok(Date.now() - t0 < 5_000, 'sampled scan must stay cheap')
})

test('Uint8Array input is accepted (shared-buffer views)', () => {
  const base = makeSplatBuffer(
    [
      [0, 0, 0],
      [4, 4, 4],
    ]
  )
  const view = new Uint8Array(base, 32, 32) // second splat only
  const bounds = splatBoundsFromRecords(view, 32, {
    lowPercentile: 0,
    highPercentile: 100,
    padFactor: 1,
  })
  assert.ok(bounds)
  assert.deepEqual(bounds.min, [4, 4, 4])
})

// ---- the shared π-about-X flip --------------------------------------------

test('SPLAT_FLIP_MATRIX is the π rotation about X in column-major order', () => {
  assert.deepEqual(SPLAT_FLIP_MATRIX, [
    1, 0, 0, 0,
    0, -1, 0, 0,
    0, 0, -1, 0,
    0, 0, 0, 1,
  ])
  assert.equal(SPLAT_FLIP_ANGLE, Math.PI)
})

test('corners of a data-space box transform under the π flip', () => {
  const box = { min: [1, 2, 3], max: [4, 5, 6] }
  const world = transformBoxCorners(box, SPLAT_FLIP_MATRIX)
  // π about X: x unchanged, y and z negated (and the min/max swap follows).
  assert.deepEqual(world.min, [1, -5, -6])
  assert.deepEqual(world.max, [4, -2, -3])
})

test('the flip composes with a parent world matrix (translation)', () => {
  const translate = [
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    2, 3, 4, 1,
  ]
  const box = { min: [0, 0, 0], max: [1, 1, 1] }
  // Matrices apply in array order: the flip first (innermost), then the
  // parent world matrix — as the DropInViewer sits inside the pivot.
  const world = transformBoxCorners(box, SPLAT_FLIP_MATRIX, translate)
  // Flip first: min (0,0,0)→(0,-1,-1), max (1,1,1)→(1,0,0); then + (2,3,4).
  assert.deepEqual(world.min, [2, 2, 3])
  assert.deepEqual(world.max, [3, 3, 4])
})

test('an empty corner chain returns the box unchanged', () => {
  const box = { min: [1, 2, 3], max: [4, 5, 6] }
  assert.deepEqual(transformBoxCorners(box), box)
})

// ---- PLY-splat path ---------------------------------------------------------

/** Build a binary-little-endian Gaussian-splat PLY from a vertex property layout. */
function makePlySplatBuffer(
  props: Array<{ name: string; type: 'float' | 'int' | 'double' }>,
  positions: Array<[number, number, number]>
): ArrayBuffer {
  const typeSizes: Record<string, number> = { float: 4, double: 8, int: 4 }
  const stride = props.reduce((s, p) => s + typeSizes[p.type], 0)
  const header = [
    'ply',
    'format binary_little_endian 1.0',
    `element vertex ${positions.length}`,
    ...props.map((p) => `property ${p.type} ${p.name}`),
    'end_header',
    '',
  ].join('\n')
  const headerBytes = new TextEncoder().encode(header)
  const buf = new ArrayBuffer(headerBytes.byteLength + positions.length * stride)
  new Uint8Array(buf, 0, headerBytes.byteLength).set(headerBytes)
  const view = new DataView(buf, headerBytes.byteLength)
  positions.forEach(([x, y, z], i) => {
    const base = i * stride
    let offset = base
    for (const p of props) {
      if (p.name === 'x') view.setFloat32(offset, x, true)
      else if (p.name === 'y') view.setFloat32(offset, y, true)
      else if (p.name === 'z') view.setFloat32(offset, z, true)
      offset += typeSizes[p.type]
    }
  })
  return buf
}

const SPLAT_PLY_PROPS = [
  { name: 'x', type: 'float' as const },
  { name: 'y', type: 'float' as const },
  { name: 'z', type: 'float' as const },
  { name: 'scale_0', type: 'float' as const },
  { name: 'f_dc_0', type: 'float' as const },
]

test('parsePlyPositionLayout finds x/y/z in a binary-little-endian splat PLY', () => {
  const buf = makePlySplatBuffer(SPLAT_PLY_PROPS, [[1, 2, 3], [4, 5, 6]])
  const layout = parsePlyPositionLayout(buf)
  assert.deepEqual(layout, { stride: 20, x: 0, y: 4, z: 8, vertexCount: 2 })
})

test('plySplatBounds computes clipped bounds for a splat PLY', () => {
  const buf = makePlySplatBuffer(
    SPLAT_PLY_PROPS,
    [
      [0, 0, 0],
      [10, 0, 0],
      [0, 10, 0],
      [0, 0, 10],
    ]
  )
  const bounds = plySplatBounds(buf, { lowPercentile: 0, highPercentile: 100, padFactor: 1 })
  assert.ok(bounds)
  assert.deepEqual(bounds.min, [0, 0, 0])
  assert.deepEqual(bounds.max, [10, 10, 10])
})

test('plySplatBounds honors the π flip corner transform end-to-end', () => {
  const buf = makePlySplatBuffer(
    SPLAT_PLY_PROPS,
    [
      [1, 2, 3],
      [4, 5, 6],
    ]
  )
  const bounds = plySplatBounds(buf, { lowPercentile: 0, highPercentile: 100, padFactor: 1 })
  assert.ok(bounds)
  const world = transformBoxCorners(bounds, SPLAT_FLIP_MATRIX)
  assert.deepEqual(world.min, [1, -5, -6])
  assert.deepEqual(world.max, [4, -2, -3])
})

test('plySplatBounds rejects ASCII PLY', () => {
  const buf = new TextEncoder().encode('ply\nformat ascii 1.0\nend_header\n').buffer as ArrayBuffer
  assert.equal(plySplatBounds(buf), null)
  assert.equal(parsePlyPositionLayout(buf), null)
})

test('plySplatBounds rejects a file with no complete vertex records', () => {
  const header = [
    'ply',
    'format binary_little_endian 1.0',
    'element vertex 2',
    'property float x',
    'property float y',
    'property float z',
    'end_header',
    '',
  ].join('\n')
  const buf = new ArrayBuffer(new TextEncoder().encode(header).byteLength + 8)
  new Uint8Array(buf).set(new TextEncoder().encode(header))
  assert.equal(plySplatBounds(buf), null)
})
