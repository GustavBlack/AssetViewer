// Camera framing math — pure functions, no THREE instantiation needed for
// most tests (types are structural over x/y/z accessors).
//
// 0.3.3 fixes two viewer complaints:
//  1. "camera has a limit on how far it can go" — OrbitControls.maxDistance
//     was a fixed 200 units; huge assets (or tiny ones) got a wrong ceiling.
//     Limits are now derived per load from the model's bounding sphere.
//  2. "frame doesn't frame the bounding box" — the old fit used vertical FOV
//     only and teleported to a hard-coded (0.5, 0.3, 1.0) direction, so wide
//     scenes appeared clipped and view direction jumped. The fit now accounts
//     for both vertical and horizontal FOV and keeps the user's current
//     viewing direction (resetCamera keeps the classic 3/4 view).

export interface Vec3Like {
  x: number
  y: number
  z: number
}

/** Ray lengths laid over a bounding box. */
export interface BoxMeasurements {
  halfDiagonal: number
  maxDim: number
}

export function measureBox(min: Vec3Like, max: Vec3Like): BoxMeasurements {
  const dx = Math.abs(max.x - min.x)
  const dy = Math.abs(max.y - min.y)
  const dz = Math.abs(max.z - min.z)
  return {
    halfDiagonal: Math.sqrt(dx * dx + dy * dy + dz * dz) / 2,
    maxDim: Math.max(dx, dy, dz),
  }
}

/**
 * Distance needed to fit a half-diagonal inside both vertical and horizontal
 * FOV, with `padding` (1.0 = bounding sphere exactly touches the frustum
 * walls; >1 zooms out).
 */
export function fitDistance(
  halfDiagonal: number,
  fovYDegrees: number,
  aspect: number,
  padding = 1.15
): number {
  if (!Number.isFinite(halfDiagonal) || halfDiagonal <= 0) return 10
  const fovY = (fovYDegrees * Math.PI) / 180
  const fovX = 2 * Math.atan(Math.tan(fovY / 2) * (aspect > 0 ? aspect : 1))
  const distY = halfDiagonal / Math.tan(fovY / 2)
  const distX = halfDiagonal / Math.tan(fovX / 2)
  return Math.max(distY, distX) * padding
}

/** Clamp helper for controls limits. */
export function clamp(value: number, min: number, minCap: number, maxCap: number): number {
  return Math.min(Math.max(value, minCap), maxCap)
}

export interface CameraLimits {
  near: number
  far: number
  minDistance: number
  maxDistance: number
}

/**
 * Per-load camera limits derived from the model's bounding-sphere radius.
 *Users can always zoom from close-up to far beyond the model — the ceiling
 * is 20× the fit distance, not a fixed number.
 */
export function computeCameraLimits(radius: number): CameraLimits {
  const r = Number.isFinite(radius) && radius > 0 ? radius : 1
  return {
    near: Math.max(r / 1000, 1e-4),
    far: r * 4000,
    minDistance: Math.max(r / 100, 1e-3),
    maxDistance: r * 20,
  }
}

/**
 * Fit a camera to the model while preserving its current viewing direction.
 * @param cameraPosition current camera position (direction is read from
 *   camera→target; when it is degenerate — length 0 — the classic 3/4 view
 *   (0.5, 0.35, 1.0) is used).
 * @param target model center the controls orbit around.
 */
export function frameCamera(params: {
  radius: number
  target: Vec3Like
  cameraPosition: Vec3Like
  fovYDegrees: number
  aspect: number
  padding?: number
}): { position: Vec3Like; distance: number } {
  const { radius, target, cameraPosition, fovYDegrees, aspect } = params
  const distance = fitDistance(halfDiagonalFromRadius(radius), fovYDegrees, aspect, params.padding)

  const dir = {
    x: cameraPosition.x - target.x,
    y: cameraPosition.y - target.y,
    z: cameraPosition.z - target.z,
  }
  const len = Math.hypot(dir.x, dir.y, dir.z)
  const k = len > 1e-9 ? distance / len : 0
  if (k === 0) {
    // Degenerate direction — classic 3/4 view fallback.
    const d = { x: 0.5, y: 0.35, z: 1.0 }
    const dl = Math.hypot(d.x, d.y, d.z)
    return {
      position: {
        x: target.x + (d.x / dl) * distance,
        y: target.y + (d.y / dl) * distance,
        z: target.z + (d.z / dl) * distance,
      },
      distance,
    }
  }
  return {
    position: {
      x: target.x + dir.x * k,
      y: target.y + dir.y * k,
      z: target.z + dir.z * k,
    },
    distance,
  }
}

/** Bounding-sphere radius approximation from box measurements (half diagonal). */
export function halfDiagonalFromRadius(radius: number): number {
  return Number.isFinite(radius) && radius > 0 ? radius : 1
}
