// NAV-1: navigation-mode seam (Orbit <-> Traverse).
// 0.6.0: a third mode, 'spacemouse', captures the camera from either of the
// two while the cap is deflected and hands it back to the one it came from
// (`capture` / `release` on the manager). Every switch goes through the same
// two handoffs: an orbit view becomes a yaw/pitch pose, and a pose becomes an
// orbit view, so the camera never jumps.
//
// Pure + structural — no THREE, no DOM, no Electron — so the manager and the
// CameraHandoff math are unit-testable with fakes (tests/navigationManager.
// test.ts, tests/cameraHandoff.test.ts). The concrete traverse mode lives in
// traverseController.ts (DOM + three) and plugs in here. NAV-2 (full UE
// bindings) and NAV-3 (gamepad) build on this seam.
//
// Arbitration (plan step 2): `controls.enabled` alone does not release the
// camera — OrbitControls' `update()` ignores `enabled` and would keep re-
// seating the camera on the stale target. So the manager calls
// `controls.update()` *only* while Orbit is the active mode, and flushes the
// damping remainder on every switch so `_sphericalDelta`/`_panOffset` do not
// replay on return.

/** Plain 3-vector. Structural, so THREE.Vector3 satisfies it. */
export interface V3 {
  x: number
  y: number
  z: number
}

/** Structural camera: position + lookAt. THREE.PerspectiveCamera satisfies it. */
export interface CameraShim {
  position: V3
  lookAt(x: number, y: number, z: number): void
}

/** Structural orbit controls. THREE OrbitControls satisfies it. */
export interface OrbitControlsShim {
  enabled: boolean
  enableDamping: boolean
  target: V3
  minDistance: number
  maxDistance: number
  update(): void
}

/** Distance limits passed to the orbit handoff. */
export interface DistanceLimits {
  minDistance: number
  maxDistance: number
}

/** Optional scene bounds (NAV-0) used by the traverse -> orbit handoff. */
export interface NavBounds {
  center: V3
  /** Bounding-sphere radius — the fit-distance proxy for the fallback. */
  radius: number
}

/** Shared context the manager hands to the active mode. */
export interface NavContext {
  camera: CameraShim
  controls: OrbitControlsShim
  /** Live scene bounds; the ViewerApp refreshes this on load/clear. */
  bounds?: NavBounds | null
  /**
   * Pose bridge. The manager writes it on orbit -> traverse; the traverse mode
   * mutates it as the user looks; the manager reads it back on traverse ->
   * orbit. Kept here so the handoff is a pure function of shared state.
   */
  traversePose: { yaw: number; pitch: number }
  /**
   * 0.6.0: the mode the SpaceMouse captured the camera from ('orbit' |
   * 'traverse'), or null/undefined while nothing is captured. It selects the
   * capture's behaviour (orbit about a pivot, or fly).
   */
  captureOrigin?: string | null
  /**
   * 0.6.0: the rotation centre of a capture taken from Orbit. On the way back
   * the orbit target is put on the view ray nearest to it.
   */
  capturePivot?: V3 | null
}

/** A navigation mode owned by the NavigationManager. */
export interface NavigationMode {
  name: string
  enable(ctx: NavContext): void
  disable(ctx: NavContext): void
  /** Advance the mode by `dt` seconds. Only the active mode is called. */
  update(dt: number): void
}

const DEG2RAD = Math.PI / 180

/**
 * Pitch clamps just short of the pole so the yaw axis stays well-defined
 * (exactly ±90° makes forward parallel to up and the heading ambiguous).
 */
export const TRAVERSE_PITCH_LIMIT = 89.9 * DEG2RAD

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

// ===== CameraHandoff (pure) ==================================================

/**
 * Orbit -> Traverse. Derive a yaw/pitch fly pose that preserves the exact view
 * direction (position -> target). Pitch clamps to ±89.9°. `up` is reserved for
 * NAV-2 (a non-world up) and is ignored here.
 */
export function orbitToTraverse(
  position: V3,
  target: V3,
  up?: V3
): { position: V3; yaw: number; pitch: number } {
  void up
  const dx = target.x - position.x
  const dy = target.y - position.y
  const dz = target.z - position.z
  const len = Math.hypot(dx, dy, dz)
  if (len === 0 || !Number.isFinite(len)) {
    return { position: { ...position }, yaw: 0, pitch: 0 }
  }
  const fx = dx / len
  const fy = dy / len
  const fz = dz / len
  const pitch = clamp(Math.asin(clamp(fy, -1, 1)), -TRAVERSE_PITCH_LIMIT, TRAVERSE_PITCH_LIMIT)
  const yaw = Math.atan2(-fx, -fz)
  return { position: { ...position }, yaw, pitch }
}

/**
 * Unit view direction for a traverse yaw/pitch. Convention: yaw=0, pitch=0
 * looks down -Z (three.js forward); positive yaw turns left (about +Y);
 * positive pitch looks up. Inverse of the extraction in `orbitToTraverse`.
 */
export function traverseForward(yaw: number, pitch: number): V3 {
  const cp = Math.cos(pitch)
  return {
    x: -Math.sin(yaw) * cp,
    y: Math.sin(pitch),
    z: -Math.cos(yaw) * cp,
  }
}

/**
 * Traverse -> Orbit. Place the orbit target at the closest approach of the
 * view ray (t >= 0) to the bounds center, clamped to [minDistance, maxDistance]
 * from the camera — "last distance" alone can leave the pivot in empty space
 * after flying away. When no usable bounds center is available, fall back to
 * the last orbit distance (when finite and > 0), then to the bounds radius
 * (the fit-distance proxy), then to 1. Returns the target to assign to
 * `controls.target`; the camera itself does not move.
 */
export function traverseToOrbit(
  position: V3,
  forward: V3,
  limits: DistanceLimits,
  bounds?: NavBounds | null,
  lastDistance?: number
): { target: V3; distance: number } {
  const fl = Math.hypot(forward.x, forward.y, forward.z)
  const fx = fl > 0 ? forward.x / fl : 0
  const fy = fl > 0 ? forward.y / fl : 0
  const fz = fl > 0 ? forward.z / fl : 1

  const hasCenter =
    !!bounds &&
    Number.isFinite(bounds.center.x) &&
    Number.isFinite(bounds.center.y) &&
    Number.isFinite(bounds.center.z)

  let distance: number
  if (hasCenter) {
    // Orthogonal projection of the bounds center onto the ray (t >= 0).
    const t =
      (bounds!.center.x - position.x) * fx +
      (bounds!.center.y - position.y) * fy +
      (bounds!.center.z - position.z) * fz
    distance = clamp(Math.max(t, 0), limits.minDistance, limits.maxDistance)
  } else if (lastDistance !== undefined && Number.isFinite(lastDistance) && lastDistance > 0) {
    distance = clamp(lastDistance, limits.minDistance, limits.maxDistance)
  } else if (bounds && Number.isFinite(bounds.radius) && bounds.radius > 0) {
    distance = clamp(bounds.radius, limits.minDistance, limits.maxDistance)
  } else {
    distance = clamp(1, limits.minDistance, limits.maxDistance)
  }

  return {
    target: {
      x: position.x + fx * distance,
      y: position.y + fy * distance,
      z: position.z + fz * distance,
    },
    distance,
  }
}

// ===== Orbit mode ============================================================

/**
 * Thin `NavigationMode` wrapping the existing OrbitControls. Orbit is the only
 * caller of `controls.update()` (plan step 2); `enabled` is toggled so the
 * OrbitControls event handlers stop while another mode is active.
 */
export class OrbitMode implements NavigationMode {
  readonly name = 'orbit'
  private ctx: NavContext | null = null

  enable(ctx: NavContext): void {
    this.ctx = ctx
    ctx.controls.enabled = true
  }

  disable(ctx: NavContext): void {
    this.ctx = null
    ctx.controls.enabled = false
  }

  update(dt: number): void {
    void dt
    this.ctx?.controls.update()
  }
}

// ===== Manager ===============================================================

/**
 * Owns the active navigation mode. Call `update(dt)` from the render loop;
 * call `setNavigationMode(name)` to switch (the CameraHandoff runs on every
 * switch). Mode is session-internal — no persistence.
 */
export class NavigationManager {
  private readonly modes: NavigationMode[]
  private active: NavigationMode
  private readonly ctx: NavContext
  private lastOrbitDistance: number
  /** 0.6.0: the mode to return to when a capture ends. */
  private returnTo: NavigationMode | null = null

  constructor(modes: NavigationMode[], ctx: NavContext) {
    if (modes.length === 0) throw new Error('NavigationManager needs at least one mode')
    this.modes = modes
    this.ctx = ctx
    this.active = modes.find((m) => m.name === 'orbit') ?? modes[0]
    this.lastOrbitDistance = Math.hypot(
      ctx.camera.position.x - ctx.controls.target.x,
      ctx.camera.position.y - ctx.controls.target.y,
      ctx.camera.position.z - ctx.controls.target.z
    )
    // Prime the pose bridge so a traverse entry has a sane start.
    const p = orbitToTraverse(ctx.camera.position, ctx.controls.target)
    ctx.traversePose.yaw = p.yaw
    ctx.traversePose.pitch = p.pitch
    this.active.enable(ctx)
  }

  /** Name of the active mode ('orbit' | 'traverse' | 'spacemouse'). */
  get activeName(): string {
    return this.active.name
  }

  /** True while a capture mode (the SpaceMouse) owns the camera. */
  get capturing(): boolean {
    return this.returnTo !== null
  }

  /**
   * The mode the user is in: the active mode, or — during a capture — the
   * mode the camera goes back to. This is what the UI shows.
   */
  get baseName(): string {
    return (this.returnTo ?? this.active).name
  }

  /**
   * 0.6.0: hand the camera to the capture mode `name`, remembering the mode
   * it is taken from. No-op when already captured or `name` is unknown.
   */
  capture(name: string): boolean {
    if (this.returnTo) return false
    const next = this.modes.find((m) => m.name === name)
    if (!next || next === this.active) return false
    this.returnTo = this.active
    this.ctx.captureOrigin = this.active.name
    this.ctx.capturePivot = null
    this.switchTo(next)
    return true
  }

  /** 0.6.0: end a capture — the camera goes back to the mode it came from. */
  release(): boolean {
    const back = this.returnTo
    if (!back) return false
    this.switchTo(back)
    this.returnTo = null
    this.ctx.captureOrigin = null
    this.ctx.capturePivot = null
    return true
  }

  /**
   * Render-loop entry point. Only the active mode advances; while Orbit is
   * active this is the single `controls.update()` call per frame.
   */
  update(dt: number): void {
    this.active.update(dt)
  }

  setNavigationMode(name: string): void {
    const next = this.modes.find((m) => m.name === name)
    if (!next) return
    // An explicit switch during a capture first hands the camera back, so the
    // switch that follows starts from an ordinary mode.
    if (this.returnTo) this.release()
    if (next === this.active) return
    this.switchTo(next)
  }

  /**
   * Re-derive the active mode's state after a direct camera/target mutation
   * (fitCameraToModel / resetCamera while in Traverse). No-op in Orbit.
   */
  refresh(): void {
    if (this.active.name === 'orbit') return
    const p = orbitToTraverse(this.ctx.camera.position, this.ctx.controls.target)
    this.ctx.traversePose.yaw = p.yaw
    this.ctx.traversePose.pitch = p.pitch
  }

  /**
   * Orbit holds the view as position + target; every other mode (Traverse,
   * the SpaceMouse) holds it as position + the shared yaw/pitch pose. So there
   * are exactly two handoffs, whichever modes are involved:
   *   orbit → pose mode   derive the pose from the orbit view
   *   pose mode → orbit   place the orbit target on the view ray
   * and pose mode → pose mode needs none: both read the same pose.
   */
  private switchTo(next: NavigationMode): void {
    const leaving = this.active
    const fromOrbit = leaving.name === 'orbit'
    const toOrbit = next.name === 'orbit'
    if (fromOrbit && !toOrbit) {
      // Flush the damping remainder so it does not replay on return.
      this.flushDamping()
      this.lastOrbitDistance = Math.hypot(
        this.ctx.camera.position.x - this.ctx.controls.target.x,
        this.ctx.camera.position.y - this.ctx.controls.target.y,
        this.ctx.camera.position.z - this.ctx.controls.target.z
      )
      leaving.disable(this.ctx)
      const p = orbitToTraverse(this.ctx.camera.position, this.ctx.controls.target)
      this.ctx.traversePose.yaw = p.yaw
      this.ctx.traversePose.pitch = p.pitch
      next.enable(this.ctx)
    } else if (!fromOrbit && toOrbit) {
      leaving.disable(this.ctx)
      const pose = this.ctx.traversePose
      const fwd = traverseForward(pose.yaw, pose.pitch)
      // After a capture from Orbit, the target goes nearest the pivot the
      // SpaceMouse turned about; otherwise nearest the scene centre (NAV-1).
      const pivot = this.ctx.capturePivot
      const near = pivot ? { center: pivot, radius: this.ctx.bounds?.radius ?? 0 } : this.ctx.bounds
      const handoff = traverseToOrbit(
        this.ctx.camera.position,
        fwd,
        { minDistance: this.ctx.controls.minDistance, maxDistance: this.ctx.controls.maxDistance },
        near,
        this.lastOrbitDistance
      )
      this.ctx.controls.target.x = handoff.target.x
      this.ctx.controls.target.y = handoff.target.y
      this.ctx.controls.target.z = handoff.target.z
      this.lastOrbitDistance = handoff.distance
      next.enable(this.ctx)
      // Reseat the orbit spherical on the new target so update() is coherent.
      this.ctx.controls.update()
    } else {
      // Pose mode → pose mode: the yaw/pitch pose is shared, nothing to derive.
      leaving.disable(this.ctx)
      next.enable(this.ctx)
    }
    this.active = next
  }

  /** enableDamping=false; update(); enableDamping=true — drains the remainder. */
  private flushDamping(): void {
    const c = this.ctx.controls
    c.enableDamping = false
    c.update()
    c.enableDamping = true
  }

}
