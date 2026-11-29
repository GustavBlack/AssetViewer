// 0.5.0: single-track animation timeline — pure math, no THREE/DOM imports
// (typecheck:addons). Everything here works in SECONDS on one global scene
// clock; frames are a display unit derived from the timeline frame rate.
//
// Vocabulary:
//   item       one loaded object's bundled animation block, in its own
//              (exported) time: [start, end] seconds, plus a native fps.
//   offset     the user's Ctrl+drag slide for that object (seconds, preview
//              only — never exported).
//   placement  where the block sits on the global clock after the forced
//              start-frame normalization and the user offset.
//   range      the loop range: earliest placed first key → latest placed
//              last key, across every animated object.
//   view       the visible time window of the timeline track (zoom / pan).

/** Starts further apart than this many frames are rebased to the earliest. */
export const NORMALIZE_THRESHOLD_FRAMES = 100

/** Assumed when key times carry no recognisable frame grid. */
export const DEFAULT_FPS = 30

/**
 * Candidate frame rates, tried in this order: whole rates ascending, then
 * the NTSC rates. The lowest whole rate that explains every key wins, so an
 * animation keyed on 24 fps frames is never reported as 48 or 120.
 */
export const STANDARD_FPS: readonly number[] = [
  24,
  25,
  30,
  48,
  50,
  60,
  120,
  24000 / 1001,
  30000 / 1001,
  60000 / 1001,
]

/** A key may sit this far (in frames) from the grid — float32 glTF times. */
const FPS_GRID_TOLERANCE = 0.02
const MAX_FPS_SAMPLES = 4000

/**
 * Infer the authoring frame rate from keyframe times (seconds). glTF stores
 * no frame rate and three's FBXLoader does not surface the file's TimeMode,
 * so the grid the keys sit on is the evidence. Returns `fallback` when the
 * keys fit none of the standard rates (or there is nothing to measure).
 */
export function inferFps(trackTimes: ArrayLike<number>[], fallback: number = DEFAULT_FPS): number {
  let total = 0
  for (const times of trackTimes) total += times.length
  if (total === 0) return fallback
  const stride = Math.max(1, Math.ceil(total / MAX_FPS_SAMPLES))

  const samples: number[] = []
  let cursor = 0
  let sawNonZero = false
  for (const times of trackTimes) {
    for (let i = 0; i < times.length; i++, cursor++) {
      // Always keep each track's first and last key; stride the rest.
      if (i !== 0 && i !== times.length - 1 && cursor % stride !== 0) continue
      const t = times[i]
      if (!Number.isFinite(t)) continue
      if (Math.abs(t) > 1e-9) sawNonZero = true
      samples.push(t)
    }
  }
  if (!sawNonZero) return fallback

  for (const fps of STANDARD_FPS) {
    let fits = true
    for (const t of samples) {
      const frame = t * fps
      if (Math.abs(frame - Math.round(frame)) > FPS_GRID_TOLERANCE) {
        fits = false
        break
      }
    }
    if (fits) return fps
  }
  return fallback
}

/** One object's bundled animation block, in its own exported time. */
export interface AnimItem {
  id: number
  /** First keyframe time (seconds). */
  start: number
  /** Last keyframe time (seconds). */
  end: number
  /** Native frame rate of the block. */
  fps: number
  /** User slide (seconds). */
  offset: number
}

export interface Placement {
  id: number
  /** Global time of the block's first keyframe. */
  start: number
  /** Global time of the block's last keyframe. */
  end: number
  /** `localTime = globalTime - shift`. */
  shift: number
}

export interface TimeRange {
  start: number
  end: number
}

export interface Layout {
  /** True when the forced start-frame normalization is in effect. */
  normalized: boolean
  /** Largest gap between native start frames (frames, each at its own fps). */
  spreadFrames: number
  /** Timeline display frame rate (the most common native rate). */
  fps: number
  /** Loop range, or null when nothing is animated. */
  range: TimeRange | null
  placements: Placement[]
}

/** Frame number of a time at a frame rate (nearest whole frame). */
export function timeToFrame(time: number, fps: number): number {
  return Math.round(time * fps)
}

export function frameToTime(frame: number, fps: number): number {
  return frame / fps
}

/** Snap a time to the nearest whole frame. */
export function snapToFrame(time: number, fps: number): number {
  return Math.round(time * fps) / fps
}

/** Most common frame rate; ties go to the higher rate. */
export function dominantFps(items: readonly { fps: number }[], fallback: number = DEFAULT_FPS): number {
  if (items.length === 0) return fallback
  const counts = new Map<number, number>()
  for (const item of items) counts.set(item.fps, (counts.get(item.fps) ?? 0) + 1)
  let best = fallback
  let bestCount = 0
  for (const [fps, count] of counts) {
    if (count > bestCount || (count === bestCount && fps > best)) {
      best = fps
      bestCount = count
    }
  }
  return best
}

/**
 * Place every animated object on the global clock.
 *
 * Normalization (forced, global): the native start FRAMES of all objects are
 * compared as one spread. More than `NORMALIZE_THRESHOLD_FRAMES` apart →
 * every block is rebased to the earliest start and they play concurrently
 * from it (starts 0 / 1001 / 8000 → all at 0). At or under the threshold the
 * exported relative offsets are kept. User offsets apply on top either way.
 */
export function computeLayout(items: readonly AnimItem[]): Layout {
  if (items.length === 0) {
    return { normalized: false, spreadFrames: 0, fps: DEFAULT_FPS, range: null, placements: [] }
  }

  let minFrame = Infinity
  let maxFrame = -Infinity
  let earliest = Infinity
  for (const item of items) {
    const frame = timeToFrame(item.start, item.fps)
    if (frame < minFrame) minFrame = frame
    if (frame > maxFrame) maxFrame = frame
    if (item.start < earliest) earliest = item.start
  }
  const spreadFrames = maxFrame - minFrame
  const normalized = spreadFrames > NORMALIZE_THRESHOLD_FRAMES

  let rangeStart = Infinity
  let rangeEnd = -Infinity
  const placements: Placement[] = items.map((item) => {
    const start = (normalized ? earliest : item.start) + item.offset
    const end = start + (item.end - item.start)
    if (start < rangeStart) rangeStart = start
    if (end > rangeEnd) rangeEnd = end
    return { id: item.id, start, end, shift: start - item.start }
  })

  return {
    normalized,
    spreadFrames,
    fps: dominantFps(items),
    range: { start: rangeStart, end: rangeEnd },
    placements,
  }
}

/**
 * Local (clip) time of one block for a global time. Outside its zone the
 * block holds its first / last pose.
 */
export function localTime(globalTime: number, placement: Placement, item: AnimItem): number {
  const t = globalTime - placement.shift
  if (t <= item.start) return item.start
  if (t >= item.end) return item.end
  return t
}

export interface ClockStep {
  time: number
  /** True when a non-looping run reached the end of the range this step. */
  finished: boolean
}

/**
 * Advance the global clock. The loop range is always the whole animated
 * sequence; with looping off the clock stops on the last frame.
 */
export function advanceClock(time: number, dt: number, range: TimeRange, loop: boolean): ClockStep {
  const length = range.end - range.start
  if (!(length > 0)) return { time: range.start, finished: !loop }
  const next = time + dt
  if (next < range.end) return { time: next, finished: false }
  if (!loop) return { time: Math.max(time, range.end), finished: true }
  const wrapped = (((next - range.start) % length) + length) % length
  return { time: range.start + wrapped, finished: false }
}

/** Where playback starts when Play is pressed at `time`. */
export function playStartTime(time: number, range: TimeRange): number {
  return time < range.start || time >= range.end ? range.start : time
}

// ===== Timeline view (visible time window) ==================================

export interface TimeView {
  start: number
  end: number
}

/** Frame the view to a range with a little breathing room on both sides. */
export function frameView(range: TimeRange, padFraction: number = 0.04, minSpan: number = 1 / DEFAULT_FPS): TimeView {
  const span = Math.max(range.end - range.start, minSpan)
  const pad = span * padFraction
  return { start: range.start - pad, end: range.start + span + pad }
}

export function timeToX(view: TimeView, time: number, width: number): number {
  return ((time - view.start) / (view.end - view.start)) * width
}

export function xToTime(view: TimeView, x: number, width: number): number {
  if (width <= 0) return view.start
  return view.start + (x / width) * (view.end - view.start)
}

/**
 * Zoom the view by `factor` (>1 = zoom out, <1 = zoom in) keeping the time
 * under the cursor fixed. The span is clamped to [minSpan, maxSpan].
 */
export function zoomView(
  view: TimeView,
  anchorTime: number,
  factor: number,
  minSpan: number,
  maxSpan: number
): TimeView {
  const span = view.end - view.start
  const nextSpan = Math.min(maxSpan, Math.max(minSpan, span * factor))
  if (nextSpan === span) return view
  const ratio = span > 0 ? (anchorTime - view.start) / span : 0.5
  const start = anchorTime - ratio * nextSpan
  return { start, end: start + nextSpan }
}

export function panView(view: TimeView, deltaTime: number): TimeView {
  return { start: view.start + deltaTime, end: view.end + deltaTime }
}

const TICK_MULTIPLIERS = [1, 2, 5]

/**
 * Whole-frame spacing between labelled ticks so labels sit at least
 * `minPixels` apart (1, 2, 5, 10, 20, 50, … frames).
 */
export function tickStepFrames(view: TimeView, width: number, fps: number, minPixels: number = 56): number {
  const span = view.end - view.start
  if (!(span > 0) || width <= 0) return 1
  const framesPerPixel = (span * fps) / width
  const wanted = framesPerPixel * minPixels
  let magnitude = 1
  for (let guard = 0; guard < 12; guard++) {
    for (const mult of TICK_MULTIPLIERS) {
      const step = mult * magnitude
      if (step >= wanted) return step
    }
    magnitude *= 10
  }
  return 5 * magnitude
}
