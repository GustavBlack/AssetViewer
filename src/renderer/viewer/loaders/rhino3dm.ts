// Rhino 3DM loader (Phase R) — rhino3dm WASM ships inside three r170
// (examples/jsm/libs/rhino3dm), staged in /public/rhino3dm for runtime fetch.
// Zero new npm dependencies.
import * as THREE from 'three'
import { Rhino3dmLoader } from 'three/addons/loaders/3DMLoader.js'
import type { LoaderDefinition } from './loaderRegistry'

export const rhino3dmLoader: LoaderDefinition = {
  id: 'rhino-3dm',
  extensions: ['3dm'],
  kind: 'cad',
  async load(sourcePath, _ext, deps) {
    const buffer = await deps.readSourceBuffer(sourcePath)
    const loader = new Rhino3dmLoader(deps.manager)
    loader.setLibraryPath('/rhino3dm/')
    const object = await new Promise<THREE.Group>((resolve, reject) => {
      loader.parse(buffer, resolve, reject)
    })
    return {
      object,
      kind: 'cad',
      metadata: {
        tessellatedFromCad: true,
        sourceFormat: '3dm',
      },
    }
  },
}
