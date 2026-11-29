// Test-only DOM shim: three's FBXLoader touches window.URL.createObjectURL and
// TextureLoader.load when binding embedded textures. Node has neither — this
// module installs minimal fakes at import time. FBX-3 / QAX-1 use it.
//
// The fake TextureLoader.load returns a real THREE.Texture whose image is the
// shim canvas — enough for material.map !== undefined assertions. No real
// decoding happens (the embedded bytes are already PNG; pixel checks are
// Blender's job in QAX-1).

let installed = false

/** Minimal 1×4 PNG — a valid image payload for the fake canvas/toBlob. */
const SHIM_PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00,
  0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
  0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
])

/**
 * One fake canvas serving three consumers:
 *   - ImageLoader (via createElementNS): event-listener image whose src fires load
 *   - textureToPngBytes (via createElement): 2d context + toBlob → shim PNG
 */
function makeFakeCanvas(): Record<string, unknown> {
  const listeners: Record<string, ((this: unknown) => void)[]> = {}
  const element: Record<string, unknown> = {
    width: 4,
    height: 4,
    addEventListener(type: string, listener: (this: unknown) => void) {
      listeners[type] ??= []
      listeners[type].push(listener)
    },
    removeEventListener(type: string, listener: (this: unknown) => void) {
      listeners[type] = (listeners[type] ?? []).filter((entry) => entry !== listener)
    },
    set src(_url: string) {
      queueMicrotask(() => {
        // The DOM calls a load listener with the element as `this`, and three's
        // ImageLoader reads `this` as the decoded image (`onLoad( this )`).
        for (const listener of listeners['load'] ?? []) listener.call(element)
      })
    },
    getContext(kind: string) {
      if (kind !== '2d') return null
      return {
        drawImage: () => { /* no-op */ },
      }
    },
    toBlob(resolve: (blob: unknown) => void, _type?: string) {
      queueMicrotask(() => {
        resolve({
          type: 'image/png',
          arrayBuffer: async () => SHIM_PNG.slice().buffer,
        })
      })
    },
  }
  return element
}

export function installDomShim(): void {
  if (installed) return
  installed = true

  const globalAny = globalThis as unknown as {
    window?: Record<string, unknown>
    document?: Record<string, unknown>
  }

  if (!globalAny.document) {
    globalAny.document = {
      createElement(_tag: string) {
        return makeFakeCanvas()
      },
      createElementNS(_ns: string, _tag: string) {
        return makeFakeCanvas()
      },
    } as unknown as Record<string, unknown>
  }

  if (!globalAny.window) globalAny.window = globalAny as unknown as Record<string, unknown>

  const windowAny = globalAny.window as Record<string, unknown>
  if (!windowAny.URL) {
    let blobUrlCounter = 0
    windowAny.URL = {
      createObjectURL(blob: { size?: number }) {
        blobUrlCounter++
        return `blob:shim/${blobUrlCounter}-${blob?.size ?? 0}`
      },
      revokeObjectURL() { /* no-op */ },
    }
  }
  if (!windowAny.Blob) {
    windowAny.Blob = class {
      parts: unknown[]
      type: string
      constructor(parts: unknown[], options?: { type?: string }) {
        this.parts = parts
        this.type = options?.type ?? ''
      }
      get size(): number {
        let n = 0
        for (const part of this.parts) {
          if (part instanceof Uint8Array) n += part.length
          else if (typeof part === 'string') n += part.length
        }
        return n
      }
    }
  }
}

installDomShim()
