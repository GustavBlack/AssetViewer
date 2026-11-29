// 0.5.0: clip bundling + the global scene clock, against real three objects.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { bundleClips, describeClip } from '../src/renderer/viewer/animation/clipBundle'
import { SceneAnimation } from '../src/renderer/viewer/animation/SceneAnimation'

const FPS = 24

function near(actual: number, expected: number, eps: number = 1e-5): void {
  assert.ok(Math.abs(actual - expected) < eps, `expected ${expected}, got ${actual}`)
}

/** x moves linearly from `from` to `to` over frames [startFrame, endFrame]. */
function slideTrack(node: string, startFrame: number, endFrame: number, from: number, to: number): THREE.VectorKeyframeTrack {
  return new THREE.VectorKeyframeTrack(
    `${node}.position`,
    [startFrame / FPS, endFrame / FPS],
    [from, 0, 0, to, 0, 0]
  )
}

/** A root with one named child, animated on x over the given frames. */
function animatedObject(name: string, startFrame: number, endFrame: number, to: number = 10) {
  const root = new THREE.Group()
  const node = new THREE.Object3D()
  node.name = name
  root.add(node)
  const clip = new THREE.AnimationClip('Take 001', -1, [slideTrack(name, startFrame, endFrame, 0, to)])
  const bundle = bundleClips(`${name}.fbx`, [clip])
  assert.ok(bundle)
  return { root, node, bundle }
}

// ---- bundling (requirement 1.5) ---------------------------------------------------

test('clips that animate different objects play together as one block', () => {
  const a = new THREE.AnimationClip('CubeAction', -1, [slideTrack('Cube', 0, 24, 0, 1)])
  const b = new THREE.AnimationClip('SphereAction', -1, [slideTrack('Sphere', 12, 48, 0, 1)])
  const bundle = bundleClips('two.glb', [a, b])
  assert.ok(bundle)
  assert.equal(bundle.clip.tracks.length, 2)
  assert.equal(bundle.clips.length, 2)
  assert.deepEqual(bundle.clips.map((clip) => clip.name), ['CubeAction', 'SphereAction'])
  near(bundle.start, 0)
  near(bundle.end, 48 / FPS)
  assert.equal(bundle.fps, 24)
  assert.equal(bundle.skippedTracks, 0)
})

test('alternative takes of one rig are not blended: the first clip wins per property', () => {
  const idle = new THREE.AnimationClip('Idle', -1, [slideTrack('Hips', 0, 24, 0, 1)])
  const run = new THREE.AnimationClip('Run', -1, [
    slideTrack('Hips', 0, 12, 0, 9),
    new THREE.NumberKeyframeTrack('Hips.scale[x]', [0, 0.5], [1, 2]),
  ])
  const bundle = bundleClips('rig.fbx', [idle, run])
  assert.ok(bundle)
  assert.equal(bundle.clip.tracks.length, 2) // Hips.position (Idle) + Hips.scale[x] (Run)
  assert.equal(bundle.clip.tracks[0], idle.tracks[0])
  assert.equal(bundle.skippedTracks, 1)
  assert.equal(bundle.clips.length, 2) // both still reported to the UI
})

test('clip info exposes name, duration and first/last keyframe', () => {
  const clip = new THREE.AnimationClip('Shot', -1, [slideTrack('Cam', 1001, 1100, 0, 1)])
  const info = describeClip(clip)
  assert.equal(info.name, 'Shot')
  near(info.firstKey, 1001 / FPS)
  near(info.lastKey, 1100 / FPS)
  near(info.duration, 1100 / FPS) // three measures from 0
  assert.equal(info.trackCount, 1)
})

test('files without real animation produce no bundle', () => {
  assert.equal(bundleClips('static.fbx', []), null)
  assert.equal(bundleClips('static.fbx', undefined), null)
  const pose = new THREE.AnimationClip('Pose', -1, [
    new THREE.VectorKeyframeTrack('Bone.position', [0], [1, 2, 3]),
  ])
  assert.equal(bundleClips('pose.glb', [pose]), null)
})

// ---- global clock ------------------------------------------------------------------

test('the first animated object starts playback at the start of the range', () => {
  const anim = new SceneAnimation()
  const a = animatedObject('A', 0, 48)
  assert.equal(anim.hasAnimation, false)
  anim.add(1, a.root, a.bundle)
  assert.equal(anim.hasAnimation, true)
  assert.equal(anim.playing, true)
  assert.equal(anim.loop, true)
  near(anim.time, 0)
})

test('scrubbing samples every object at the global time', () => {
  const anim = new SceneAnimation()
  const a = animatedObject('A', 0, 48, 10)
  const b = animatedObject('B', 0, 24, 6)
  anim.add(1, a.root, a.bundle)
  anim.add(2, b.root, b.bundle)
  anim.pause()

  anim.seek(0.5) // frame 12
  assert.equal(anim.update(0), true)
  near(a.node.position.x, 2.5)
  near(b.node.position.x, 3)

  anim.seek(2) // frame 48 — the last frame of A, past the end of B
  anim.update(0)
  near(a.node.position.x, 10)
  near(b.node.position.x, 6) // B holds its last pose

  // Nothing changed → nothing re-sampled.
  assert.equal(anim.update(0), false)
})

test('playback advances one clock for all objects and loops over the full range', () => {
  const anim = new SceneAnimation()
  const a = animatedObject('A', 0, 48, 10) // 2 s
  const b = animatedObject('B', 0, 24, 6) // 1 s
  anim.add(1, a.root, a.bundle)
  anim.add(2, b.root, b.bundle)

  anim.update(1.5)
  near(anim.time, 1.5)
  near(a.node.position.x, 7.5)
  near(b.node.position.x, 6) // short clip waits for the range to finish

  anim.update(0.75) // 2.25 → wraps to 0.25
  near(anim.time, 0.25)
  near(a.node.position.x, 1.25)
  near(b.node.position.x, 1.5)
  assert.equal(anim.playing, true)
})

test('with the loop off playback stops on the last frame and Play restarts', () => {
  const anim = new SceneAnimation()
  const a = animatedObject('A', 0, 48, 10)
  anim.add(1, a.root, a.bundle)
  anim.setLoop(false)
  anim.update(5)
  assert.equal(anim.playing, false)
  near(anim.time, 2)
  near(a.node.position.x, 10)

  anim.play()
  near(anim.time, 0)
  assert.equal(anim.playing, true)
})

test('late-starting exports are rebased so everything plays from the earliest start', () => {
  const anim = new SceneAnimation()
  const a = animatedObject('A', 0, 48, 10)
  const b = animatedObject('B', 1001, 1049, 6)
  const c = animatedObject('C', 8000, 8024, 4)
  anim.add(1, a.root, a.bundle)
  anim.add(2, b.root, b.bundle)
  anim.add(3, c.root, c.bundle)
  assert.equal(anim.layout.normalized, true)
  near(anim.layout.range!.start, 0)
  near(anim.layout.range!.end, 2)

  anim.pause()
  anim.seek(1) // 24 frames in, for every object
  anim.update(0)
  near(a.node.position.x, 5)
  near(b.node.position.x, 3)
  near(c.node.position.x, 4)
})

test('sliding one object shifts only that object, snapped to whole frames', () => {
  const anim = new SceneAnimation()
  const a = animatedObject('A', 0, 48, 10)
  const b = animatedObject('B', 0, 48, 10)
  anim.add(1, a.root, a.bundle)
  anim.add(2, b.root, b.bundle)
  anim.pause()

  anim.setOffset(2, 0.51) // snaps to 12 frames = 0.5 s
  near(anim.offsetOf(2), 0.5)
  near(anim.placementOf(2)!.start, 0.5)
  near(anim.placementOf(1)!.start, 0)
  near(anim.layout.range!.end, 2.5)

  anim.seek(1)
  anim.update(0)
  near(a.node.position.x, 5)
  near(b.node.position.x, 2.5) // half a second behind

  anim.seek(0.25) // before B's zone → B holds its first pose
  anim.update(0)
  near(b.node.position.x, 0)
})

test('removing objects re-lays the scene out and the last removal stops the clock', () => {
  const anim = new SceneAnimation()
  const a = animatedObject('A', 0, 48, 10)
  const b = animatedObject('B', 1001, 1049, 6)
  anim.add(1, a.root, a.bundle)
  anim.add(2, b.root, b.bundle)
  assert.equal(anim.layout.normalized, true)

  anim.remove(1)
  assert.equal(anim.layout.normalized, false)
  near(anim.layout.range!.start, 1001 / FPS)
  assert.equal(anim.has(1), false)

  anim.remove(2)
  assert.equal(anim.hasAnimation, false)
  assert.equal(anim.playing, false)
  assert.equal(anim.layout.range, null)
  assert.equal(anim.update(1), false)
})

test('adding an object that re-bases the scene keeps the playhead inside the range', () => {
  const anim = new SceneAnimation()
  const b = animatedObject('B', 1001, 1049, 6)
  anim.add(2, b.root, b.bundle)
  near(anim.time, 1001 / FPS)
  const a = animatedObject('A', 0, 48, 10)
  anim.add(1, a.root, a.bundle)
  near(anim.time, 0)
})
