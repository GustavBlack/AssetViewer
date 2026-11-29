// 0.5.0: scene-level animation playback — one global clock for every loaded
// object (requirement 6.1). Each animated object owns one AnimationMixer
// rooted at its imported object and one action for its bundled block; this
// class places the blocks on the global clock (timelineMath.computeLayout),
// advances the clock and samples every block deterministically.
//
// Sampling is `action.time = t; mixer.update(0)`: with a zero delta three's
// AnimationAction evaluates exactly at `action.time` without running its own
// loop/clamp bookkeeping, so looping, holding and scrubbing are decided here
// and nowhere else.
import * as THREE from 'three'
import type { AnimationBundle } from './clipBundle'
import {
  advanceClock,
  computeLayout,
  localTime,
  playStartTime,
  snapToFrame,
  type AnimItem,
  type Layout,
  type Placement,
} from './timelineMath'

interface Entry {
  item: AnimItem
  bundle: AnimationBundle
  mixer: THREE.AnimationMixer
  action: THREE.AnimationAction
}

export class SceneAnimation {
  private readonly entries = new Map<number, Entry>()
  private currentLayout: Layout = computeLayout([])
  private placementById = new Map<number, Placement>()
  private currentTime = 0
  private isPlaying = false
  private looping = true
  private dirty = false

  /** True when at least one loaded object carries animation. */
  get hasAnimation(): boolean {
    return this.entries.size > 0
  }

  get layout(): Layout {
    return this.currentLayout
  }

  /** Global clock (seconds). */
  get time(): number {
    return this.currentTime
  }

  get playing(): boolean {
    return this.isPlaying
  }

  get loop(): boolean {
    return this.looping
  }

  has(id: number): boolean {
    return this.entries.has(id)
  }

  bundleOf(id: number): AnimationBundle | null {
    return this.entries.get(id)?.bundle ?? null
  }

  placementOf(id: number): Placement | null {
    return this.placementById.get(id) ?? null
  }

  offsetOf(id: number): number {
    return this.entries.get(id)?.item.offset ?? 0
  }

  /**
   * Register an object's bundled animation. The first animated object starts
   * the clock at the beginning of the range and starts playback (imported
   * animation plays on load, as before 0.5.0).
   */
  add(id: number, root: THREE.Object3D, bundle: AnimationBundle): void {
    this.remove(id)
    const wasEmpty = this.entries.size === 0
    const mixer = new THREE.AnimationMixer(root)
    const action = mixer.clipAction(bundle.clip)
    action.play()
    this.entries.set(id, {
      item: { id, start: bundle.start, end: bundle.end, fps: bundle.fps, offset: 0 },
      bundle,
      mixer,
      action,
    })
    this.relayout()
    const range = this.currentLayout.range
    if (!range) return
    if (wasEmpty) {
      this.currentTime = range.start
      this.isPlaying = true
    } else if (this.currentTime < range.start || this.currentTime > range.end) {
      // A new object can re-base the whole scene (normalization): keep the
      // playhead inside the new range.
      this.currentTime = range.start
    }
  }

  remove(id: number): void {
    const entry = this.entries.get(id)
    if (!entry) return
    entry.mixer.stopAllAction()
    entry.mixer.uncacheRoot(entry.mixer.getRoot())
    this.entries.delete(id)
    this.relayout()
    if (this.entries.size === 0) {
      this.isPlaying = false
      this.currentTime = 0
    }
  }

  clear(): void {
    for (const entry of this.entries.values()) {
      entry.mixer.stopAllAction()
      entry.mixer.uncacheRoot(entry.mixer.getRoot())
    }
    this.entries.clear()
    this.relayout()
    this.isPlaying = false
    this.currentTime = 0
  }

  /**
   * Slide one object's block in time (scene-level preview value, snapped to
   * whole timeline frames; never exported).
   */
  setOffset(id: number, offsetSeconds: number): void {
    const entry = this.entries.get(id)
    if (!entry || !Number.isFinite(offsetSeconds)) return
    const snapped = snapToFrame(offsetSeconds, this.currentLayout.fps)
    if (snapped === entry.item.offset) return
    entry.item.offset = snapped
    this.relayout()
  }

  play(): void {
    const range = this.currentLayout.range
    if (!range) return
    this.currentTime = playStartTime(this.currentTime, range)
    this.isPlaying = true
    this.dirty = true
  }

  pause(): void {
    this.isPlaying = false
  }

  setPlaying(playing: boolean): void {
    if (playing) this.play()
    else this.pause()
  }

  setLoop(loop: boolean): void {
    this.looping = loop
  }

  /** Scrub: jump the global clock (previews the whole scene). */
  seek(time: number): void {
    if (!Number.isFinite(time) || time === this.currentTime) return
    this.currentTime = time
    this.dirty = true
  }

  /**
   * Per-frame step. Advances the clock while playing and re-samples every
   * block when the clock or the layout changed. Returns true when the pose
   * was re-sampled this frame.
   */
  update(dt: number): boolean {
    const range = this.currentLayout.range
    if (!range) return false
    if (this.isPlaying && dt > 0) {
      const step = advanceClock(this.currentTime, dt, range, this.looping)
      if (step.time !== this.currentTime) {
        this.currentTime = step.time
        this.dirty = true
      }
      if (step.finished) this.isPlaying = false
    }
    if (!this.dirty) return false
    this.sample()
    return true
  }

  /**
   * Pose one object at `count` evenly spaced times across its block and call
   * `visit` at each — used to measure how far the animation carries the
   * object, so camera framing covers the whole motion and not only the pose
   * at load. The scene pose is restored by the next `update()`.
   */
  sampleBlock(id: number, count: number, visit: () => void): void {
    const entry = this.entries.get(id)
    if (!entry || count < 1) return
    const { start, end } = entry.item
    for (let i = 0; i < count; i++) {
      entry.action.time = count === 1 ? start : start + ((end - start) * i) / (count - 1)
      entry.mixer.update(0)
      visit()
    }
    this.dirty = true
  }

  /** Evaluate every block at the current global time. */
  private sample(): void {
    this.dirty = false
    for (const entry of this.entries.values()) {
      const placement = this.placementById.get(entry.item.id)
      if (!placement) continue
      entry.action.time = localTime(this.currentTime, placement, entry.item)
      entry.mixer.update(0)
    }
  }

  private relayout(): void {
    const items: AnimItem[] = []
    for (const entry of this.entries.values()) items.push(entry.item)
    this.currentLayout = computeLayout(items)
    this.placementById = new Map(this.currentLayout.placements.map((p) => [p.id, p]))
    this.dirty = true
  }
}
