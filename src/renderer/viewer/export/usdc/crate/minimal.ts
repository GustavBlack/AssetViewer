// SPDX-License-Identifier: MIT
//
// The minimal layer USDC-1 emits: an empty Xform prim at the layer root, with
// the pseudo-root's defaultPrim metadata pointing at it. It is the degenerate
// case of the USDC-2 serializer (a scene with nothing to serialize), built
// through the same LayerBuilder so the two can never drift.
//
// metersPerUnit and upAxis are authored explicitly rather than left to USD's
// fallbacks, because OpenUSD's own stage-metadata validator
// (`usdGeomValidators:StageMetadataChecker`) flags a layer that omits them.

import { assembleCrate } from './assembler.js'
import { XFORM_TYPE_NAME } from './fields.js'
import { LayerBuilder } from './layer.js'

export const DEFAULT_PRIM_NAME = 'Root'

/** Fallback stage scale, used when the caller does not supply one. */
export const DEFAULT_METERS_PER_UNIT = 1

/** Fallback stage orientation: the exported three.js scene is Y-up. */
export const DEFAULT_UP_AXIS = 'Y'

/** Coerces a caller-supplied name into a valid USD prim name. */
export function sanitizePrimName(name: string | undefined, fallback = DEFAULT_PRIM_NAME): string {
  if (name === undefined) return fallback
  const cleaned = name
    .trim()
    .replace(/[^A-Za-z0-9_]/g, '_')
    .replace(/^[0-9]/, '_$&')
  return /[A-Za-z0-9]/.test(cleaned) ? cleaned : fallback
}

export interface MinimalCrateOptions {
  /** Name of the root prim and of the layer's defaultPrim. */
  readonly primName: string
  /** Authored as layer metadata. */
  readonly metersPerUnit: number
  /** Authored as layer metadata ("Y" or "Z"). */
  readonly upAxis: string
}

/** Builds a crate holding one empty Xform prim at the layer root. */
export function buildMinimalCrate(options: MinimalCrateOptions): ArrayBuffer {
  const layer = new LayerBuilder()
  layer.addStageMetadata([
    { name: 'defaultPrim', value: { kind: 'token', token: options.primName } },
    { name: 'metersPerUnit', value: { kind: 'double', value: options.metersPerUnit } },
    { name: 'upAxis', value: { kind: 'token', token: options.upAxis } },
  ])
  layer.addPrim(`/${options.primName}`, XFORM_TYPE_NAME)
  return assembleCrate(layer.build())
}
