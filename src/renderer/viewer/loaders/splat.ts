// Gaussian splat loader — .splat files (headerless binary, 32 bytes/splat)
// and Gaussian-splat PLY files (routed here by plyClassify via ply.ts).
// Rendering uses @mkkellogg/gaussian-splats-3d's SplatMesh mounted into our
// scene, so orbit controls / env / screenshots keep working.

import * as THREE from 'three'
import { LoadError } from '../../app/formats/loadErrors'
import { splatBoundsFromRecords, type SplatBounds } from '../sceneBounds'
import type { LoaderDefinition } from './loaderRegistry'

/** Headerless .splat: exactly 32 bytes per splat (pos 12 + scale 12 + color 4 + rot 4). */
export const SPLAT_RECORD_BYTES = 32

/** Parsed splat payload handed to the renderer. */
export interface SplatData {
  kind: 'gaussian-splat'
  /** Raw .splat record bytes (32/splat) or converted PLY splat data. */
  buffer: ArrayBuffer
  splatCount: number
  sourceFormat: 'splat' | 'ply'
  /**
   * NAV-0: data-space bounds computed at parse time (percentile-clipped,
   * padded). The viewer transforms them into world space via the shared π
   * flip + orientation pivot — see sceneBounds.ts. Absent on pre-NAV-0
   * payloads; consumers fall back to a model-box-only fit.
   */
  bounds?: SplatBounds
}

/** Splat count from file size — used by the gate for pre-parse budgets. */
export function splatCountFromFileSize(fileBytes: number): number {
  return Math.floor(fileBytes / SPLAT_RECORD_BYTES)
}

/** Validate a .splat payload's internal consistency. */
export function validateSplatBuffer(buffer: ArrayBuffer): number {
  const byteLength = buffer.byteLength
  if (byteLength < SPLAT_RECORD_BYTES) {
    throw new LoadError('decode-failed', 'Splat file is too small to contain any splat.')
  }
  if (byteLength % SPLAT_RECORD_BYTES !== 0) {
    // Truncated final record — tolerate the remainder but warn via count.
    console.warn(`[splat] file size ${byteLength} is not a multiple of ${SPLAT_RECORD_BYTES}; truncating.`)
  }
  return Math.floor(byteLength / SPLAT_RECORD_BYTES)
}

/**
 * Convert a Gaussian-splat PLY (already header-verified by plyClassify) into
 * .splat-layout records: position (3f) + scale (3f) + rgba (4B) + rot (4B).
 * Reads only the properties a .splat needs; SH coefficients are ignored.
 */
export function plyToSplatRecords(ply: {
  header: Map<string, number>
  readProperties: (index: number, out: DataView, offset: number) => void
  vertexCount: number
}): ArrayBuffer {
  const count = ply.vertexCount
  const out = new ArrayBuffer(count * SPLAT_RECORD_BYTES)
  const view = new DataView(out)
  for (let i = 0; i < count; i++) {
    ply.readProperties(i, view, i * SPLAT_RECORD_BYTES)
  }
  return out
}

export const splatLoader: LoaderDefinition = {
  id: 'splat',
  extensions: ['splat'],
  kind: 'gaussian-splat',
  async load(sourcePath, _ext, deps) {
    const buffer = await deps.readSourceBuffer(sourcePath)
    const splatCount = validateSplatBuffer(buffer)
    const bounds = splatBoundsFromRecords(buffer, SPLAT_RECORD_BYTES) ?? undefined

    // The renderer integration (ViewerApp) detects SplatData payloads and
    // mounts the splat renderer; the object here is a placeholder group that
    // carries the data via userData.
    const group = new THREE.Group()
    group.name = 'gaussian-splat'
    group.userData.splatData = {
      kind: 'gaussian-splat',
      buffer,
      splatCount,
      sourceFormat: 'splat',
      bounds,
    } satisfies SplatData
    return { object: group, kind: 'gaussian-splat' }
  },
}
