// 0.6.0: the log-scale speed-multiplier slider (src/renderer/app/ui/gainSlider.ts).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatGain, gainFromSlider, gainSliderBounds, sliderFromGain } from '../src/renderer/app/ui/gainSlider'
import { SPACEMOUSE_TUNING_RANGE } from '../src/renderer/viewer/controls/spaceMouseMath'

const { gainMin, gainMax } = SPACEMOUSE_TUNING_RANGE

test('1× is the middle of the slider and each end is the same factor away', () => {
  const bounds = gainSliderBounds(gainMin, gainMax)
  assert.equal(sliderFromGain(1), 0)
  assert.equal(bounds.min, -bounds.max)
  assert.equal(gainFromSlider(0, gainMin, gainMax), 1)
  assert.equal(gainFromSlider(bounds.min, gainMin, gainMax), gainMin)
  assert.equal(gainFromSlider(bounds.max, gainMin, gainMax), gainMax)
})

test('equal slider steps are equal ratios', () => {
  const a = gainFromSlider(0.3, gainMin, gainMax)
  const b = gainFromSlider(-0.3, gainMin, gainMax)
  assert.ok(Math.abs(a * b - 1) < 0.01, `${a} × ${b}`)
  assert.ok(Math.abs(a - 2) < 0.01, 'three tenths of a decade is ×2')
})

test('a stored gain survives the trip through the slider grid', () => {
  for (const gain of [0.2, 0.35, 0.5, 0.8, 1, 1.25, 2, 3.3, 5]) {
    // The slider snaps to its 0.01 step, as the range input does.
    const position = Math.round(sliderFromGain(gain) * 100) / 100
    const back = gainFromSlider(position, gainMin, gainMax)
    assert.ok(Math.abs(back - gain) / gain < 0.015, `${gain} → ${back}`)
  }
})

test('values are stored with two decimals, inside the range', () => {
  for (let position = -1; position <= 1; position += 0.01) {
    const gain = gainFromSlider(position, gainMin, gainMax)
    assert.ok(gain >= gainMin && gain <= gainMax)
    assert.equal(gain, Math.round(gain * 100) / 100)
  }
  assert.equal(gainFromSlider(Number.NaN, gainMin, gainMax), 1)
  assert.equal(sliderFromGain(0), 0)
  assert.equal(sliderFromGain(Number.NaN), 0)
})

test('the read-out', () => {
  assert.equal(formatGain(1), '1.00×')
  assert.equal(formatGain(0.2), '0.20×')
  assert.equal(formatGain(2.5), '2.50×')
})
