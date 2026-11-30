// GLB / glTF loader — first-class format path with full compression support:
//   Draco (wasm in /public/draco), Meshopt (self-contained JS decoder), and
//   KTX2 / BasisU textures (transcoder in /public/basis).
import * as THREE from 'three'
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js'
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js'
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { MODEL_ASSET_BASE } from '../pathUtils'
import type { LoaderDefinition } from './loaderRegistry'

/**
 * Build a GLTFLoader with every decoder wired. KTX2 requires a renderer for
 * `detectSupport` (must be called after the WebGL context exists); pass the
 * renderer to enable compressed-texture support.
 */
export function buildGltfLoader(
  manager: THREE.LoadingManager,
  renderer?: THREE.WebGLRenderer
): GLTFLoader {
  const loader = new GLTFLoader(manager)

  // Draco geometry compression — decoder wasm ships in /public/draco.
  const draco = new DRACOLoader(manager)
  draco.setDecoderPath('/draco/gltf/')
  loader.setDRACOLoader(draco)

  // Meshopt geometry compression — self-contained JS decoder (wasm embedded).
  loader.setMeshoptDecoder(MeshoptDecoder)

  // KTX2 / BasisU compressed textures — transcoder ships in /public/basis.
  if (renderer) {
    const ktx2 = new KTX2Loader(manager)
    ktx2.setTranscoderPath('/basis/')
    ktx2.detectSupport(renderer)
    loader.setKTX2Loader(ktx2)
  }

  return loader
}

function toScene(gltf: GLTF): THREE.Group {
  return gltf.scene || (gltf.scenes && gltf.scenes[0]) || new THREE.Group()
}

export const gltfLoader: LoaderDefinition = {
  id: 'gltf',
  extensions: ['glb', 'gltf'],
  kind: 'scene',
  async load(sourcePath, ext, deps) {
    const loader = buildGltfLoader(deps.manager, deps.renderer)
    let gltf: GLTF
    if (ext === 'glb') {
      const arrayBuffer = await deps.readSourceBuffer(sourcePath)
      gltf = await loader.parseAsync(arrayBuffer, MODEL_ASSET_BASE)
    } else {
      // 0.3.3: text .gltf goes through readSourceBuffer + loader.parse, not
      // loader.load. Reasons:
      //  - GLTFLoader's JSON branch does strict JSON.parse and a leading
      //    UTF-8 BOM (common after editing on Windows) breaks it — parse on
      //    the BOM-stripped text below.
      //  - model:// URL loading of sibling files can hit relative-path/CORS
      //    quirks; same-origin file bytes avoid them entirely.
      // Resource URIs inside the JSON stay relative and resolve against
      // MODEL_ASSET_BASE via the LoadingManager, same as before.
      const arrayBuffer = await deps.readSourceBuffer(sourcePath)
      const bytes = new Uint8Array(arrayBuffer)
      const bomLen = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0
      const jsonText = new TextDecoder('utf-8').decode(bytes.subarray(bomLen))
      try {
        gltf = await loader.parseAsync(jsonText, MODEL_ASSET_BASE)
      } catch (err) {
        // 0.3.3: sidecar failures (missing .bin / texture) surface with the
        // missing resource named instead of a bare decode error.
        const message = err instanceof Error ? err.message : String(err)
        const resource = message.match(/model:\/\/\S+|[\w./\\-]+\.(?:bin|png|jpg|jpeg|ktx2|webp|dds)/i)
        if (resource) {
          throw new Error(
            `glTF sidecar failed to load: ${resource[0]} — open the file with all of its resources in the same folder. Original error: ${message}`
          )
        }
        throw err
      }
    }
    return {
      object: toScene(gltf),
      kind: 'scene',
      metadata: { animations: gltf.animations },
    }
  },
}
