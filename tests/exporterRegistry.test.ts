import { test } from 'node:test'
import assert from 'node:assert'
import * as THREE from 'three'
import { EXPORTERS, getExporter } from '../src/renderer/viewer/export/registry'
import { buildCapabilities, type AssetCapabilities } from '../src/renderer/app/assets/assetModel'

function meshCaps(textured: boolean, vertexColors = false): AssetCapabilities {
  const geo = new THREE.BoxGeometry(1, 1, 1)
  if (vertexColors) {
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array([1, 0, 0]), 3))
  }
  const mat = new THREE.MeshStandardMaterial(textured ? { map: new THREE.Texture() } : {})
  const group = new THREE.Group()
  group.add(new THREE.Mesh(geo, mat))
  return buildCapabilities('mesh', 'stl', group)
}

function pointCloudCaps(): AssetCapabilities {
  const pts = new THREE.Points(
    new THREE.BufferGeometry().setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(9), 3)
    )
  )
  const group = new THREE.Group()
  group.add(pts)
  return buildCapabilities('point-cloud', 'ply', group)
}

const splatCaps: AssetCapabilities = buildCapabilities('gaussian-splat', 'ply', null)

test('registry exposes all 8 export formats', () => {
  for (const f of ['glb', 'obj', 'fbx', 'usd', 'usdc', 'usdz', 'stl', 'ply']) {
    assert.ok(getExporter(f as never), `missing exporter for ${f}`)
  }
  assert.equal(getExporter('unknown' as never), undefined)
  assert.equal(EXPORTERS.length, 8)
})

test('triangle meshes accept every format', () => {
  const caps = meshCaps(false)
  for (const def of EXPORTERS) {
    assert.ok(def.accepts(caps), `${def.format} should accept a triangle mesh`)
  }
})

test('Gaussian splats reject every format with a reason', () => {
  for (const def of EXPORTERS) {
    assert.equal(def.accepts(splatCaps), false, `${def.format} must reject splats`)
    assert.ok(def.reason(splatCaps).length > 0)
  }
  assert.match(getExporter('glb')!.reason(splatCaps), /Gaussian/)
  assert.match(getExporter('stl')!.reason(splatCaps), /Gaussian/)
})

test('point clouds: mesh formats disabled, PLY enabled', () => {
  const caps = pointCloudCaps()
  for (const f of ['glb', 'obj', 'fbx', 'usd', 'usdc', 'usdz', 'stl']) {
    assert.equal(getExporter(f as never)!.accepts(caps), false, `${f} must reject point clouds`)
  }
  assert.equal(getExporter('ply')!.accepts(caps), true)
  assert.match(getExporter('glb')!.reason(caps), /point clouds/)
})

test('STL warns only when visual data would be lost', () => {
  const stl = getExporter('stl')!
  assert.equal(stl.warning?.(meshCaps(false)), undefined, 'plain mesh: no warning')
  assert.ok(stl.warning?.(meshCaps(true)), 'textured mesh: warning expected')
  assert.ok(stl.warning?.(meshCaps(false, true)), 'vertex-colored mesh: warning expected')
})

test('PLY warns when materials exist but no vertex colors', () => {
  const ply = getExporter('ply')!
  assert.ok(ply.warning?.(meshCaps(true)), 'textured mesh: PLY warning expected')
  assert.equal(ply.warning?.(meshCaps(false)), undefined)
  assert.equal(ply.warning?.(pointCloudCaps()), undefined)
})

test('registry: usdc runs a real crate export with the dropped-content warning', () => {
  const usdc = getExporter('usdc')!
  assert.equal(usdc.label, 'USDC')
  assert.equal(usdc.modes, undefined, 'USDC has no per-export texture mode')
  assert.ok(usdc.accepts(meshCaps(true)), 'textured meshes export (textures become sidecars)')
  assert.equal(usdc.warning?.(meshCaps(true)), undefined, 'textures ARE exported: no warning')
  const plain = buildCapabilities('mesh', 'glb', null)
  assert.match(usdc.warning?.({ ...plain, hasAnimation: true, hasFaces: true }) ?? '', /animation/)
  assert.match(usdc.warning?.({ ...plain, hasCamerasOrLights: true, hasFaces: true }) ?? '', /cameras/)
})

test('point-cloud PLY export round-trips through PLYLoader', async () => {
  const { exportPLY } = await import('../src/renderer/viewer/export/ply')
  const { PLYLoader } = await import('three/addons/loaders/PLYLoader.js')

  const pts = new THREE.Points(
    new THREE.BufferGeometry().setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3)
    )
  )
  const group = new THREE.Group()
  group.add(pts)

  const data = await exportPLY(group)
  const geo = new PLYLoader().parse(data)
  assert.equal(geo.getAttribute('position').count, 3)
  assert.equal(geo.index, null, 'point-cloud export must stay face-less')
})
