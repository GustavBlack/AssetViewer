// FBX-4 — app integration: exportModel(scene, 'fbx') performs a real binary FBX
// export (magic-byte check + FBXLoader parse), both texture modes first-class,
// and the registry declares the FBX mode menu + honest dropped-content warning.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js'
import { exportModel } from '../src/renderer/viewer/ModelExporter'
import { getExporter } from '../src/renderer/viewer/export/registry'
import { buildCapabilities, type AssetCapabilities } from '../src/renderer/app/assets/assetModel'
import './helpers/domShim.js'

function meshCaps(textured: boolean): AssetCapabilities {
  const geo = new THREE.BoxGeometry(1, 1, 1)
  const mat = new THREE.MeshStandardMaterial(textured ? { map: new THREE.Texture() } : {})
  const group = new THREE.Group()
  group.add(new THREE.Mesh(geo, mat))
  return buildCapabilities('mesh', 'stl', group)
}

function makeTexturedMesh(): THREE.Mesh {
  const canvas = document.createElement('canvas')
  canvas.width = 4
  canvas.height = 4
  const texture = new THREE.Texture(canvas)
  texture.flipY = true
  const material = new THREE.MeshStandardMaterial({ name: 'steel', map: texture })
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material)
  mesh.name = 'Cube'
  return mesh
}

test('exportModel fbx embedded: binary data with Kaydara magic, loader-parsable', async () => {
  const scene = new THREE.Scene()
  scene.add(makeTexturedMesh())
  const result = await exportModel(scene, 'fbx', 'export', { embedTextures: true })
  assert.equal(result.format, 'fbx')
  assert.ok(result.data, 'single-file data result')
  const bytes = result.data as Uint8Array
  assert.equal(new TextDecoder().decode(bytes.slice(0, 20)), 'Kaydara FBX Binary  ')
  const group = new FBXLoader().parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, '')
  assert.ok((group as { isObject3D?: boolean }).isObject3D)
})

test('exportModel fbx package: model.fbx primary + textures/ sidecars', async () => {
  const scene = new THREE.Scene()
  scene.add(makeTexturedMesh())
  const result = await exportModel(scene, 'fbx', 'export', { embedTextures: false })
  assert.equal(result.format, 'fbx')
  assert.ok(result.package, 'package result')
  assert.equal(result.package!.primaryPath, 'model.fbx')
  const fbx = result.package!.files.find((f) => f.relativePath === 'model.fbx')
  assert.ok(fbx)
  const texture = result.package!.files.find((f) => f.relativePath.startsWith('textures/'))
  assert.ok(texture, 'texture sidecar present')
})

test('registry: fbx declares two modes with distinct embedTextures options', () => {
  const fbx = getExporter('fbx')!
  assert.ok(fbx.modes && fbx.modes.length === 2)
  assert.equal(fbx.modes[0].options.embedTextures, true)
  assert.equal(fbx.modes[1].options.embedTextures, false)
  // formats without modes keep plain buttons
  assert.equal(getExporter('glb')!.modes, undefined)
})

test('registry: fbx warns only for animation/cameras/lights', () => {
  const fbx = getExporter('fbx')!
  assert.equal(fbx.warning?.(meshCaps(true)), undefined, 'textured mesh: no warning (textures ARE exported)')
  const caps = buildCapabilities('mesh', 'stl', null)
  const animated = { ...caps, hasAnimation: true, hasFaces: true }
  assert.match(fbx.warning?.(animated) ?? '', /animation/)
  const lights = { ...caps, hasCamerasOrLights: true, hasFaces: true }
  assert.match(fbx.warning?.(lights) ?? '', /cameras/)
})
