import { test } from 'node:test'
import assert from 'node:assert'
import * as THREE from 'three'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import { exportSTL } from '../src/renderer/viewer/export/stl'

function tri(n: number[], a: number[], b: number[], c: number[]): string {
  return `facet normal ${n.join(' ')}
  outer loop
    vertex ${a.join(' ')}
    vertex ${b.join(' ')}
    vertex ${c.join(' ')}
  endloop
endfacet`
}

/** ASCII STL of a unit cube — 6 faces × 2 triangles = 12 triangles, 36 verts. */
function cubeStl(): string {
  const faces = [
    { n: [1, 0, 0], vs: [[1, -1, -1], [1, 1, -1], [1, 1, 1], [1, -1, 1]] },
    { n: [-1, 0, 0], vs: [[-1, -1, 1], [-1, 1, 1], [-1, 1, -1], [-1, -1, -1]] },
    { n: [0, 1, 0], vs: [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]] },
    { n: [0, -1, 0], vs: [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]] },
    { n: [0, 0, 1], vs: [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]] },
    { n: [0, 0, -1], vs: [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]] },
  ]
  const parts = ['solid cube']
  for (const f of faces) {
    const [a, b, c, d] = f.vs
    parts.push(tri(f.n, a, b, c), tri(f.n, a, c, d))
  }
  parts.push('endsolid cube')
  return parts.join('\n')
}

test('STLLoader parses ASCII STL with correct triangle count', () => {
  const geo = new STLLoader().parse(new TextEncoder().encode(cubeStl()).buffer)
  assert.equal(geo.attributes.position.count, 36) // 12 triangles × 3
})

test('exportSTL produces ASCII STL that round-trips', () => {
  const loader = new STLLoader()
  const geo = loader.parse(new TextEncoder().encode(cubeStl()).buffer)
  const group = new THREE.Group()
  group.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial()))

  const out = exportSTL(group)
  assert.ok(out.startsWith('solid'), 'expected ASCII STL output')

  const geo2 = loader.parse(new TextEncoder().encode(out).buffer)
  assert.equal(geo2.attributes.position.count, 36)
})
