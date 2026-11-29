// Collada (DAE) loader — best-effort legacy scene import.
import * as THREE from 'three'
import { ColladaLoader, type Collada } from 'three/addons/loaders/ColladaLoader.js'
import { MODEL_ASSET_BASE } from '../pathUtils'
import type { LoaderDefinition } from './loaderRegistry'

export const colladaLoader: LoaderDefinition = {
  id: 'dae',
  extensions: ['dae'],
  kind: 'scene',
  async load(sourcePath, _ext, deps) {
    const arrayBuffer = await deps.readSourceBuffer(sourcePath)
    const text = new TextDecoder().decode(arrayBuffer)
    // parse(text, path) — path resolves relative texture references via model://.
    // Uses DOMParser internally (browser-only); exercised at runtime.
    const result = new ColladaLoader(deps.manager).parse(text, MODEL_ASSET_BASE)
    const animations = (result as Collada & { animations?: THREE.AnimationClip[] }).animations
    return {
      object: result.scene,
      kind: 'scene',
      metadata: { animations },
    }
  },
}
