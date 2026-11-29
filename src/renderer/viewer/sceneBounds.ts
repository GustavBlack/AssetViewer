// NAV-0: scene-bounds provider — pure math, no THREE/DOM imports (typecheck:addons).
//
// Gaussian splats are mounted into the scene as a DropInViewer (not a mesh),
// so `Box3.setFromObject(model)` sees nothing and camera fitting / per-load
// camera limits / Traverse speed scaling all miss them. This module computes
// data-space bounds from the raw splat records at parse time (loaders/splat.ts
// and the PLY-splat path) and provides the π-about-X flip that
// `mountSplatRenderer` applies, so the mount and the bounds can never drift.
// Consumers: `ViewerApp.getSceneBounds()` (NAV-0), Traverse speed scaling (NAV-1/2).

/** Column-major 4×4 matrix, matching `THREE.Matrix4.elements` (plain numbers). */
export type MatrixElements16 = [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number]

/** World-space splat bounds: percentile-clipped min/max corners. */
export interface SplatBounds {
  min: [number, number, number]
  max: [number, number, number]
}

/**
 * The shared π rotation about the X axis. 3DGS captures are authored
 * Y-down / Z-forward (COLMAP convention); three.js is Y-up. Defined once so
 * the splat mount (ViewerApp) and every bounds transform use the identical
 * matrix. Column-major, matches `THREE.Matrix4.elements`.
 */
export const SPLAT_FLIP_MATRIX: MatrixElements16 = [
  1, 0, 0, 0, //
  0, -1, 0, 0,
  0, 0, -1, 0,
  0, 0, 0, 1,
]

/** The same flip expressed as the `rotation.x` assignment the mount uses. */
export const SPLAT_FLIP_ANGLE = Math.PI

export interface SplatBoundsOptions {
  /** Fixed-stride sample size cap (default 200_000 splats). */
  maxSamples?: number
  /** Low percentile to clip at (default 0.5 — drops 3DGS floaters). */
  lowPercentile?: number
  /** High percentile to clip at (default 99.5). */
  highPercentile?: number
  /** Pad factor applied to the clipped span (default 1.05 = +5 %). */
  padFactor?: number
  /** Byte offset of the 3 float32 positions inside each record (default 0). */
  positionOffset?: number
  /** Number of complete records to sample (default: all in the buffer). */
  count?: number
}

const DEFAULT_MAX_SAMPLES = 200_000
const FLOAT32_COUNT = 3

/** Linear-interpolation percentile over a sorted copy (rank = p/100·(n−1)). */
function percentile(sorted: number[], p: number): number {
  const rank = (p / 100) * (sorted.length - 1)
  const lo = Math.floor(rank)
  const hi = Math.min(lo + 1, sorted.length - 1)
  const frac = rank - lo
  return sorted[lo] + (sorted[hi] - sorted[lo]) * frac
}

/**
 * Min/max of the splat positions in a fixed-stride buffer.
 *
 * A fixed-stride sample of at most `maxSamples` records is taken (uniform
 * over the file, so large captures stay cheap); per-axis 0.5th/99.5th
 * percentiles clip the 3DGS floaters that would blow up a plain min/max;
 * the clipped span is padded by 5 % so the camera can breathe. Returns
 * `null` when the buffer holds no complete record — the caller then skips
 * splat-derived bounds rather than fitting to garbage.
 */
export function splatBoundsFromRecords(
  buffer: ArrayBuffer | Uint8Array,
  stride: number = 32,
  opts: SplatBoundsOptions = {}
): SplatBounds | null {
  const count = opts.count ?? Math.floor(buffer.byteLength / stride)
  if (stride < 12 || count < 1) return null

  // Uniform fixed-stride sample: `take` records evenly spaced across the file.
  const take = Math.min(count, opts.maxSamples ?? DEFAULT_MAX_SAMPLES)
  const step = count / take
  const sample = new Float64Array(take * FLOAT32_COUNT)
  const view = new DataView(
    buffer instanceof ArrayBuffer ? buffer : buffer.buffer,
    buffer instanceof ArrayBuffer ? 0 : buffer.byteOffset,
    buffer.byteLength
  )
  for (let s = 0, i = 0; s < take; s++, i += FLOAT32_COUNT) {
    const offset = Math.floor(s * step) * stride + (opts.positionOffset ?? 0)
    sample[i] = view.getFloat32(offset, true)
    sample[i + 1] = view.getFloat32(offset + 4, true)
    sample[i + 2] = view.getFloat32(offset + 8, true)
  }

  const low = opts.lowPercentile ?? 0.5
  const high = opts.highPercentile ?? 99.5
  const pad = opts.padFactor ?? 1.05
  const clipAxis = (axis: number): [number, number] => {
    const values = Array.from({ length: take }, (_, s) => sample[s * FLOAT32_COUNT + axis])
      .sort((a, b) => a - b)
    const lo = percentile(values, low)
    const hi = percentile(values, high)
    // A 5 % pad on the clipped span gives the camera room to breathe. A
    // degenerate (all-equal) axis pads to the point itself — still finite;
    // downstream half-diagonal checks guard the zero-extent case.
    const padSpan = (hi - lo) * (pad - 1)
    return [lo - padSpan / 2, hi + padSpan / 2]
  }

  const [minX, maxX] = clipAxis(0)
  const [minY, maxY] = clipAxis(1)
  const [minZ, maxZ] = clipAxis(2)
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] }
}

/** Where the x/y/z float32 triple lives in a binary-little-endian PLY file. */
export interface PlyPositionLayout {
  /** Vertex record size in bytes. */
  stride: number
  x: number
  y: number
  z: number
  /** `element vertex N` count. */
  vertexCount: number
}

/**
 * Locate the PLY header terminator (`\nend_header`) and the start of the
 * binary data (right after its line ending). Returns `null` when no header
 * is found within the first 64 KB (not a PLY, or pathologically long).
 */
function findPlyHeader(buffer: ArrayBuffer): { headerEnd: number; dataStart: number } | null {
  const size = Math.min(buffer.byteLength, 65536)
  const bytes = new Uint8Array(buffer, 0, size)
  for (let i = 9; i + 12 <= size; i++) {
    if (
      bytes[i] === 0x0a &&
      bytes[i + 1] === 0x65 && // e
      bytes[i + 2] === 0x6e && // n
      bytes[i + 3] === 0x64 && // d
      bytes[i + 4] === 0x5f && // _
      bytes[i + 5] === 0x68 && // h
      bytes[i + 6] === 0x65 && // e
      bytes[i + 7] === 0x61 && // a
      bytes[i + 8] === 0x64 && // d
      bytes[i + 9] === 0x65 && // e
      bytes[i + 10] === 0x72 && // r
      (bytes[i + 11] === 0x0a || bytes[i + 11] === 0x0d || i + 11 === size)
    ) {
      // `end_header` occupies i+1..i+10; the line ends with \n, \r\n, or
      // EOF. The binary data starts right after that line ending.
      const term = i + 11
      const dataStart = term >= size ? term : bytes[term] === 0x0d ? term + 2 : term + 1
      return { headerEnd: i, dataStart }
    }
  }
  return null
}

/**
 * Parse the ASCII PLY header of a Gaussian-splat PLY and locate the x/y/z
 * properties of the `vertex` element. Only the binary little-endian layout
 * with 32-bit float positions is supported (the in-repo 3DGS export
 * convention); anything else (ASCII PLY, big-endian, mixed sizes, missing
 * axes) returns `null` and the caller simply has no splat bounds.
 */
export function parsePlyPositionLayout(buffer: ArrayBuffer): PlyPositionLayout | null {
  const found = findPlyHeader(buffer)
  if (!found) return null
  const header = new TextDecoder('utf-8').decode(new Uint8Array(buffer, 0, found.headerEnd))
  const lines = header.split(/\r?\n/)
  const formatLine = lines.find((l) => l.startsWith('format '))
  if (formatLine !== 'format binary_little_endian 1.0') return null

  let vertexCount = 0
  let inVertex = false
  const offsets: Record<'x' | 'y' | 'z', number> = { x: -1, y: -1, z: -1 }
  let propSize = 0
  let offset = 0
  for (const raw of lines) {
    const line = raw.trim()
    if (line === 'end_header') break
    if (line.startsWith('element ')) {
      const parts = line.split(' ')
      inVertex = parts[1] === 'vertex'
      if (inVertex) vertexCount = Number(parts[2])
      offset = 0
      continue
    }
    if (!inVertex || !line.startsWith('property ')) continue
    const parts = line.split(' ')
    if (parts[1] === 'list') return null
    const typeSize =
      parts[1] === 'float' || parts[1] === 'float32'
        ? 4
        : parts[1] === 'double' || parts[1] === 'float64'
          ? 8
          : -1
    if (typeSize < 0) continue
    const name = parts[2]
    if (name === 'x' || name === 'y' || name === 'z') {
      if (offsets[name] < 0) {
        offsets[name] = offset
        propSize = typeSize
      } else if (typeSize !== propSize) {
        // Mixed-size position properties cannot be sampled with one stride.
        return null
      }
    }
    offset += typeSize
  }
  if (vertexCount < 1 || offsets.x < 0 || offsets.y < 0 || offsets.z < 0) return null
  if (offsets.x + 12 > offset || offsets.y + 12 > offset || offsets.z + 12 > offset) return null
  return { stride: offset, x: offsets.x, y: offsets.y, z: offsets.z, vertexCount }
}

/**
 * Percentile-clipped bounds of a Gaussian-splat PLY's positions, parsed
 * from the header's vertex layout. Returns `null` when the file is not a
 * supported binary little-endian PLY (or carries no complete vertex records).
 */
export function plySplatBounds(
  buffer: ArrayBuffer,
  opts: SplatBoundsOptions = {}
): SplatBounds | null {
  const found = findPlyHeader(buffer)
  if (!found) return null
  const layout = parsePlyPositionLayout(buffer)
  if (!layout) return null
  const available = Math.floor((buffer.byteLength - found.dataStart) / layout.stride)
  return splatBoundsFromRecords(buffer, layout.stride, {
    ...opts,
    count: Math.min(layout.vertexCount, available),
    positionOffset: found.dataStart + layout.x,
  })
}

/**
 * Apply a chain of column-major 4×4 matrices to a data-space box and return
 * the world-space min/max (all 8 corners transformed). Matrices apply in
 * array order: the leftmost is the innermost (data-space) transform, the
 * rightmost the outermost (world-space) — so
 * `transformBoxCorners(box, SPLAT_FLIP_MATRIX, pivotWorld)` is the flip
 * applied first, then the pivot's world matrix, matching how the
 * DropInViewer is parented into the orientation pivot.
 */
export function transformBoxCorners(
  box: SplatBounds,
  ...matrices: MatrixElements16[]
): SplatBounds {
  let minX = Infinity
  let minY = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let maxZ = -Infinity
  for (let c = 0; c < 8; c++) {
    let x = c & 1 ? box.max[0] : box.min[0]
    let y = c & 2 ? box.max[1] : box.min[1]
    let z = c & 4 ? box.max[2] : box.min[2]
    for (const m of matrices) {
      const tx = m[0] * x + m[4] * y + m[8] * z + m[12]
      const ty = m[1] * x + m[5] * y + m[9] * z + m[13]
      const tz = m[2] * x + m[6] * y + m[10] * z + m[14]
      x = tx
      y = ty
      z = tz
    }
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
    if (z < minZ) minZ = z
    if (z > maxZ) maxZ = z
  }
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] }
}
