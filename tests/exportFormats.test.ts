// EXP-0: the export save-dialog filters are a pure table (src/main/exportFilters.ts,
// no `electron` import) and must stay in lockstep with the exporter registry —
// the same single-source-of-truth philosophy as registrationMatrix.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EXPORT_FILTERS } from '../src/main/exportFilters'
import { EXPORTERS } from '../src/renderer/viewer/export/registry'

test('EXPORT_FILTERS covers exactly the exporter-registry formats', () => {
  const filterKeys = Object.keys(EXPORT_FILTERS).sort()
  const registryFormats = EXPORTERS.map((d) => d.format).sort()
  assert.deepEqual(filterKeys, registryFormats)
})

test('every filter is well-formed and extensions are unique across the table', () => {
  const seen = new Map<string, string>()
  for (const [format, filter] of Object.entries(EXPORT_FILTERS)) {
    assert.ok(filter.name.length > 0, `${format}: filter name is empty`)
    assert.ok(filter.extensions.length > 0, `${format}: no extensions`)
    for (const ext of filter.extensions) {
      assert.equal(ext, ext.toLowerCase(), `${format}: extension ${ext} must be lowercase`)
      assert.ok(!ext.startsWith('.'), `${format}: extension ${ext} must not carry a dot`)
      const owner = seen.get(ext)
      assert.ok(!owner, `extension ${ext} claimed by both ${owner} and ${format}`)
      seen.set(ext, format)
    }
  }
})

test('fbx saves as .fbx; usdc saves as .usdc under its crate label', () => {
  assert.deepEqual(EXPORT_FILTERS.fbx.extensions, ['fbx'])
  // USDC-3 fixed the entry that used to say "USD Scene (ASCII)" over .usd (and
  // was unreachable until .usdc could be a single file).
  assert.deepEqual(EXPORT_FILTERS.usdc, {
    name: 'USD Scene (Crate, binary)',
    extensions: ['usdc'],
  })
  assert.deepEqual(EXPORT_FILTERS.usd, { name: 'USD Scene (ASCII)', extensions: ['usd'] })
})
