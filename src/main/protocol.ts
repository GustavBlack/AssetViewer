import { protocol, net } from 'electron'
import * as path from 'path'
import * as fs from 'fs'
import { pathToFileURL } from 'url'

const PROTOCOL = 'assetviewer'
const MODEL_SCHEME = 'model'

/**
 * Register the custom schemes as privileged. Must be called BEFORE app `ready`,
 * and ALL schemes must be listed in this single call — Electron's
 * `registerSchemesAsPrivileged` is NOT additive, so a second call for another
 * scheme would silently drop the first scheme's privileges (breaking both the
 * app shell and fetch() on it).
 *
 * This makes `assetviewer://` and `model://` behave like normal secure web
 * origins so ES module scripts, fetch(), and a `'self'` CSP all work.
 */
export function registerPrivilegedScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: PROTOCOL,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
        corsEnabled: true,
      },
    },
    {
      scheme: MODEL_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
        corsEnabled: true,
      },
    },
  ])
}

/**
 * Register the file handler for the app shell. Must be called AFTER app `ready`.
 *
 * Uses `protocol.handle()` (modern API) backed by `net.fetch` on a local file
 * URL. This returns a proper streaming `Response` that the renderer's Fetch
 * API can consume. The legacy `registerFileProtocol` handler cannot serve the
 * Fetch API for binary bodies (HDR, textures, .bin) — it fails with
 * "Fetch API cannot load ... URL scheme is not supported", which broke
 * environment-map loading.
 */
export function registerProtocol(): void {
  protocol.handle(PROTOCOL, (request) => {
    const distDir = realDir(getDistDir())
    if (!distDir) {
      return new Response('Not Found', { status: 404 })
    }

    const targetPath = resolveInside(distDir, request.url)
    if (!targetPath) {
      return new Response('Forbidden', { status: 403 })
    }

    // Resolve symlinks/junctions and re-check containment: a link inside dist
    // must not reach a file outside it.
    const realTarget = realFile(targetPath)
    if (!realTarget) {
      return new Response('Not Found', { status: 404 })
    }
    if (!isInside(distDir, realTarget)) {
      return new Response('Forbidden', { status: 403 })
    }

    return net.fetch(pathToFileURL(realTarget).toString())
  })
}

function realDir(dir: string): string | null {
  try {
    return fs.realpathSync(dir)
  } catch {
    return null
  }
}

function realFile(file: string): string | null {
  try {
    const real = fs.realpathSync(file)
    return fs.statSync(real).isFile() ? real : null
  } catch {
    return null
  }
}

function isInside(root: string, target: string): boolean {
  return target === root || target.startsWith(root + path.sep)
}

function getDistDir(): string {
  // Compiled main lives at dist-electron/main/index.js → renderer is at <root>/dist
  return path.resolve(path.join(__dirname, '..', '..', 'dist'))
}

/** Resolve a request URL to an absolute file path inside distDir, guarding against traversal. */
function resolveInside(distDir: string, requestUrl: string): string | null {
  let pathname: string
  try {
    pathname = new URL(requestUrl).pathname
  } catch {
    return null
  }

  // Serve by URL pathname so the scheme host (e.g. "app") is not treated as a
  // folder. assetviewer://app/index.html → /index.html → <dist>/index.html
  let rel = decodeURIComponent(pathname).replace(/^\/+/, '')
  if (rel === '') {
    rel = 'index.html'
  }

  const targetPath = path.normalize(path.join(distDir, rel))

  // Security: prevent path traversal outside the renderer dist directory
  if (targetPath !== distDir && !targetPath.startsWith(distDir + path.sep)) {
    return null
  }
  return targetPath
}

