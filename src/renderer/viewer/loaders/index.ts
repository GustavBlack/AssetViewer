// Explicit loader registration — importing this module alone is NOT enough:
// Vite/Rollup tree-shakes side-effect-only imports. Call registerAllLoaders()
// at startup (ViewerApp constructor) to guarantee every built-in loader is in
// the registry.
import { registerLoader } from './loaderRegistry'
import { gltfLoader } from './gltf'
import { fbxLoader } from './fbx'
import { objLoader } from './obj'
import { usdLoader } from './usd'
import { plyLoader } from './ply'
import { stlLoader } from './stl'
import { three3mfLoader } from './three3mf'
import { colladaLoader } from './collada'
import { tdsLoader } from './tds'
import { splatLoader } from './splat'
import { rhino3dmLoader } from './rhino3dm'
import { lasLoader } from './las'
import { stepLoader, igesLoader } from './cad'
import { ifcLoader } from './ifc'
import { dxfLoader, vrmlLoader, vtkLoader, amfLoader, offLoader } from './niche'

export function registerAllLoaders(): void {
  registerLoader(gltfLoader)
  registerLoader(fbxLoader)
  registerLoader(objLoader)
  registerLoader(usdLoader)
  registerLoader(plyLoader)
  registerLoader(stlLoader)
  registerLoader(three3mfLoader)
  registerLoader(colladaLoader)
  registerLoader(tdsLoader)
  registerLoader(splatLoader)
  registerLoader(rhino3dmLoader)
  registerLoader(lasLoader)
  registerLoader(stepLoader)
  registerLoader(igesLoader)
  registerLoader(ifcLoader)
  registerLoader(dxfLoader)
  registerLoader(vrmlLoader)
  registerLoader(vtkLoader)
  registerLoader(amfLoader)
  registerLoader(offLoader)
}

export { registerLoader, resolveLoader, registeredExtensions } from './loaderRegistry'
export type { LoaderDefinition, LoaderDeps, LoadResult } from './loaderRegistry'
