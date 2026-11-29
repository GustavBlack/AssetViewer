import { test } from 'node:test'
import assert from 'node:assert'
import * as THREE from 'three'
import { bakeOrientation } from '../src/renderer/viewer/export/bake'

function makeBox(): THREE.Mesh {
  return new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1))
}

test('identity quaternion preserves world positions', () => {
  const box = makeBox()
  box.position.set(2, 0, 0)
  const baked = bakeOrientation(box, new THREE.Quaternion())
  baked.updateMatrixWorld(true)

  const before = new THREE.Box3().setFromObject(box)
  const after = new THREE.Box3().setFromObject(baked)
  assert.ok(before.min.distanceTo(after.min) < 1e-6, 'min corners should match')
  assert.ok(before.max.distanceTo(after.max) < 1e-6, 'max corners should match')
})

test('90° X rotation rotates world-space vertices', () => {
  const box = makeBox()
  box.position.set(0, 0, 1) // box centered at +Z
  const quarter = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2)
  const baked = bakeOrientation(box, quarter)
  baked.updateMatrixWorld(true)

  const world = new THREE.Box3().setFromObject(baked)
  const center = world.getCenter(new THREE.Vector3())
  // +Z position rotated -90° about X → -Y... with position at (0,0,1):
  // rotation maps (0,0,1) → (0,1,0)? No: -90° about X maps +Z → +Y.
  assert.ok(center.distanceTo(new THREE.Vector3(0, 1, 0)) < 1e-6, 'center should be (0,1,0), got ' + center.toArray())
})

test('bake carries NO extra wrapper transform in the exported geometry', () => {
  const box = makeBox()
  const quarter = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2)
  const baked = bakeOrientation(box, quarter)

  // The baked root's own transform may carry the rotation, but the CHILD
  // (asset clone) must be untransformed so exporters writing local geometry
  // (STL/OBJ) still emit world-correct data.
  assert.ok(baked.children.length >= 1, 'asset must be parented inside the baked root')
  const assetClone = baked.children[0]
  const identity = new THREE.Matrix4()
  assert.ok(
    assetClone.matrixWorld.equals(identity) || assetClone.matrix.equals(identity),
    'asset clone should be at identity local transform'
  )
})

test('bake includes the whole asset subtree, not just one node', () => {
  const group = new THREE.Group()
  group.add(makeBox())
  group.add(makeBox())
  const baked = bakeOrientation(group, new THREE.Quaternion())
  let meshes = 0
  baked.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) meshes++
  })
  assert.strictEqual(meshes, 2)
})
