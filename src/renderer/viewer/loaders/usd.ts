// USD / USDA / USDC / USDZ loader.
// Text-layer files and text-root USDZ packages go through three's USDLoader
// (ASCII USD parser; USDZLoader is a deprecated alias since r179). Binary crate layers — plain .usdc files and USDZ
// packages whose root layer is crate (the convention of proprietary pipelines
// per AOUSD spec 16.4.1.2 "first ZIP entry is the root layer") — route to the
// vendored three.js USDCParser + USDComposer (see loaders/usd/VENDORED-FROM
// headers; upstream PR #32704).
import * as THREE from 'three'
import { USDLoader as ThreeUSDLoader } from 'three/addons/loaders/USDLoader.js'
import { USDLoader as UsdcLoader } from './usd/USDLoader'
import { zipSync } from 'three/addons/libs/fflate.module.js'
import { getBaseName, getDirName } from '../pathUtils'
import { LoadError } from '../../app/formats/loadErrors'
import type { LoaderDefinition } from './loaderRegistry'

const CRATE_MAGIC = [0x50, 0x58, 0x52, 0x2d, 0x55, 0x53, 0x44, 0x43] // PXR-USDC

function isUsdcCrate(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 8) return false
  const header = new Uint8Array(buffer, 0, 8)
  return CRATE_MAGIC.every((value, index) => header[index] === value)
}

function isZipArchive(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 2) return false
  const sig = new Uint8Array(buffer, 0, 2)
  return sig[0] === 0x50 && sig[1] === 0x4b
}

/**
 * Detects whether the FIRST entry in a zip (the USDZ root layer, per AOUSD
 * spec 16.4.1.2) is a binary crate file. Scans local file headers only —
 * no decompression, so it is safe to run before choosing a parser.
 */
function zipRootLayerIsCrate(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 38) return false
  const view = new DataView(buffer)
  const bytes = new Uint8Array(buffer)
  if (view.getUint32(0, true) !== 0x04034b50) return false // not PK\x03\x04
  const nameLen = view.getUint16(26, true)
  const extraLen = view.getUint16(28, true)
  const dataStart = 30 + nameLen + extraLen
  if (dataStart + 8 > bytes.length) return false
  return CRATE_MAGIC.every((value, index) => bytes[dataStart + index] === value)
}

function parseWithComposer(arrayBuffer: ArrayBuffer): THREE.Object3D {
  try {
    const loader = new UsdcLoader()
    const object = loader.parse(arrayBuffer)
    if (!object) {
      throw new LoadError('decode-failed', 'The USDC crate file could not be parsed.')
    }
    return object
  } catch (err) {
    if (err instanceof LoadError) throw err
    throw new LoadError(
      'decode-failed',
      'The USDC crate file could not be parsed.',
      err instanceof Error ? err.message : String(err)
    )
  }
}

export const usdLoader: LoaderDefinition = {
  id: 'usd',
  extensions: ['usd', 'usda', 'usdc', 'usdz'],
  kind: 'scene',
  async load(sourcePath, ext, deps) {
    const arrayBuffer = await deps.readSourceBuffer(sourcePath)

    // Binary crate: plain .usdc (or a .usd that is really a crate).
    if (isUsdcCrate(arrayBuffer)) {
      return { object: parseWithComposer(arrayBuffer), kind: 'scene' }
    }

    let object: THREE.Object3D
    if (ext === 'usdz' || isZipArchive(arrayBuffer)) {
      if (zipRootLayerIsCrate(arrayBuffer)) {
        // Crate-root USDZ: the vendored loader's zip branch decompresses the
        // package and resolves textures from it.
        return { object: parseWithComposer(arrayBuffer), kind: 'scene' }
      }
      try {
        object = new ThreeUSDLoader(deps.manager).parse(arrayBuffer)
      } catch (err) {
        // Some writers deflate the crate layer inside the zip, so the header
        // scan above cannot see the magic. three's USDLoader has a distinct
        // error for crate layers it cannot parse — fall back to the composer.
        if (err instanceof Error && /crate/i.test(err.message)) {
          return { object: parseWithComposer(arrayBuffer), kind: 'scene' }
        }
        throw new LoadError(
          'decode-failed',
          'The USDZ file could not be parsed.',
          err instanceof Error ? err.message : undefined
        )
      }
    } else {
      const baseName = getBaseName(sourcePath)
      const ordered: Record<string, Uint8Array> = {
        [baseName]: new Uint8Array(arrayBuffer),
      }

      if (!sourcePath.startsWith('blob:')) {
        const dir = getDirName(sourcePath)
        const rootText = new TextDecoder().decode(arrayBuffer)
        const siblings = await deps.listUsdSidecars({
          dirPath: dir,
          rootFileName: baseName,
          rootText,
        })

        for (const [relPath, buf] of Object.entries(siblings)) {
          const normalized = relPath.replace(/\\/g, '/')
          if (normalized === baseName) continue
          ordered[normalized] = new Uint8Array(buf)
        }
      }

      const zip = zipSync(ordered)
      try {
        object = new ThreeUSDLoader(deps.manager).parse(zip.buffer)
      } catch (err) {
        throw new LoadError(
          'decode-failed',
          'The USD file could not be parsed.',
          err instanceof Error ? err.message : undefined
        )
      }
    }

    return { object, kind: 'scene' }
  },
}
