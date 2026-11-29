// 0.6.0: the typed-or-scrubbed number field's value logic
// (src/renderer/app/ui/scrubField.ts). The DOM part is thin glue.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  SCRUB_CLICK_SLOP_PX,
  SCRUB_COARSE_FACTOR,
  SCRUB_FINE_FACTOR,
  SCRUB_PX_PER_STEP,
  formatFieldValue,
  parseFieldText,
  scrubFactor,
  scrubValue,
  type ScrubSpec,
} from '../src/renderer/app/ui/scrubField'

const CELLS: ScrubSpec = { step: 1, min: 2, max: 400, integer: true }
const SCALE: ScrubSpec = { step: 0.1, min: 0.01, max: 100 }
const NONE = { alt: false, shift: false }
const ALT = { alt: true, shift: false }
const SHIFT = { alt: false, shift: true }
const PX = SCRUB_PX_PER_STEP

test('right and up increase, left and down decrease', () => {
  assert.equal(scrubValue(40, 5 * PX, 0, NONE, CELLS), 45)
  assert.equal(scrubValue(40, -5 * PX, 0, NONE, CELLS), 35)
  assert.equal(scrubValue(40, 0, -5 * PX, NONE, CELLS), 45, 'up (negative dy) increases')
  assert.equal(scrubValue(40, 0, 5 * PX, NONE, CELLS), 35, 'down decreases')
  assert.equal(scrubValue(40, 3 * PX, -2 * PX, NONE, CELLS), 45, 'right and up add')
  assert.equal(scrubValue(40, 3 * PX, 3 * PX, NONE, CELLS), 40, 'right and down cancel')
})

test('base steps are 1 and 0.1', () => {
  assert.equal(scrubValue(40, PX, 0, NONE, CELLS), 41)
  assert.equal(scrubValue(1, PX, 0, NONE, SCALE), 1.1)
  assert.equal(scrubValue(1, 7 * PX, 0, NONE, SCALE), 1.7)
  assert.equal(scrubValue(1, -3 * PX, 0, NONE, SCALE), 0.7)
})

test('Alt is fine, Shift is coarse, Alt wins when both are held', () => {
  assert.equal(scrubFactor(NONE), 1)
  assert.equal(scrubFactor(ALT), SCRUB_FINE_FACTOR)
  assert.equal(scrubFactor(SHIFT), SCRUB_COARSE_FACTOR)
  assert.equal(scrubFactor({ alt: true, shift: true }), SCRUB_FINE_FACTOR)

  assert.equal(scrubValue(1, 3 * PX, 0, ALT, SCALE), 1.03)
  assert.equal(scrubValue(1, 3 * PX, 0, SHIFT, SCALE), 2.5)
  assert.equal(scrubValue(40, 3 * PX, 0, SHIFT, CELLS), 55)
  // Fine steps on a whole-number field: ten steps of travel make one unit.
  assert.equal(scrubValue(40, 4 * PX, 0, ALT, CELLS), 40)
  assert.equal(scrubValue(40, 10 * PX, 0, ALT, CELLS), 41)
  assert.equal(scrubValue(40, -20 * PX, 0, ALT, CELLS), 38)
})

test('the value does not move until a full step of travel, in either direction', () => {
  assert.equal(scrubValue(40, PX - 1, 0, NONE, CELLS), 40)
  assert.equal(scrubValue(40, -(PX - 1), 0, NONE, CELLS), 40)
  assert.equal(scrubValue(40, PX, 0, NONE, CELLS), 41)
  assert.equal(scrubValue(40, -PX, 0, NONE, CELLS), 39)
  assert.ok(SCRUB_CLICK_SLOP_PX <= PX, 'a click never changes the value')
})

test('the result is clamped to the range', () => {
  assert.equal(scrubValue(398, 50 * PX, 0, NONE, CELLS), 400)
  assert.equal(scrubValue(4, -50 * PX, 0, NONE, CELLS), 2)
  assert.equal(scrubValue(0.2, -50 * PX, 0, NONE, SCALE), 0.01)
  assert.equal(scrubValue(99, 500 * PX, 0, SHIFT, SCALE), 100)
})

test('scrubbing accumulates no floating-point noise', () => {
  let value = 1
  for (let i = 0; i < 1000; i++) value = scrubValue(value, PX, 0, NONE, SCALE)
  assert.equal(value, 100)
  value = 0.5
  for (let i = 0; i < 30; i++) value = scrubValue(value, PX, 0, ALT, SCALE)
  assert.equal(value, 0.8)
})

test('typed text: a number is taken, clamped and rounded as the field requires', () => {
  assert.equal(parseFieldText('64', 40, CELLS), 64)
  assert.equal(parseFieldText(' 64 ', 40, CELLS), 64)
  assert.equal(parseFieldText('12.6', 40, CELLS), 13)
  assert.equal(parseFieldText('9999', 40, CELLS), 400)
  assert.equal(parseFieldText('0', 40, CELLS), 2)
  assert.equal(parseFieldText('2.5', 1, SCALE), 2.5)
  assert.equal(parseFieldText('2,5', 1, SCALE), 2.5, 'a decimal comma is accepted')
  assert.equal(parseFieldText('.5', 1, SCALE), 0.5)
  assert.equal(parseFieldText('1e1', 1, SCALE), 10)
  assert.equal(parseFieldText('-3', 1, SCALE), 0.01)
})

test('typed text that is not a number keeps the previous value', () => {
  for (const text of ['', '   ', 'abc', '12abc', '1.2.3', '--4', 'NaN', 'Infinity', '0x10', '4 5']) {
    assert.equal(parseFieldText(text, 40, CELLS), 40, JSON.stringify(text))
    assert.equal(parseFieldText(text, 1.5, SCALE), 1.5, JSON.stringify(text))
  }
})

test('values are shown without trailing zeros', () => {
  assert.equal(formatFieldValue(40, CELLS), '40')
  assert.equal(formatFieldValue(40.4, CELLS), '40')
  assert.equal(formatFieldValue(1, SCALE), '1')
  assert.equal(formatFieldValue(0.5, SCALE), '0.5')
  assert.equal(formatFieldValue(1.25, SCALE), '1.25')
  assert.equal(formatFieldValue(0.30000000000000004, SCALE), '0.3')
})
