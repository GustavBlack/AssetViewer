import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  allowReadPath,
  clearReadAllowlist,
  isReadAllowed,
  isRootAllowed,
} from '../src/main/readAllowlist'

test('read allowlist admits only opened files and their folder', () => {
  clearReadAllowlist()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'assetviewer-allow-'))
  const opened = path.join(dir, 'model.glb')
  const other = path.join(dir, 'secret.txt')
  fs.writeFileSync(opened, 'x')
  fs.writeFileSync(other, 'x')

  try {
    assert.equal(isReadAllowed(opened), false)
    assert.equal(isRootAllowed(dir), false)

    allowReadPath(opened)
    assert.equal(isReadAllowed(opened), true)
    assert.equal(isReadAllowed(other), false)
    assert.equal(isRootAllowed(dir), true)

    clearReadAllowlist()
    assert.equal(isReadAllowed(opened), false)
    assert.equal(isRootAllowed(dir), false)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('read allowlist ignores paths that do not exist', () => {
  clearReadAllowlist()
  allowReadPath(path.join(os.tmpdir(), 'assetviewer-does-not-exist.glb'))
  assert.equal(isReadAllowed(path.join(os.tmpdir(), 'assetviewer-does-not-exist.glb')), false)
})
