// LAS/LAZ loader — @loaders.gl/las (laz-perf wasm, lazy-fetched).
// Supports LAS v1.0–v1.3; v1.4 files are rejected gracefully with
// 'feature-unsupported' (owner decision 2026-08-31 — documented in the
// 0.3.0 changelog known-limitations).
import { parse } from '@loaders.gl/core'
import { LASLoader } from '@loaders.gl/las'
import * as THREE from 'three'
import type { LoaderDefinition } from './loaderRegistry'
import { LoadError } from '../../app/formats/loadErrors'

/** LAS header: 'LASF' signature at offset 0; version is ASCII major at 24,
 * minor at 25 (per LAS spec — e.g. '1' '.'-less '2' => '1.2'). */
export function readLasVersion(header: ArrayBuffer): string {
  if (header.byteLength < 26) return 'unknown'
  const view = new DataView(header)
  const major = String.fromCharCode(view.getUint8(24))
  const minor = String.fromCharCode(view.getUint8(25))
  return `${major}.${minor}`
}

function isLasV14(version: string): boolean {
  return version === '1.4'
}

export interface LasLoadOptions {
  /** Active crop filters — applied before first render (M4 point-cloud UX). */
  classificationFilter?: Set<number>
  elevationRange?: { min: number; max: number } | null
}

/**
 * Build a THREE.Points geometry from a loaders.gl LAS table, applying
 * classification/elevation filters. Positions are Y-up converted by the
 * caller (ViewerApp auto-orients the scene).
 */
export function lasTableToPoints(
  table: {
    schema: { fields: { name: string }[] }
    data: Record<string, { value: ArrayLike<number> }>
  },
  options: LasLoadOptions = {}
): THREE.Points {
  const positions = table.data.Position?.value as Float64Array | undefined
  if (!positions) {
    throw new LoadError('decode-failed', 'LAS file has no position data.')
  }
  const pointCount = positions.length / 3
  const classification = table.data.Classification?.value as Uint8Array | undefined
  const intensity = table.data.Intensity?.value as Uint16Array | undefined

  const keep = new Uint8Array(pointCount).fill(1)
  let kept = 0
  for (let i = 0; i < pointCount; i++) {
    if (
      options.classificationFilter &&
      classification &&
      !options.classificationFilter.has(classification[i])
    ) {
      keep[i] = 0
      continue
    }
    if (options.elevationRange) {
      const z = positions[i * 3 + 2]
      if (z < options.elevationRange.min || z > options.elevationRange.max) {
        keep[i] = 0
        continue
      }
    }
    kept++
  }

  const filteredPos = new Float32Array(kept * 3)
  const filteredColor = new Float32Array(kept * 3)
  let hasColor = false
  let w = 0
  for (let i = 0; i < pointCount; i++) {
    if (!keep[i]) continue
    filteredPos[w * 3] = positions[i * 3]
    filteredPos[w * 3 + 1] = positions[i * 3 + 1]
    filteredPos[w * 3 + 2] = positions[i * 3 + 2]
    // Intensity → grayscale ramp (0..65535 → 0..1)
    if (intensity) {
      filteredColor[w * 3] = filteredColor[w * 3 + 1] = filteredColor[w * 3 + 2] =
        intensity[i] / 65535
      hasColor = true
    }
    w++
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(filteredPos, 3))
  if (hasColor) {
    geometry.setAttribute('color', new THREE.BufferAttribute(filteredColor, 3))
  }
  return new THREE.Points(
    geometry,
    new THREE.PointsMaterial({ size: 2, sizeAttenuation: true, vertexColors: hasColor })
  )
}

export const lasLoader: LoaderDefinition = {
  id: 'las',
  extensions: ['las', 'laz'],
  kind: 'point-cloud',
  async load(sourcePath, _ext, deps) {
    const arrayBuffer = await deps.readSourceBuffer(sourcePath)

    // Header check BEFORE the wasm engine: LAS v1.4 is unsupported by
    // laz-perf; fail fast with a structured, actionable error.
    const version = readLasVersion(arrayBuffer)
    if (isLasV14(version)) {
      throw new LoadError(
        'feature-unsupported',
        `This LAS file uses point format v${version}, which is not supported ` +
          'in AssetViewer 0.3.0 (LAS v1.0–v1.3 supported). Re-export as v1.3.',
        'las-v1.4'
      )
    }

    let data: Awaited<ReturnType<typeof parse>>
    try {
      data = await parse(arrayBuffer, LASLoader, {
        las: { shape: 'mesh' },
      }) as typeof data
    } catch (err) {
      throw new LoadError(
        'decode-failed',
        'The LAS/LAZ file could not be parsed.',
        err instanceof Error ? err.message : undefined
      )
    }

    const table = data.data as unknown as {
      schema: { fields: { name: string }[] }
      data: Record<string, { value: ArrayLike<number> }>
    }
    const points = lasTableToPoints(table)
    const group = new THREE.Group()
    group.add(points)
    return { object: group, kind: 'point-cloud' }
  },
}
