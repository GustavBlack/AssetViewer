// PLY header classification — decide mesh vs point-cloud vs Gaussian splat
// from the ASCII header BEFORE choosing a loader. A standard PLY loader must
// never be routed to splat files (and vice versa); splats carry Gaussian
// properties (scale_*, rot_*, f_dc_*, opacity) and have no faces.

export type PlyClassification = 'splat' | 'mesh' | 'point-cloud' | 'unknown'

/** The truly Gaussian-specific property names (roadmap 3DGS detection set). */
const SPLAT_PROPERTIES = [
  'scale_0', 'scale_1', 'scale_2',
  'rot_0', 'rot_1', 'rot_2', 'rot_3',
  'f_dc_0', 'f_dc_1', 'f_dc_2',
]

/**
 * Classify a PLY file from its header. PLY headers are always ASCII (even for
 * binary payloads), so reading the first 64 KB as text is safe for the
 * decision. Order of precedence:
 *   1. Not a PLY (no `ply` magic)                     → 'unknown'
 *   2. Gaussian-specific properties present           → 'splat'
 *   3. `element face N` with N > 0                    → 'mesh'
 *   4. vertex-only, or `element face 0`               → 'point-cloud'
 *   5. no recognizable elements                       → 'unknown'
 */
export function classifyPly(buffer: ArrayBuffer): PlyClassification {
  const headerBytes = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 65536))
  let header: string
  try {
    header = new TextDecoder('utf-8').decode(headerBytes)
  } catch {
    return 'unknown'
  }

  const lower = header.toLowerCase()

  // 1) PLY magic check — the file must start with the `ply` keyword.
  if (!/^\s*ply\b/.test(header)) {
    return 'unknown'
  }

  // 2) Splat detection — Gaussian-specific properties take precedence.
  const hasDistinctiveSplatProp = SPLAT_PROPERTIES.some((p) => lower.includes(p))
  if (hasDistinctiveSplatProp) {
    return 'splat'
  }

  // 3/4) Face presence decides mesh vs point-cloud.
  const faceMatch = lower.match(/element\s+face\s+(\d+)/)
  if (faceMatch) {
    return Number(faceMatch[1]) > 0 ? 'mesh' : 'point-cloud'
  }

  // Vertex-only → point-cloud; no recognizable structure → unknown.
  return /element\s+vertex\s+(\d+)/.test(lower) ? 'point-cloud' : 'unknown'
}
