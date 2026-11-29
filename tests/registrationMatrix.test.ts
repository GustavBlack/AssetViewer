import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { FORMATS, supportedExtensions } from '../src/renderer/app/formats/formatRegistry'
import { registeredExtensions } from '../src/renderer/viewer/loaders/loaderRegistry'
import { registerAllLoaders } from '../src/renderer/viewer/loaders'

registerAllLoaders()

test('every registry format has a loader registered (no orphan extensions)', () => {
  const loaderExts = new Set(registeredExtensions())
  const orphan = supportedExtensions().filter((ext) => !loaderExts.has(ext))
  assert.deepEqual(orphan, [], 'extensions in formatRegistry without a loader')
})

test('file associations in electron-builder.yml match formatRegistry', () => {
  const yml = readFileSync(new URL('../electron-builder.yml', import.meta.url), 'utf8')
  const assocLine = yml
    .split('\n')
    .find((l) => l.trim().replace(/^-\s*/, '').startsWith('ext:'))
  assert.ok(assocLine, 'fileAssociations ext line missing')
  const listed = (assocLine!.match(/\b[a-z0-9]{2,6}\b/g) ?? []).filter(
    (t) => t !== 'ext'
  )
  const registry = [...supportedExtensions()].sort()
  assert.deepEqual(
    [...listed].sort(),
    registry,
    'electron-builder.yml associations must equal formatRegistry extensions'
  )
})

test('dialog filters cover every format exactly once', () => {
  const seen = new Set<string>()
  for (const f of FORMATS) {
    for (const ext of f.extensions) {
      assert.ok(!seen.has(ext), `duplicate extension across formats: ${ext}`)
      seen.add(ext)
    }
  }
  assert.equal(seen.size, supportedExtensions().length)
})
