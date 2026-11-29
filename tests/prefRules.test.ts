// 0.6.0: control rules (src/renderer/app/state/prefRules.ts) and the
// independence of the blur preference from the switch that reveals it.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  backgroundBlurActive,
  blurControlVisible,
  intensityControlEnabled,
} from '../src/renderer/app/state/prefRules'
import { SettingsStore, type SettingsBackend } from '../src/renderer/app/state/settingsStore'

class MemoryFile implements SettingsBackend {
  text: string | null = null
  read(): string | null {
    return this.text
  }
  write(text: string): void {
    this.text = text
  }
}

test('the blur switch is offered only while the environment is the background', () => {
  assert.equal(blurControlVisible(true), true)
  assert.equal(blurControlVisible(false), false)
})

test('a blur is drawn only with a background image to blur', () => {
  assert.equal(backgroundBlurActive(true, true, 'studio_small_06_1k'), true)
  assert.equal(backgroundBlurActive(false, true, 'studio_small_06_1k'), false)
  assert.equal(backgroundBlurActive(true, false, 'studio_small_06_1k'), false)
  assert.equal(backgroundBlurActive(true, true, 'none'), false)
})

test('an intensity slider follows its switch', () => {
  assert.equal(intensityControlEnabled(true), true)
  assert.equal(intensityControlEnabled(false), false)
})

test('the blur preference is stored independently of the background switch', () => {
  const file = new MemoryFile()
  const store = new SettingsStore(file)
  store.set('environmentAsBackground', true)
  store.set('backgroundBlur', true)

  // Hiding the control (background off) does not touch the stored blur ...
  store.set('environmentAsBackground', false)
  assert.equal(new SettingsStore(file).get('backgroundBlur'), true)
  assert.equal(blurControlVisible(new SettingsStore(file).get('environmentAsBackground')), false)

  // ... so it is back, as left, when the background returns.
  store.set('environmentAsBackground', true)
  const reopened = new SettingsStore(file)
  assert.equal(reopened.get('backgroundBlur'), true)
  assert.equal(blurControlVisible(reopened.get('environmentAsBackground')), true)
})
