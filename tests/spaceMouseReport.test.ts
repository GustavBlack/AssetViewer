// 0.6.0: SpaceMouse report parsing (src/renderer/viewer/controls/
// spaceMouseReport.ts), against a descriptor and report bytes recorded from a
// real unit (tests/helpers/spaceMouseFixtures.ts).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  AXIS,
  AXIS_COUNT,
  BUTTON_FIT,
  applyReport,
  emptyRaw,
  fallbackLayout,
  layoutFromCollections,
  normalizeAxes,
} from '../src/renderer/viewer/controls/spaceMouseReport'
import {
  C631_BATTERY_REPORT,
  C631_COLLECTIONS,
  C631_RECORDED,
  MOUSE_COLLECTIONS,
  SPLIT_COLLECTIONS,
  axesReport,
  buttonsReport,
  reportData,
} from './helpers/spaceMouseFixtures'

// ---- layout from the recorded descriptor ------------------------------------

test('C631: six 16-bit axes in report 1, in X Y Z Rx Ry Rz order', () => {
  const layout = layoutFromCollections(C631_COLLECTIONS)
  assert.ok(layout)
  assert.equal(layout.axes.length, AXIS_COUNT)
  layout.axes.forEach((field, i) => {
    assert.equal(field.axis, i)
    assert.equal(field.reportId, 1)
    assert.equal(field.bitOffset, i * 16)
    assert.equal(field.bitSize, 16)
    assert.equal(field.min, -350)
    assert.equal(field.max, 350)
  })
})

test('C631: buttons are in report 3, usage N at bit N−1, padding skipped', () => {
  const layout = layoutFromCollections(C631_COLLECTIONS)!
  assert.deepEqual(
    layout.buttons.map((b) => b.button),
    [1, 2, 3, 5, 6, 9, 13, 14, 15, 16, 23, 24, 25, 26, 27]
  )
  for (const field of layout.buttons) {
    assert.equal(field.reportId, 3)
    assert.equal(field.bitOffset, field.button - 1, `button ${field.button}`)
  }
  assert.equal(BUTTON_FIT, 2)
})

test('C631: the battery and vendor reports contribute nothing', () => {
  const layout = layoutFromCollections(C631_COLLECTIONS)!
  const ids = new Set([...layout.axes.map((a) => a.reportId), ...layout.buttons.map((b) => b.reportId)])
  assert.deepEqual([...ids].sort(), [1, 3])
})

// ---- recorded bytes ----------------------------------------------------------

test('recorded report 1 payloads decode to the captured axis values', () => {
  const layout = layoutFromCollections(C631_COLLECTIONS)!
  const raw = emptyRaw()
  for (const sample of C631_RECORDED) {
    applyReport(layout, 1, reportData(sample.hex), raw)
    assert.deepEqual(raw.axes, sample.axes, sample.hex)
  }
})

test('applyReport says what changed', () => {
  const layout = layoutFromCollections(C631_COLLECTIONS)!
  const raw = emptyRaw()
  assert.deepEqual(applyReport(layout, 1, reportData(C631_RECORDED[1].hex), raw), { axes: true, buttons: false })
  assert.deepEqual(applyReport(layout, 1, reportData(C631_RECORDED[1].hex), raw), { axes: false, buttons: false })
  assert.deepEqual(applyReport(layout, 3, buttonsReport([BUTTON_FIT]), raw), { axes: false, buttons: true })
})

test('the recorded battery report (23) leaves axes and buttons alone', () => {
  const layout = layoutFromCollections(C631_COLLECTIONS)!
  const raw = emptyRaw()
  applyReport(layout, 1, reportData(C631_RECORDED[1].hex), raw)
  const before = [...raw.axes]
  assert.deepEqual(applyReport(layout, 23, reportData(C631_BATTERY_REPORT), raw), { axes: false, buttons: false })
  assert.deepEqual(raw.axes, before)
  assert.equal(raw.buttons.size, 0)
})

test('buttons: press, hold, release; unknown buttons do not crash', () => {
  const layout = layoutFromCollections(C631_COLLECTIONS)!
  const raw = emptyRaw()
  applyReport(layout, 3, buttonsReport([1, 2, 13, 27]), raw)
  assert.deepEqual([...raw.buttons].sort((a, b) => a - b), [1, 2, 13, 27])
  applyReport(layout, 3, buttonsReport([2]), raw)
  assert.deepEqual([...raw.buttons], [2])
  // Bits this unit declares as padding (buttons 4, 7, 8…) are ignored.
  applyReport(layout, 3, buttonsReport([4, 7, 8, 10, 11, 12, 17, 22, 28, 40]), raw)
  assert.equal(raw.buttons.size, 0)
  // Every bit set at once.
  const all = new DataView(new Uint8Array(12).fill(0xff).buffer)
  applyReport(layout, 3, all, raw)
  assert.equal(raw.buttons.size, 15)
})

test('a report shorter than its fields is ignored, not misread', () => {
  const layout = layoutFromCollections(C631_COLLECTIONS)!
  const raw = emptyRaw()
  applyReport(layout, 1, axesReport([10, 20, 30, 40, 50, 60]), raw)
  // Six bytes: only X, Y, Z fit.
  const short = new DataView(new ArrayBuffer(6))
  short.setInt16(0, 1, true)
  short.setInt16(2, 2, true)
  short.setInt16(4, 3, true)
  applyReport(layout, 1, short, raw)
  assert.deepEqual(raw.axes, [1, 2, 3, 40, 50, 60])
  applyReport(layout, 1, new DataView(new ArrayBuffer(0)), raw)
  assert.deepEqual(raw.axes, [1, 2, 3, 40, 50, 60])
})

test('full-scale and sign: ±350 are read as ±350', () => {
  const layout = layoutFromCollections(C631_COLLECTIONS)!
  const raw = emptyRaw()
  applyReport(layout, 1, axesReport([350, -350, 350, -350, 350, -350]), raw)
  assert.deepEqual(raw.axes, [350, -350, 350, -350, 350, -350])
  const norm = normalizeAxes(layout, raw.axes, [])
  assert.deepEqual(norm, [1, -1, 1, -1, 1, -1])
  // A unit that overshoots its declared range is clamped.
  assert.deepEqual(normalizeAxes(layout, [700, -700, 175, 0, 0, 0], []), [1, -1, 0.5, 0, 0, 0])
})

// ---- split layout ------------------------------------------------------------

test('a model with rotation in report 2 is described by the same walk', () => {
  const layout = layoutFromCollections(SPLIT_COLLECTIONS)
  assert.ok(layout)
  assert.deepEqual(
    layout.axes.map((a) => [a.axis, a.reportId, a.bitOffset]),
    [
      [0, 1, 0],
      [1, 1, 16],
      [2, 1, 32],
      [3, 2, 0],
      [4, 2, 16],
      [5, 2, 32],
    ]
  )
  assert.deepEqual(layout.buttons.map((b) => b.button), [1, 2])
})

test('split reports are merged: each report changes only the axes it carries', () => {
  const layout = layoutFromCollections(SPLIT_COLLECTIONS)!
  const raw = emptyRaw()
  const three = (a: number, b: number, c: number): DataView => {
    const view = new DataView(new ArrayBuffer(6))
    view.setInt16(0, a, true)
    view.setInt16(2, b, true)
    view.setInt16(4, c, true)
    return view
  }
  applyReport(layout, 1, three(100, -200, 300), raw)
  assert.deepEqual(raw.axes, [100, -200, 300, 0, 0, 0])
  applyReport(layout, 2, three(-10, 20, -30), raw)
  assert.deepEqual(raw.axes, [100, -200, 300, -10, 20, -30])
  applyReport(layout, 1, three(0, 0, 0), raw)
  assert.deepEqual(raw.axes, [0, 0, 0, -10, 20, -30])
  assert.equal(raw.axes[AXIS.RZ], -30)
})

// ---- the shape check ---------------------------------------------------------

test('a device that is not a 6DOF controller has no layout', () => {
  assert.equal(layoutFromCollections(MOUSE_COLLECTIONS), null, 'a mouse interface')
  assert.equal(layoutFromCollections([]), null, 'no collections')
  // A multi-axis collection missing an axis (only five declared).
  const five = structuredClone(C631_COLLECTIONS)
  five[0].inputReports = [{ reportId: 1, items: (C631_COLLECTIONS[0].inputReports![0].items ?? []).slice(0, 5) }]
  assert.equal(layoutFromCollections(five), null, 'five axes')
  // Six axes, but not in a multi-axis collection (a joystick).
  const joystick = structuredClone(C631_COLLECTIONS)
  joystick[0].usage = 0x04
  assert.equal(layoutFromCollections(joystick), null, 'a joystick')
})

// ---- fallback layout ---------------------------------------------------------

test('the fallback layouts match what the descriptors say', () => {
  const combined = layoutFromCollections(C631_COLLECTIONS)!
  const fallbackCombined = fallbackLayout('combined')
  assert.deepEqual(
    fallbackCombined.axes.map((a) => [a.axis, a.reportId, a.bitOffset, a.bitSize]),
    combined.axes.map((a) => [a.axis, a.reportId, a.bitOffset, a.bitSize])
  )
  const split = layoutFromCollections(SPLIT_COLLECTIONS)!
  assert.deepEqual(
    fallbackLayout('split').axes.map((a) => [a.axis, a.reportId, a.bitOffset]),
    split.axes.map((a) => [a.axis, a.reportId, a.bitOffset])
  )
  // Recorded bytes decode identically through the fallback.
  const raw = emptyRaw()
  applyReport(fallbackCombined, 1, reportData(C631_RECORDED[1].hex), raw)
  assert.deepEqual(raw.axes, C631_RECORDED[1].axes)
  applyReport(fallbackCombined, 3, buttonsReport([BUTTON_FIT]), raw)
  assert.deepEqual([...raw.buttons], [BUTTON_FIT])
})
