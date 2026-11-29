// Orientation controller — holds the asset's orientation correction as a
// quaternion and applies it to the orientation pivot in ViewerApp.
//
// Pure and framework-free: no DOM, no three scene graph access. The pivot
// applies `quaternion` to a Group centered on the asset; exports bake the
// same quaternion into a clone (export/bake.ts) so what you see is what
// exports.
import * as THREE from 'three'

export type OrientationAxis = 'x' | 'y' | 'z'
export type UpAxisPreset = 'y-up' | 'z-up' | 'z-down' | 'x-up'
export type OrientationState = UpAxisPreset | 'custom'

const AXIS_VECTORS: Record<OrientationAxis, THREE.Vector3> = {
  x: new THREE.Vector3(1, 0, 0),
  y: new THREE.Vector3(0, 1, 0),
  z: new THREE.Vector3(0, 0, 1),
}

const HALF_PI = Math.PI / 2

/**
 * Preset rotations map the asset's authored up axis onto three.js +Y.
 *  - z-up:   rotate -90° about X  (+Z → +Y, the classic "Z-up asset" fix)
 *  - z-down: rotate +90° about X  (−Z → +Y)
 *  - x-up:   rotate +90° about Z  (+X → +Y)
 */
const PRESETS: Record<UpAxisPreset, THREE.Quaternion> = {
  'y-up': new THREE.Quaternion(),
  'z-up': new THREE.Quaternion().setFromAxisAngle(AXIS_VECTORS.x, -HALF_PI),
  'z-down': new THREE.Quaternion().setFromAxisAngle(AXIS_VECTORS.x, HALF_PI),
  'x-up': new THREE.Quaternion().setFromAxisAngle(AXIS_VECTORS.z, HALF_PI),
}

export class OrientationController {
  private q = new THREE.Quaternion()
  private state: OrientationState = 'y-up'

  /** Current correction quaternion (defensive copy). */
  get quaternion(): THREE.Quaternion {
    return this.q.clone()
  }

  /** Named preset currently applied, or 'custom' after free-form steps. */
  get currentState(): OrientationState {
    return this.state
  }

  /** Compose a 90° step about a world axis (direction +1 or -1). */
  applyAxisStep(axis: OrientationAxis, direction: 1 | -1): void {
    const step = new THREE.Quaternion().setFromAxisAngle(AXIS_VECTORS[axis], direction * HALF_PI)
    this.q.premultiply(step)
    this.state = 'custom'
  }

  /** Apply a named up-axis preset (replaces any previous orientation). */
  setPreset(preset: UpAxisPreset): void {
    this.q.copy(PRESETS[preset])
    this.state = preset
  }

  /** Reset to the as-loaded orientation. */
  reset(): void {
    this.setPreset('y-up')
  }

  /**
   * 0.6.0: restore a stored correction. Named as the preset it equals, or
   * 'custom'. (q and −q are the same rotation.)
   */
  setQuaternion(x: number, y: number, z: number, w: number): void {
    this.q.set(x, y, z, w).normalize()
    this.state = 'custom'
    for (const preset of Object.keys(PRESETS) as UpAxisPreset[]) {
      if (Math.abs(this.q.dot(PRESETS[preset])) > 1 - 1e-6) {
        this.state = preset
        break
      }
    }
  }

  /**
   * Human-readable mapping of the asset axis currently pointing at viewer +Y,
   * e.g. "up: +Z → +Y". Always axis-aligned because every correction is a
   * composition of 90° rotations.
   */
  get upMapping(): string {
    const inverse = this.q.clone().invert()
    const v = new THREE.Vector3(0, 1, 0).applyQuaternion(inverse)
    const ax = Math.abs(v.x)
    const ay = Math.abs(v.y)
    const az = Math.abs(v.z)
    if (ax >= ay && ax >= az) return `up: ${v.x >= 0 ? '+' : '-'}X → +Y`
    if (ay >= ax && ay >= az) return `up: ${v.y >= 0 ? '+' : '-'}Y → +Y`
    return `up: ${v.z >= 0 ? '+' : '-'}Z → +Y`
  }
}
