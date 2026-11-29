// FBX loader — compatibility import. Sidecar textures resolve via model://.
import * as THREE from 'three'
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js'
import { MODEL_ASSET_BASE } from '../pathUtils'
import type { LoaderDefinition } from './loaderRegistry'

export const fbxLoader: LoaderDefinition = {
  id: 'fbx',
  extensions: ['fbx'],
  kind: 'mesh',
  async load(sourcePath, _ext, deps) {
    const arrayBuffer = await deps.readSourceBuffer(sourcePath)
    // FBXLoader exposes parse(), not parseAsync().
    const object = new FBXLoader(deps.manager).parse(arrayBuffer, MODEL_ASSET_BASE)
    // 0.5.0: FBXLoader hangs the file's animation stacks on the returned
    // group; hand them to the viewer like the glTF path does.
    const animations: THREE.AnimationClip[] = object.animations ?? []
    return { object, kind: 'mesh', metadata: animations.length > 0 ? { animations } : undefined }
  },
}
