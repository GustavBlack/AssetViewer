// 0.5.0: animated import against real Blender exports (regenerate with
// scripts/emitAnimFixtures.py). Proves three's FBXLoader / GLTFLoader hand us
// clips, that the bundle keeps the exported timing (including late start
// frames), and that the scene clock re-bases files that start far apart.
import './helpers/domShim'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { bundleClips, type AnimationBundle } from '../src/renderer/viewer/animation/clipBundle'
import { SceneAnimation } from '../src/renderer/viewer/animation/SceneAnimation'
import { timeToFrame } from '../src/renderer/viewer/animation/timelineMath'

const FIXTURES = 'test-assets/fixtures/'

function bytes(name: string): ArrayBuffer {
  const buf = readFileSync(FIXTURES + name)
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
}

function loadFbx(name: string): { root: THREE.Object3D; bundle: AnimationBundle } {
  const root = new FBXLoader().parse(bytes(name), '')
  const bundle = bundleClips(name, root.animations)
  assert.ok(bundle, `${name} carries animation`)
  return { root, bundle }
}

async function loadGlb(name: string): Promise<{ root: THREE.Object3D; bundle: AnimationBundle; clipCount: number }> {
  const gltf = await new GLTFLoader().parseAsync(bytes(name), '')
  const bundle = bundleClips(name, gltf.animations)
  assert.ok(bundle, `${name} carries animation`)
  return { root: gltf.scene, bundle, clipCount: gltf.animations.length }
}

function frames(bundle: AnimationBundle): [number, number] {
  return [timeToFrame(bundle.start, bundle.fps), timeToFrame(bundle.end, bundle.fps)]
}

test('animated FBX: clip, frame rate and key range survive the import', () => {
  const { bundle } = loadFbx('anim-cube-f0.fbx')
  assert.equal(bundle.fps, 24)
  assert.deepEqual(frames(bundle), [0, 48])
  assert.ok(bundle.clips.length >= 1)
  assert.ok(bundle.clips[0].name.length > 0)
})

test('animated FBX with a late start keeps its exported start frame', () => {
  const { bundle } = loadFbx('anim-cone-f1001.fbx')
  assert.equal(bundle.fps, 24)
  assert.deepEqual(frames(bundle), [1001, 1060])
})

test('one FBX with two animated objects is a single block', () => {
  const { root, bundle } = loadFbx('anim-pair-f0.fbx')
  const targets = new Set(bundle.clip.tracks.map((track) => track.name.split('.')[0]))
  assert.ok(targets.has('Left') && targets.has('Right'), `tracks for both objects: ${[...targets]}`)
  assert.equal(frames(bundle)[0], 0)
  assert.equal(frames(bundle)[1], 60)

  // Both objects move on one clock.
  const anim = new SceneAnimation()
  anim.add(1, root, bundle)
  anim.pause()
  const left = root.getObjectByName('Left')!
  const right = root.getObjectByName('Right')!
  anim.seek(0)
  anim.update(0)
  const leftStart = left.position.clone()
  const rightStart = right.scale.clone()
  anim.seek(30 / 24)
  anim.update(0)
  assert.ok(left.position.distanceTo(leftStart) > 0.5, 'Left moved')
  assert.ok(right.scale.distanceTo(rightStart) > 0.2, 'Right scaled')
})

test('animated GLB imports and plays', async () => {
  const { root, bundle } = await loadGlb('anim-ball-f0.glb')
  assert.equal(bundle.fps, 24)
  assert.deepEqual(frames(bundle), [0, 36])
  const anim = new SceneAnimation()
  anim.add(1, root, bundle)
  anim.pause()
  const ball = root.getObjectByName('Ball')!
  anim.seek(0)
  anim.update(0)
  const low = ball.getWorldPosition(new THREE.Vector3())
  anim.seek(18 / 24)
  anim.update(0)
  const high = ball.getWorldPosition(new THREE.Vector3())
  assert.ok(high.distanceTo(low) > 1.5, `the ball rose (moved ${high.distanceTo(low)})`)
})

test('a GLB with one animation per object is bundled into one block', async () => {
  const { bundle, clipCount } = await loadGlb('anim-two-actions.glb')
  assert.equal(clipCount, 2)
  assert.equal(bundle.clips.length, 2)
  assert.equal(bundle.skippedTracks, 0)
  const targets = new Set(bundle.clip.tracks.map((track) => track.name.split('.')[0]))
  assert.equal(targets.size, 2)
})

test('files starting at frames 0, 1001 and 8000 play concurrently from the earliest start', async () => {
  const cube = loadFbx('anim-cube-f0.fbx')
  const cone = loadFbx('anim-cone-f1001.fbx')
  const torus = await loadGlb('anim-torus-f8000.glb')
  assert.equal(frames(torus.bundle)[0], 8000)

  const anim = new SceneAnimation()
  anim.add(1, cube.root, cube.bundle)
  anim.add(2, cone.root, cone.bundle)
  anim.add(3, torus.root, torus.bundle)
  const layout = anim.layout
  assert.equal(layout.normalized, true)
  assert.equal(timeToFrame(layout.range!.start, layout.fps), 0)
  // Longest block: the cone's 59 frames.
  assert.equal(timeToFrame(layout.range!.end, layout.fps), 59)
  for (const id of [1, 2, 3]) {
    assert.ok(Math.abs(anim.placementOf(id)!.start) < 1e-6, `object ${id} starts at the earliest frame`)
  }

  // Global frame 30 is the cone's own frame 1031 — past its mid-point rise.
  anim.pause()
  const coneNode = cone.root.getObjectByName('Cone')!
  anim.seek(0)
  anim.update(0)
  const start = coneNode.position.clone()
  anim.seek(29 / 24)
  anim.update(0)
  assert.ok(coneNode.position.distanceTo(start) > 0.5, 'the cone is mid-animation at global frame 29')
})
