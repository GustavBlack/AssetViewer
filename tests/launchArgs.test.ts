// First-launch argv picking — pure tests, no disk access (exists is injected).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pickModelPathFromArgv } from '../src/main/launchArgs'

const ALL_EXIST = () => true
const NONE_EXIST = () => false

test('picks the model path after electron/script args', () => {
  const argv = [
    'C:\\app\\electron.exe',
    'C:\\app\\dist-electron\\main\\index.js',
    'D:\\assets\\robot.glb',
  ]
  assert.equal(pickModelPathFromArgv(argv, ALL_EXIST), 'D:\\assets\\robot.glb')
})

test('skips electron and app flags', () => {
  const argv = ['C:\\app\\electron.exe', '--no-sandbox', '--user-data-dir=x', 'D:\\m.ply']
  assert.equal(pickModelPathFromArgv(argv, ALL_EXIST), 'D:\\m.ply')
})

test('never treats the executable/script args as models', () => {
  const argv = ['C:\\app\\electron.exe', 'C:\\app\\dist-electron\\main\\index.js']
  assert.equal(pickModelPathFromArgv(argv, ALL_EXIST), null)
})

test('extension match is case-insensitive', () => {
  const argv = ['e', 'D:\\X_MODEL.GLB']
  assert.equal(pickModelPathFromArgv(argv, ALL_EXIST), 'D:\\X_MODEL.GLB')
})

test('paths with spaces survive', () => {
  const argv = ['e', 'D:\\my assets\\spaceship v2.fbx']
  assert.equal(pickModelPathFromArgv(argv, ALL_EXIST), 'D:\\my assets\\spaceship v2.fbx')
})

test('nonexistent model path falls through to a later candidate', () => {
  const argv = ['e', 'D:\\deleted.glb', 'D:\\real.usdz']
  assert.equal(pickModelPathFromArgv(argv, (p) => p.endsWith('real.usdz')), 'D:\\real.usdz')
})

test('all candidates nonexistent -> null (stale shortcut)', () => {
  const argv = ['e', 'D:\\gone.glb']
  assert.equal(pickModelPathFromArgv(argv, NONE_EXIST), null)
})

test('unsupported extensions are ignored even when they exist', () => {
  const argv = ['e', 'D:\\notes.txt', 'D:\\pack.zip', 'D:\\real.splat']
  assert.equal(pickModelPathFromArgv(argv, ALL_EXIST), 'D:\\real.splat')
})

test('dotless args are ignored', () => {
  const argv = ['e', 'some-flag-value', 'D:\\real.obj']
  assert.equal(pickModelPathFromArgv(argv, ALL_EXIST), 'D:\\real.obj')
})

test('covers the formats the old hardcoded list dropped (ply, stl, splat, las, 3dm, step)', () => {
  for (const ext of ['ply', 'stl', 'splat', 'las', 'laz', '3dm', 'step', 'stp', 'iges', 'igs', 'ifc', 'dxf', 'wrl', 'vrml', 'vtk', 'amf', 'off', '3mf', 'dae', '3ds']) {
    const argv = ['e', `D:\\m.${ext}`]
    assert.equal(pickModelPathFromArgv(argv, ALL_EXIST), `D:\\m.${ext}`, `.${ext} must be pickable`)
  }
})

test('empty argv -> null', () => {
  assert.equal(pickModelPathFromArgv([], ALL_EXIST), null)
})
