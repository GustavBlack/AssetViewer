// 0.5.0: multi-object scene helpers — merged capabilities and outliner labels.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { buildCapabilities, mergeCapabilities } from '../src/renderer/app/assets/assetModel'
import { outlinerLabels, outlinerVisible } from '../src/renderer/app/ui/outliner'

function meshRoot(): THREE.Object3D {
  const root = new THREE.Group()
  root.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial()))
  return root
}

test('merged capabilities OR the flags of every object', () => {
  const plain = buildCapabilities('mesh', 'fbx', meshRoot())
  const animated = buildCapabilities('mesh', 'fbx', meshRoot(), {
    animations: [new THREE.AnimationClip('a', 1, [])],
  })
  const merged = mergeCapabilities([plain, animated])
  assert.equal(merged.kind, 'mesh')
  assert.equal(merged.sourceFormat, 'fbx')
  assert.equal(merged.hasFaces, true)
  assert.equal(merged.hasAnimation, true)
  assert.equal(merged.isGaussianSplat, false)
})

test('objects of different kinds read as a scene of mixed format', () => {
  const mesh = buildCapabilities('mesh', 'fbx', meshRoot())
  const scene = buildCapabilities('scene', 'glb', meshRoot())
  const merged = mergeCapabilities([mesh, scene])
  assert.equal(merged.kind, 'scene')
  assert.equal(merged.sourceFormat, 'mixed')
  assert.equal(merged.hasFaces, true)
})

test('outliner numbers repeated file names', () => {
  assert.deepEqual(outlinerLabels(['a.fbx', 'b.glb', 'a.fbx', 'a.fbx']), [
    'a.fbx',
    'b.glb',
    'a.fbx (2)',
    'a.fbx (3)',
  ])
})

// 0.6.0: the outliner is shown from the first object on (it needed two).
test('the outliner is present for any non-empty scene and absent for an empty one', () => {
  assert.equal(outlinerVisible(0), false)
  assert.equal(outlinerVisible(1), true)
  assert.equal(outlinerVisible(2), true)
  assert.equal(outlinerVisible(50), true)
})
