// Legacy 3DS loader — best-effort import (not 3ds Max .max).
import * as THREE from 'three'
import { TDSLoader } from 'three/addons/loaders/TDSLoader.js'
import { MODEL_ASSET_BASE } from '../pathUtils'
import type { LoaderDefinition } from './loaderRegistry'

export const tdsLoader: LoaderDefinition = {
  id: '3ds',
  extensions: ['3ds'],
  kind: 'mesh',
  async load(sourcePath, _ext, deps) {
    const arrayBuffer = await deps.readSourceBuffer(sourcePath)
    // parse(arraybuffer, path) — path resolves texture references via model://.
    // Best-effort: no fidelity guarantee for complex or old files.
    const object = new TDSLoader(deps.manager).parse(arrayBuffer, MODEL_ASSET_BASE)
    return { object, kind: 'mesh' }
  },
}
