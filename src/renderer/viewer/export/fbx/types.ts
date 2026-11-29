// SPDX-License-Identifier: MIT
// FBX exporter contract (EXP-0). The addon folder is liftable: imports are
// restricted to `three`, `three/addons/**` and this folder (pinned by
// tests/addonBoundary.test.ts), and app capabilities are injected.
import type * as THREE from 'three'

/** A texture the app has resolved to bytes plus a sanitized file name. */
export interface ResolvedTexture {
  name: string
  bytes: Uint8Array
}

/** Injected by the app (EXP-1 collectTextureExports) so the addon never imports app code. */
export type ResolveTexture = (texture: THREE.Texture) => ResolvedTexture | undefined

export interface FBXExportOptions {
  /** true (default when omitted): embed texture bytes in Video nodes → single .fbx. */
  embedTextures?: boolean
  /** FBX UnitScaleFactor (1.0 = cm). Default passthrough — Decision 4 as amended. */
  unitScale?: number
  /** Non-fatal drop reports (KTX2 textures, unused UV sets, …). */
  onWarning?: (message: string) => void
  resolveTexture?: ResolveTexture
}
