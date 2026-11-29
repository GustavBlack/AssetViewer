// STL loader — geometry-only format (ASCII + binary auto-detected).
import * as THREE from 'three'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import type { LoaderDefinition } from './loaderRegistry'

export const stlLoader: LoaderDefinition = {
  id: 'stl',
  extensions: ['stl'],
  kind: 'mesh',
  async load(sourcePath, _ext, deps) {
    const arrayBuffer = await deps.readSourceBuffer(sourcePath)
    const geometry = new STLLoader(deps.manager).parse(arrayBuffer)

    // STL carries no materials, UVs, or colors — use a neutral PBR material.
    const material = new THREE.MeshStandardMaterial({
      color: 0x9aa3b2,
      roughness: 0.7,
      metalness: 0.1,
    })

    const group = new THREE.Group()
    group.add(new THREE.Mesh(geometry, material))
    return { object: group, kind: 'mesh' }
  },
}
