// 0.5.0: bundle every clip of one imported file into a single animation
// block (requirement 1.5). A file with several animated objects, several
// tracks or several clips plays as ONE block at its exported timing — it is
// never split into separately selectable clips.
//
// Merge rule: clips are walked in file order and each property track
// (`<node>.<property>`) is taken from the first clip that animates it. Clips
// that animate different objects therefore all play together (the common
// "one glTF animation per object" export); clips that are alternative takes
// of the same rig contribute only what the earlier ones left untouched, so
// takes are never blended into each other.
import * as THREE from 'three'
import { inferFps } from './timelineMath'

/** What the UI layer is told about one source clip. */
export interface ClipInfo {
  name: string
  /** three's clip duration (seconds, measured from 0 to the last key). */
  duration: number
  /** First keyframe time (seconds). */
  firstKey: number
  /** Last keyframe time (seconds). */
  lastKey: number
  trackCount: number
}

export interface AnimationBundle {
  /** The merged block that actually plays. */
  clip: THREE.AnimationClip
  /** First keyframe of the block (seconds, exported time). */
  start: number
  /** Last keyframe of the block (seconds, exported time). */
  end: number
  /** Inferred native frame rate. */
  fps: number
  /** Every source clip, in file order (count / names / durations / key times). */
  clips: ClipInfo[]
  /** Tracks left out because an earlier clip already drives the property. */
  skippedTracks: number
}

/** Shorter than this and a "clip" is a single held pose, not an animation. */
const MIN_ANIMATED_SPAN = 1e-6

function keyRange(tracks: readonly THREE.KeyframeTrack[]): { first: number; last: number } | null {
  let first = Infinity
  let last = -Infinity
  for (const track of tracks) {
    const times = track.times
    if (!times || times.length === 0) continue
    if (times[0] < first) first = times[0]
    if (times[times.length - 1] > last) last = times[times.length - 1]
  }
  return Number.isFinite(first) && Number.isFinite(last) ? { first, last } : null
}

export function describeClip(clip: THREE.AnimationClip): ClipInfo {
  const range = keyRange(clip.tracks)
  return {
    name: clip.name || 'Unnamed clip',
    duration: clip.duration,
    firstKey: range ? range.first : 0,
    lastKey: range ? range.last : 0,
    trackCount: clip.tracks.length,
  }
}

/**
 * Merge a file's clips into one block. Returns null when the file carries no
 * usable animation (no clips, no keys, or only single-pose clips).
 */
export function bundleClips(name: string, clips: readonly THREE.AnimationClip[] | undefined): AnimationBundle | null {
  if (!clips || clips.length === 0) return null

  const merged: THREE.KeyframeTrack[] = []
  const taken = new Set<string>()
  let skippedTracks = 0
  for (const clip of clips) {
    for (const track of clip.tracks) {
      if (!track.times || track.times.length === 0) continue
      if (taken.has(track.name)) {
        skippedTracks++
        continue
      }
      taken.add(track.name)
      merged.push(track)
    }
  }

  const range = keyRange(merged)
  if (!range || range.last - range.first <= MIN_ANIMATED_SPAN) return null

  return {
    // duration -1: three measures it from the tracks (0 → last key).
    clip: new THREE.AnimationClip(name, -1, merged),
    start: range.first,
    end: range.last,
    fps: inferFps(merged.map((track) => track.times)),
    clips: clips.map(describeClip),
    skippedTracks,
  }
}
