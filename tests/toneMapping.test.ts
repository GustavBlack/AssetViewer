// 0.5.1: the tone-mapping option map (Rendering panel) and its markup.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as path from 'node:path'
import {
  ACESFilmicToneMapping,
  CineonToneMapping,
  LinearToneMapping,
  NeutralToneMapping,
  NoToneMapping,
} from 'three'
import {
  DEFAULT_TONE_MAPPING_KEY,
  TONE_MAPPING_OPTIONS,
  toneMappingFor,
} from '../src/renderer/viewer/toneMapping'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('every option key maps to its three.js constant', () => {
  assert.equal(toneMappingFor('none'), NoToneMapping)
  assert.equal(toneMappingFor('linear'), LinearToneMapping)
  assert.equal(toneMappingFor('cineon'), CineonToneMapping)
  assert.equal(toneMappingFor('aces'), ACESFilmicToneMapping)
  assert.equal(toneMappingFor('pbr-neutral'), NeutralToneMapping)
})

test('an unknown key, including the pre-0.5.1 keys, falls back to ACES', () => {
  for (const key of ['', 'agx', 'neutral', 'sgi', 'NONE']) {
    assert.equal(toneMappingFor(key), ACESFilmicToneMapping, key)
  }
})

test('"none" is the only key that disables tone mapping', () => {
  const off = TONE_MAPPING_OPTIONS.filter((o) => o.mapping === NoToneMapping).map((o) => o.key)
  assert.deepEqual(off, ['none'])
})

// 0.6.0 changed the shipped default from ACES to Khronos PBR Neutral.
test('the default is PBR Neutral and the keys are unique', () => {
  assert.equal(DEFAULT_TONE_MAPPING_KEY, 'pbr-neutral')
  assert.equal(toneMappingFor(DEFAULT_TONE_MAPPING_KEY), NeutralToneMapping)
  const keys = TONE_MAPPING_OPTIONS.map((o) => o.key)
  assert.equal(new Set(keys).size, keys.length)
})

test('the Rendering panel select lists the same keys and labels in the same order', () => {
  const html = readFileSync(path.join(ROOT, 'src/renderer/index.html'), 'utf8')
  const select = html.match(/<select id="render-tone">([\s\S]*?)<\/select>/)
  assert.ok(select, '#render-tone not found')
  const options = [...select[1].matchAll(/<option value="([^"]+)">([^<]+)<\/option>/g)].map((m) => ({
    key: m[1],
    label: m[2],
  }))
  assert.deepEqual(
    options,
    TONE_MAPPING_OPTIONS.map((o) => ({ key: o.key, label: o.label }))
  )
})
