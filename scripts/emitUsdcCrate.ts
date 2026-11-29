// Emits the USDC crate the USDC writer produces, so out-of-process tools can
// inspect it — scripts/validateUsdCore.py runs the OpenUSD oracle on the result.
//
//   npx tsx scripts/emitUsdcCrate.ts --out build/usdc-crate.usdc [--prim Name] [--meters-per-unit X]
//   npx tsx scripts/emitUsdcCrate.ts --scene --out build/usdc-scene.usdc
//
// `--scene` exports the USDC-2 smoke scene: a parented, rotated, scaled cube
// with an rgba vertex-colored child, a UsdPreviewSurface material with a base
// color texture and a normal map, and a second (untextured) material.

import * as fs from 'fs'
import * as path from 'path'
import * as THREE from 'three'
import { USDCExporter } from '../src/renderer/viewer/export/usdc/USDCExporter.js'

interface EmitOptions {
  out: string
  prim?: string
  metersPerUnit?: number
  scene: boolean
}

/** A 1×1 opaque PNG, so the emitted crate references real texture bytes. */
const TINY_PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00,
  0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
  0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
])

function parseArgs(argv: string[]): EmitOptions {
  const options: EmitOptions = { out: path.join('build', 'usdc-crate.usdc'), scene: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--out' && argv[i + 1]) options.out = argv[++i]
    else if (arg === '--prim' && argv[i + 1]) options.prim = argv[++i]
    else if (arg === '--meters-per-unit' && argv[i + 1]) options.metersPerUnit = Number(argv[++i])
    else if (arg === '--scene') options.scene = true
    else throw new Error(`unrecognised argument: ${arg}`)
  }
  if (options.metersPerUnit !== undefined && !Number.isFinite(options.metersPerUnit)) {
    throw new Error('--meters-per-unit expects a number')
  }
  return options
}

/** Parented cube + vertex-colored child + two materials, one textured. */
function buildScene(): THREE.Object3D {
  const scene = new THREE.Group()
  scene.name = 'Scene'

  const parent = new THREE.Group()
  parent.name = 'Parent'
  parent.position.set(0.5, 1.5, 2.5)
  parent.rotation.y = Math.PI / 4
  parent.scale.setScalar(2)
  scene.add(parent)

  const texture = new THREE.Texture()
  texture.name = 'wood'
  texture.image = { width: 4, height: 4 }
  texture.flipY = false

  const material = new THREE.MeshStandardMaterial({
    name: 'Steel',
    color: 0xcc8844,
    roughness: 0.4,
    metalness: 0.2,
  })
  material.map = texture

  const cube = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material)
  cube.name = 'Cube'
  cube.position.set(0, 0.5, 0)
  parent.add(cube)

  const triangle = new THREE.BufferGeometry()
  triangle.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3),
  )
  triangle.setAttribute(
    'color',
    new THREE.BufferAttribute(
      new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0.5, 0.5, 0.5]),
      4,
    ),
  )
  const colored = new THREE.Mesh(triangle, new THREE.MeshStandardMaterial({ name: 'Paint' }))
  colored.name = 'Triangle'
  scene.add(colored)

  // Multi-material mesh → one GeomSubset per material (materialBind partition).
  const quad = new THREE.PlaneGeometry(1, 1)
  quad.clearGroups()
  quad.addGroup(0, 3, 0)
  quad.addGroup(3, 3, 1)
  const multi = new THREE.Mesh(quad, [
    new THREE.MeshStandardMaterial({ name: 'Slate', roughness: 0.9 }),
    new THREE.MeshStandardMaterial({ name: 'Copper', metalness: 0.9, roughness: 0.2 }),
  ])
  multi.name = 'Panel'
  multi.position.set(2, 0, 0)
  scene.add(multi)

  return scene
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2))
  const object = options.scene ? buildScene() : new THREE.Group()
  const crate = await new USDCExporter().parseAsync(object, {
    defaultPrimName: options.prim,
    metersPerUnit: options.metersPerUnit,
    resolveTexture: (texture) => ({ name: `${texture.name || 'texture'}.png`, bytes: TINY_PNG }),
    onWarning: (message) => console.warn(`warning: ${message}`),
  })
  const out = path.resolve(options.out)
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, Buffer.from(crate))
  if (options.scene) {
    // Package layout: crates reference textures externally, so the sidecar sits
    // next to the layer — exactly what the app writes in package mode and what
    // OpenUSD's MissingReferenceValidator resolves against.
    fs.mkdirSync(path.join(path.dirname(out), 'textures'), { recursive: true })
    fs.writeFileSync(path.join(path.dirname(out), 'textures', 'wood.png'), TINY_PNG)
  }
  console.log(`wrote ${out} (${crate.byteLength} bytes)`)
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
