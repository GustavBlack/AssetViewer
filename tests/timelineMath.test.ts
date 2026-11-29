// 0.5.0: single-track timeline math — normalization, loop range, clock,
// view zoom. Pure functions; no THREE, no DOM.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_FPS,
  NORMALIZE_THRESHOLD_FRAMES,
  advanceClock,
  computeLayout,
  dominantFps,
  frameView,
  inferFps,
  localTime,
  panView,
  playStartTime,
  snapToFrame,
  tickStepFrames,
  timeToFrame,
  timeToX,
  xToTime,
  zoomView,
  type AnimItem,
} from '../src/renderer/viewer/animation/timelineMath'

const EPS = 1e-9

function near(actual: number, expected: number, eps: number = EPS): void {
  assert.ok(Math.abs(actual - expected) < eps, `expected ${expected}, got ${actual}`)
}

/** An item authored on frames [startFrame, endFrame] at `fps`. */
function item(id: number, startFrame: number, endFrame: number, fps: number = 24, offset: number = 0): AnimItem {
  return { id, start: startFrame / fps, end: endFrame / fps, fps, offset }
}

function keys(fps: number, frames: number[]): Float32Array {
  return Float32Array.from(frames.map((frame) => frame / fps))
}

// ---- frame-rate inference ----------------------------------------------------

test('inferFps recognises 24 / 25 / 30 / 60 fps key grids', () => {
  assert.equal(inferFps([keys(24, [0, 1, 2, 3, 47, 48])]), 24)
  assert.equal(inferFps([keys(25, [0, 1, 2, 3, 50])]), 25)
  assert.equal(inferFps([keys(30, [0, 1, 2, 3, 59])]), 30)
  assert.equal(inferFps([keys(60, [0, 1, 2, 3, 119])]), 60)
})

test('inferFps picks the lowest rate that explains every key', () => {
  // Keys on every 24 fps frame also fit 48 and 120 — report 24.
  assert.equal(inferFps([keys(24, [0, 1, 2, 3, 4])]), 24)
  // Sparse 30 fps keys (every other frame) do not fit 24 or 25.
  assert.equal(inferFps([keys(30, [0, 2, 4, 7])]), 30)
})

test('inferFps survives float32 key times at a late start frame (1001)', () => {
  assert.equal(inferFps([keys(24, [1001, 1002, 1003, 1050, 1100])]), 24)
})

test('inferFps reads NTSC rates and falls back when no grid fits', () => {
  near(inferFps([keys(30000 / 1001, [0, 1, 2, 3, 100])]), 30000 / 1001)
  assert.equal(inferFps([Float32Array.from([0, 0.0137, 0.0291, 0.0519])]), DEFAULT_FPS)
  assert.equal(inferFps([]), DEFAULT_FPS)
  assert.equal(inferFps([Float32Array.from([0])]), DEFAULT_FPS)
})

// ---- normalization (requirement 5) -------------------------------------------

test('starts 0 / 1001 / 8000 are all rebased to the earliest start', () => {
  const layout = computeLayout([item(1, 0, 120), item(2, 1001, 1100), item(3, 8000, 8048)])
  assert.equal(layout.normalized, true)
  assert.equal(layout.spreadFrames, 8000)
  for (const placement of layout.placements) near(placement.start, 0)
  // Loop range: earliest first key → latest last key (the longest block).
  near(layout.range!.start, 0)
  near(layout.range!.end, 120 / 24)
})

test('a spread of exactly 100 frames keeps the exported offsets; 101 rebases', () => {
  const kept = computeLayout([item(1, 0, 50), item(2, NORMALIZE_THRESHOLD_FRAMES, 150)])
  assert.equal(kept.normalized, false)
  near(kept.placements[1].start, 100 / 24)
  near(kept.range!.end, 150 / 24)

  const rebased = computeLayout([item(1, 0, 50), item(2, NORMALIZE_THRESHOLD_FRAMES + 1, 151)])
  assert.equal(rebased.normalized, true)
  near(rebased.placements[1].start, 0)
  near(rebased.range!.end, 50 / 24)
})

test('the spread is one global measure, not pairwise', () => {
  // 0 → 60 → 120: each neighbour is within 100 frames, the whole set is not.
  const layout = computeLayout([item(1, 0, 10), item(2, 60, 70), item(3, 120, 130)])
  assert.equal(layout.spreadFrames, 120)
  assert.equal(layout.normalized, true)
})

test('rebasing targets the earliest start even when it is not frame 0', () => {
  const layout = computeLayout([item(1, 1001, 1101), item(2, 8000, 8010)])
  assert.equal(layout.normalized, true)
  near(layout.placements[0].start, 1001 / 24)
  near(layout.placements[1].start, 1001 / 24)
  near(layout.range!.start, 1001 / 24)
  near(layout.range!.end, 1101 / 24)
})

test('a single object is never rebased, wherever it starts', () => {
  const layout = computeLayout([item(1, 1001, 1100)])
  assert.equal(layout.normalized, false)
  near(layout.range!.start, 1001 / 24)
  near(layout.range!.end, 1100 / 24)
})

test('start frames are compared at each object\'s own frame rate', () => {
  // 150 frames @ 60 fps and 0 @ 24 fps: 150 frames apart → rebased, although
  // they are only 2.5 s apart.
  const layout = computeLayout([item(1, 0, 48, 24), item(2, 150, 210, 60)])
  assert.equal(layout.spreadFrames, 150)
  assert.equal(layout.normalized, true)
})

test('no items → no range', () => {
  const layout = computeLayout([])
  assert.equal(layout.range, null)
  assert.equal(layout.normalized, false)
  assert.deepEqual(layout.placements, [])
})

// ---- loop range + user offsets -------------------------------------------------

test('loop range spans the earliest first key to the latest last key', () => {
  const layout = computeLayout([item(1, 0, 40), item(2, 10, 120), item(3, 5, 60)])
  near(layout.range!.start, 0)
  near(layout.range!.end, 120 / 24)
})

test('a user offset slides one block and the range follows it', () => {
  const layout = computeLayout([item(1, 0, 48), item(2, 0, 48, 24, 1)])
  near(layout.placements[0].start, 0)
  near(layout.placements[1].start, 1)
  near(layout.placements[1].end, 3)
  near(layout.range!.end, 3)
  // …and a negative slide extends the range backwards.
  const early = computeLayout([item(1, 0, 48), item(2, 0, 48, 24, -0.5)])
  near(early.range!.start, -0.5)
})

test('offsets apply on top of normalization', () => {
  const layout = computeLayout([item(1, 0, 48), item(2, 1001, 1049, 24, 0.5)])
  assert.equal(layout.normalized, true)
  near(layout.placements[1].start, 0.5)
})

test('localTime maps the global clock into the block and holds outside it', () => {
  const a = item(1, 1001, 1049)
  const layout = computeLayout([item(0, 0, 48), a])
  const placement = layout.placements[1]
  near(localTime(0, placement, a), 1001 / 24) // rebased: global 0 = its frame 1001
  near(localTime(1, placement, a), 1001 / 24 + 1)
  near(localTime(-5, placement, a), a.start) // before the zone: first pose
  near(localTime(99, placement, a), a.end) // after the zone: last pose
})

test('dominantFps picks the most common rate, the higher one on a tie', () => {
  assert.equal(dominantFps([{ fps: 24 }, { fps: 30 }, { fps: 24 }]), 24)
  assert.equal(dominantFps([{ fps: 24 }, { fps: 30 }]), 30)
  assert.equal(dominantFps([]), DEFAULT_FPS)
})

// ---- clock ---------------------------------------------------------------------

test('looping playback wraps to the start of the range', () => {
  const range = { start: 0, end: 5 }
  near(advanceClock(4.9, 0.2, range, true).time, 0.1)
  assert.equal(advanceClock(4.9, 0.2, range, true).finished, false)
  near(advanceClock(1, 0.5, range, true).time, 1.5)
})

test('looping wraps inside a range that does not start at zero', () => {
  const range = { start: 40, end: 45 }
  near(advanceClock(44.9, 0.3, range, true).time, 40.2)
})

test('with looping off the clock stops on the last frame', () => {
  const range = { start: 0, end: 5 }
  const step = advanceClock(4.9, 0.2, range, false)
  near(step.time, 5)
  assert.equal(step.finished, true)
  assert.equal(advanceClock(1, 0.5, range, false).finished, false)
})

test('playStartTime restarts from the range start when the clock is outside it', () => {
  const range = { start: 2, end: 6 }
  assert.equal(playStartTime(6, range), 2)
  assert.equal(playStartTime(9, range), 2)
  assert.equal(playStartTime(0, range), 2)
  assert.equal(playStartTime(3, range), 3)
})

test('frame helpers round-trip', () => {
  assert.equal(timeToFrame(1001 / 24, 24), 1001)
  near(snapToFrame(0.51, 24), 12 / 24)
})

// ---- view (zoom / pan / ruler) ----------------------------------------------------

test('frameView frames the range with padding on both sides', () => {
  const view = frameView({ start: 0, end: 10 }, 0.05)
  near(view.start, -0.5)
  near(view.end, 10.5)
})

test('time ↔ x conversions are inverse', () => {
  const view = { start: 2, end: 12 }
  near(timeToX(view, 7, 500), 250)
  near(xToTime(view, 250, 500), 7)
})

test('zoom keeps the time under the cursor fixed', () => {
  const view = { start: 0, end: 10 }
  const anchor = 2.5
  const out = zoomView(view, anchor, 2, 0.1, 1000)
  near(out.end - out.start, 20)
  // The anchor stays at the same fraction of the track (25 %).
  near((anchor - out.start) / (out.end - out.start), 0.25)
  const back = zoomView(out, anchor, 0.5, 0.1, 1000)
  near(back.start, 0)
  near(back.end, 10)
})

test('zoom is clamped to the span limits', () => {
  const view = { start: 0, end: 10 }
  const tooFar = zoomView(view, 5, 1000, 0.1, 40)
  near(tooFar.end - tooFar.start, 40)
  const tooClose = zoomView(view, 5, 0.0001, 0.5, 40)
  near(tooClose.end - tooClose.start, 0.5)
})

test('zooming out exposes time before and after the animation', () => {
  const range = { start: 0, end: 5 }
  const view = zoomView(frameView(range), 2.5, 3, 0.1, 1000)
  assert.ok(view.start < range.start - 1)
  assert.ok(view.end > range.end + 1)
})

test('pan shifts the window without changing its span', () => {
  const view = panView({ start: 0, end: 10 }, 3)
  near(view.start, 3)
  near(view.end, 13)
})

test('ruler step grows 1-2-5 with the zoom level', () => {
  // 120 frames across 600 px = 0.2 frame/px → labels ≥ 56 px apart need 11.2 → 20.
  assert.equal(tickStepFrames({ start: 0, end: 5 }, 600, 24), 20)
  assert.equal(tickStepFrames({ start: 0, end: 0.5 }, 600, 24), 2)
  assert.equal(tickStepFrames({ start: 0, end: 500 }, 600, 24), 2000)
})
