// 3MF loader — print-oriented mesh format (zip container + XML model).
import * as THREE from 'three'
import { ThreeMFLoader } from 'three/addons/loaders/3MFLoader.js'
import type { LoaderDefinition } from './loaderRegistry'

export const three3mfLoader: LoaderDefinition = {
  id: '3mf',
  extensions: ['3mf'],
  kind: 'mesh',
  async load(sourcePath, _ext, deps) {
    const arrayBuffer = await deps.readSourceBuffer(sourcePath)
    // ThreeMFLoader.parse uses DOMParser internally (browser-only) — it is
    // exercised at runtime; re-export to GLB remains the recommended path.
    const object = new ThreeMFLoader(deps.manager).parse(arrayBuffer)
    return { object, kind: 'mesh' }
  },
}
