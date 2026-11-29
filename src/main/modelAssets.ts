import { protocol, net } from 'electron'
import * as path from 'path'
import * as fs from 'fs'
import { pathToFileURL } from 'url'

const MODEL_SCHEME = 'model'

let modelRoot: string | null = null

/** Directory containing the currently opened model and its sidecar files. */
export function setModelAssetRoot(root: string | null): void {
  modelRoot = root ? path.resolve(root) : null
}

export function getModelAssetRoot(): string | null {
  return modelRoot
}

/**
 * Serve files from the active model directory only.
 * model://asset/texture.png → <modelRoot>/texture.png
 *
 * Uses `protocol.handle()` + `net.fetch` so Three.js loaders (which fetch via
 * the Fetch API) can read binary sidecars (textures, .bin, .mtl). The legacy
 * `registerFileProtocol` handler cannot serve the Fetch API.
 *
 * Note: the `model://` scheme's privileged registration lives in
 * `registerPrivilegedScheme()` (protocol.ts) alongside `assetviewer://`, because
 * `protocol.registerSchemesAsPrivileged` is NOT additive across calls.
 */
export function registerModelAssetProtocol(): void {
  protocol.handle(MODEL_SCHEME, (request) => {
    if (!modelRoot) {
      return new Response('Not Found', { status: 404 })
    }

    let pathname: string
    try {
      pathname = new URL(request.url).pathname
    } catch {
      return new Response('Bad Request', { status: 400 })
    }

    let rel = decodeURIComponent(pathname).replace(/^\/+/, '')
    // Strip optional virtual host segment (model://asset/foo.png)
    if (rel.startsWith('asset/')) {
      rel = rel.slice('asset/'.length)
    }

    const targetPath = path.normalize(path.join(modelRoot, rel))
    if (targetPath !== modelRoot && !targetPath.startsWith(modelRoot + path.sep)) {
      return new Response('Forbidden', { status: 403 })
    }

    try {
      if (!fs.statSync(targetPath).isFile()) {
        return new Response('Not Found', { status: 404 })
      }
    } catch {
      return new Response('Not Found', { status: 404 })
    }

    return net.fetch(pathToFileURL(targetPath).toString())
  })
}

