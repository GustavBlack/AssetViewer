import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as path from 'node:path'
import {
  isAllowedExtension,
  isAllowedFamilyId,
  isPathInside,
  isSafeName,
  isSafeRelativePath,
  resolvePackagePath,
} from '../src/main/ipcValidation'

const ROOT = path.resolve('C:/export/package')

test('isPathInside accepts the root and its children, rejects siblings', () => {
  assert.equal(isPathInside(ROOT, ROOT), true)
  assert.equal(isPathInside(ROOT, path.join(ROOT, 'textures', 'a.png')), true)
  assert.equal(isPathInside(ROOT, path.resolve('C:/export/package-evil/a.png')), false)
  assert.equal(isPathInside(ROOT, path.resolve('C:/Windows/win.ini')), false)
})

test('isSafeRelativePath rejects absolute, drive, UNC and parent segments', () => {
  assert.equal(isSafeRelativePath('textures/a.png'), true)
  assert.equal(isSafeRelativePath('geometries/model.usdc'), true)
  assert.equal(isSafeRelativePath('a/b/c.txt'), true)
  assert.equal(isSafeRelativePath('../evil.txt'), false)
  assert.equal(isSafeRelativePath('a/../../evil.txt'), false)
  assert.equal(isSafeRelativePath('/etc/passwd'), false)
  assert.equal(isSafeRelativePath('C:\\Windows\\win.ini'), false)
  assert.equal(isSafeRelativePath('\\\\server\\share\\x'), false)
  assert.equal(isSafeRelativePath(''), false)
  assert.equal(isSafeRelativePath('a\0b'), false)
  assert.equal(isSafeRelativePath(42), false)
})

test('isSafeName rejects separators and parent names', () => {
  assert.equal(isSafeName('model'), true)
  assert.equal(isSafeName('my model'), true)
  assert.equal(isSafeName('..'), false)
  assert.equal(isSafeName('.'), false)
  assert.equal(isSafeName('a/b'), false)
  assert.equal(isSafeName('a\\b'), false)
  assert.equal(isSafeName('C:model'), false)
  assert.equal(isSafeName(''), false)
})

test('resolvePackagePath keeps every file inside the destination root', () => {
  assert.equal(
    resolvePackagePath(ROOT, 'textures/a.png'),
    path.join(ROOT, 'textures', 'a.png')
  )
  assert.equal(resolvePackagePath(ROOT, '../evil.txt'), null)
  assert.equal(resolvePackagePath(ROOT, 'C:\\Windows\\win.ini'), null)
  assert.equal(resolvePackagePath(ROOT, '/etc/passwd'), null)
})

test('extension and family allowlists are exact', () => {
  const exts = ['glb', 'gltf', 'obj']
  assert.equal(isAllowedExtension('glb', exts), true)
  assert.equal(isAllowedExtension('GLB', exts), true)
  assert.equal(isAllowedExtension('exe', exts), false)
  assert.equal(isAllowedExtension(7, exts), false)

  const ids = ['glb', 'obj']
  assert.equal(isAllowedFamilyId('glb', ids), true)
  assert.equal(isAllowedFamilyId('exe', ids), false)
  assert.equal(isAllowedFamilyId(null, ids), false)
})
