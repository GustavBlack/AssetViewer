import { test } from 'node:test'
import assert from 'node:assert'
import {
  registerLoader,
  resolveLoader,
  registeredExtensions,
} from '../src/renderer/viewer/loaders/loaderRegistry'
import { registerAllLoaders } from '../src/renderer/viewer/loaders'

test('registry resolves loaders by extension (case-insensitive)', () => {
  registerLoader({
    id: 'test-loader',
    extensions: ['zzz'],
    kind: 'mesh',
    load: async () => ({ object: null as never, kind: 'mesh' }),
  })

  assert.equal(resolveLoader('zzz')?.id, 'test-loader')
  assert.equal(resolveLoader('ZZZ')?.id, 'test-loader')
  assert.equal(resolveLoader('nope'), undefined)
})

test('registeredExtensions lists every extension', () => {
  registerLoader({
    id: 'multi-ext',
    extensions: ['abc', 'def'],
    kind: 'scene',
    load: async () => ({ object: null as never, kind: 'scene' }),
  })
  const exts = registeredExtensions()
  assert.ok(exts.includes('zzz'))
  assert.ok(exts.includes('abc'))
  assert.ok(exts.includes('def'))
})

test('later registration overwrites same extension', () => {
  registerLoader({
    id: 'first',
    extensions: ['dup'],
    kind: 'mesh',
    load: async () => ({ object: null as never, kind: 'mesh' }),
  })
  registerLoader({
    id: 'second',
    extensions: ['dup'],
    kind: 'scene',
    load: async () => ({ object: null as never, kind: 'scene' }),
  })
  assert.equal(resolveLoader('dup')?.id, 'second')
})

test('registerAllLoaders registers every built-in format', () => {
  registerAllLoaders()
  for (const ext of ['glb', 'gltf', 'fbx', 'obj', 'usd', 'usda', 'usdc', 'usdz', 'ply', 'stl', '3mf', 'dae', '3ds']) {
    assert.ok(resolveLoader(ext), `expected loader for .${ext}`)
  }
})
