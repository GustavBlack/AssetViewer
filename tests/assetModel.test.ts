import { test } from 'node:test'
import assert from 'node:assert'
import * as THREE from 'three'
import { buildCapabilities } from '../src/renderer/app/assets/assetModel'

test('mesh with colors, UVs, normals, materials, textures', () => {
  const geo = new THREE.BoxGeometry(1, 1, 1)
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array([1, 0, 0]), 3))
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: new THREE.Texture() }))
  const group = new THREE.Group()
  group.add(mesh)

  const caps = buildCapabilities('mesh', 'obj', group)
  assert.equal(caps.kind, 'mesh')
  assert.equal(caps.sourceFormat, 'obj')
  assert.equal(caps.hasFaces, true)
  assert.equal(caps.hasVertexColors, true)
  assert.equal(caps.hasUVs, true)
  assert.equal(caps.hasNormals, true)
  assert.equal(caps.hasMaterials, true)
  assert.equal(caps.hasTextures, true)
  assert.equal(caps.hasCamerasOrLights, false)
  assert.equal(caps.hasAnimation, false)
  assert.equal(caps.isGaussianSplat, false)
  assert.equal(caps.isTessellatedFromCad, false)
})

test('scene with camera, light, and animation metadata', () => {
  const scene = new THREE.Scene()
  scene.add(new THREE.PerspectiveCamera(45, 1, 0.1, 100))
  scene.add(new THREE.DirectionalLight())

  const caps = buildCapabilities('scene', 'glb', scene, {
    animations: [new THREE.AnimationClip('walk', 1, [])],
  })
  assert.equal(caps.kind, 'scene')
  assert.equal(caps.hasCamerasOrLights, true)
  assert.equal(caps.hasAnimation, true)
  assert.equal(caps.isGaussianSplat, false)
})

test('point-cloud kind: points counted as points, not faces', () => {
  const pts = new THREE.Points(
    new THREE.BufferGeometry().setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(9), 3)
    )
  )
  const caps = buildCapabilities('point-cloud', 'ply', pts)
  assert.equal(caps.kind, 'point-cloud')
  assert.equal(caps.hasFaces, false)
  assert.equal(caps.isGaussianSplat, false)
})

test('gaussian-splat kind sets flags', () => {
  const caps = buildCapabilities('gaussian-splat', 'ply', null)
  assert.equal(caps.isGaussianSplat, true)
  assert.equal(caps.isTessellatedFromCad, false)
})

test('cad kind sets tessellated flag', () => {
  const caps = buildCapabilities('cad', '3dm', null)
  assert.equal(caps.isTessellatedFromCad, true)
  assert.equal(caps.isGaussianSplat, false)
})

test('null root yields all-false capability flags', () => {
  const caps = buildCapabilities('mesh', 'stl', null)
  assert.equal(caps.hasFaces, false)
  assert.equal(caps.hasMaterials, false)
  assert.equal(caps.hasTextures, false)
})
