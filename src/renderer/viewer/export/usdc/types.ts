// SPDX-License-Identifier: MIT
// USDC exporter contract (EXP-0). Folder is self-contained on purpose (no
// imports from the fbx addon) so each addon lifts independently.
import type * as THREE from 'three'

/** A texture the app has resolved to bytes plus a sanitized file name. */
export interface ResolvedTexture {
  name: string
  bytes: Uint8Array
}

/** Injected by the app (EXP-1 collectTextureExports) so the addon never imports app code. */
export type ResolveTexture = (texture: THREE.Texture) => ResolvedTexture | undefined

export interface USDCExportOptions {
  /** Stage metersPerUnit. Default 1 (meters) — Decision 4 as amended 2026-10-09. */
  metersPerUnit?: number
  /** Stage upAxis. Default 'Y' (the exported three.js scene is Y-up). */
  upAxis?: string
  /** Name of the defaultPrim. Defaults to the sanitized root object name. */
  defaultPrimName?: string
  /** Non-fatal drop reports. */
  onWarning?: (message: string) => void
  resolveTexture?: ResolveTexture
}
