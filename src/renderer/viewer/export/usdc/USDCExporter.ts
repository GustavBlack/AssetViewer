// SPDX-License-Identifier: MIT
//
// USDCExporter — first-party USDC crate (0.7.0) writer, written addon-style
// (parseAsync(object, options) → ArrayBuffer, mirroring three's
// GLTFExporter/USDZExporter). The readable in-tree decoder spec is the vendored
// USDCParser (three r185 snapshot, upstream PR #32704, MIT); the strict oracle
// is OpenUSD via usd-core (dev-only). Implemented from public format
// documentation — no OpenUSD, GPL or SDK code.
//
// USDC-1 wrote the container (one empty Xform prim); USDC-2 serializes the
// scene graph: Xform/Mesh prims, geometry attributes, UsdPreviewSurface
// materials with UsdUVTexture references, and the MaterialBindingAPI bindings.
import type * as THREE from 'three'
import { serializeScene } from './sceneSerializer.js'
import type { USDCExportOptions } from './types'

export class USDCExporter {
  async parseAsync(object: THREE.Object3D, options: USDCExportOptions = {}): Promise<ArrayBuffer> {
    return serializeScene(object, options)
  }
}
