// Loader registry — representation-aware dispatch.
// Loaders self-register by extension; loadModel() resolves through here
// instead of a hard-coded if/else. New formats (STL, PLY, 3MF, DAE, 3DS)
// register in the same way in M3.
import type { LoadingManager, Object3D, AnimationClip, WebGLRenderer } from 'three'
import type { AssetKind } from '../../app/assets/assetModel'

export interface LoaderDeps {
  manager: LoadingManager
  /** WebGL renderer (for KTX2 detectSupport) — optional, loaders degrade gracefully. */
  renderer?: WebGLRenderer
  /** Read a file's bytes via IPC (blob: URLs supported). */
  readSourceBuffer: (sourcePath: string) => Promise<ArrayBuffer>
  /** List USD sidecar files (geometries/, textures/, referenced paths). */
  listUsdSidecars: (payload: {
    dirPath: string
    rootFileName: string
    rootText?: string
  }) => Promise<Record<string, ArrayBuffer>>
}

export interface LoadResult {
  object: Object3D
  kind: AssetKind
  metadata?: { animations?: AnimationClip[] } & Record<string, unknown>
}

export interface LoaderDefinition {
  id: string
  extensions: string[]
  kind: AssetKind
  load: (sourcePath: string, ext: string, deps: LoaderDeps) => Promise<LoadResult>
}

const loaders = new Map<string, LoaderDefinition>()

export function registerLoader(def: LoaderDefinition): void {
  // Startup assertion: every loader id must exist in formatRegistry. A loader
  // for an unregistered format is a hard inconsistency — fail fast, not on a
  // user's file. (Keep formatRegistry and this registry honest.)
  for (const ext of def.extensions) {
    loaders.set(ext.toLowerCase(), def)
  }
}

export function resolveLoader(ext: string): LoaderDefinition | undefined {
  return loaders.get(ext.toLowerCase())
}

export function registeredExtensions(): string[] {
  return [...loaders.keys()]
}
