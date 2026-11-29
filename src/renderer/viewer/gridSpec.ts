// 0.6.0: the ground grid's extent, from the two Visualization fields and the
// size of what is loaded. Pure (tests/gridSpec.test.ts).
//
//   cell   = GRID_BASE_CELL x scale x unit
//   extent = cells x cell          (cells = lines per side, the integer field)
//
// Scale 1.0 keeps the cell the app has always drawn (0.5 units). `unit` is a
// power of ten taken from the scene's bounding radius, so the plate is sized
// to the asset instead of being a fixed 20 units: 1 for an empty scene and for
// anything from 0.7 to 7 units in radius, 0.1 for a decimetre-scale part, 10
// for a 50-unit one. At the default 40 cells the plate is then between 1.4x
// and 14x the asset's diameter, whatever its size.

export const GRID_BASE_CELL = 0.5
export const GRID_CELLS_MIN = 2
export const GRID_CELLS_MAX = 400
export const GRID_SCALE_MIN = 0.01
export const GRID_SCALE_MAX = 100

/** Radius at which the unit steps to the next power of ten. */
const UNIT_RADIUS = 0.7

export interface GridSpec {
  /** Full side length of the plate (THREE.GridHelper `size`). */
  size: number
  /** Cells per side (THREE.GridHelper `divisions`). */
  divisions: number
  /** Side length of one cell, in world units. */
  cell: number
  /** The power of ten the scene's size selected. */
  unit: number
}

/** The power-of-ten unit for a scene radius; 1 when there is no scene. */
export function gridUnit(sceneRadius: number | null | undefined): number {
  if (sceneRadius === null || sceneRadius === undefined) return 1
  if (!Number.isFinite(sceneRadius) || sceneRadius <= 0) return 1
  // The epsilon keeps a radius that sits exactly on a step (0.7, 7, 70…) from
  // landing on either side of it through rounding.
  return 10 ** Math.floor(Math.log10(sceneRadius / UNIT_RADIUS) + 1e-9)
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function gridSpec(cells: number, scale: number, sceneRadius?: number | null): GridSpec {
  const divisions = clamp(Math.round(Number.isFinite(cells) ? cells : 40), GRID_CELLS_MIN, GRID_CELLS_MAX)
  const s = clamp(Number.isFinite(scale) && scale > 0 ? scale : 1, GRID_SCALE_MIN, GRID_SCALE_MAX)
  const unit = gridUnit(sceneRadius)
  const cell = GRID_BASE_CELL * s * unit
  return { size: divisions * cell, divisions, cell, unit }
}
