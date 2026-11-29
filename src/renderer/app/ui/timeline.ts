// 0.5.0: animation timeline — ONE global track at the bottom of the viewport.
// No lanes, no per-object rows: the only per-object element is the tinted
// zone of the object currently selected in the outliner.
//
//   drag                 scrub the playhead (whole scene, no selection needed)
//   Ctrl + drag the zone slide the selected object's animation in time
//   wheel                zoom the visible time range, anchored at the cursor
//   MMB drag             pan the visible time range
//   double-click         frame the whole animation again
//
// The bar is hidden unless the scene contains animation. All time math lives
// in viewer/animation/timelineMath.ts; this module only draws and routes input.
import type { TimelineState, ViewerApp } from '../../viewer/ViewerApp'
import {
  frameView,
  panView,
  snapToFrame,
  tickStepFrames,
  timeToFrame,
  timeToX,
  xToTime,
  zoomView,
  type TimeView,
} from '../../viewer/animation/timelineMath'

const ZOOM_STEP = 1.15
/** Never zoom in past this many frames across the track. */
const MIN_VISIBLE_FRAMES = 4

type Drag =
  | { kind: 'scrub'; resume: boolean }
  | { kind: 'slide'; id: number; startX: number; startOffset: number }
  | { kind: 'pan'; startX: number; startView: TimeView }

export interface TimelineHandle {
  /** Re-read the viewer's timeline state (objects / selection / layout changed). */
  refresh(): void
}

function cssVar(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return value || fallback
}

function formatFps(fps: number): string {
  return String(Number(fps.toFixed(2)))
}

export function initTimeline(viewer: ViewerApp): TimelineHandle {
  const bar = document.getElementById('timeline') as HTMLElement
  const track = document.getElementById('timeline-track') as HTMLElement
  const canvas = document.getElementById('timeline-canvas') as HTMLCanvasElement
  const playBtn = document.getElementById('timeline-play') as HTMLButtonElement
  const loopBtn = document.getElementById('timeline-loop') as HTMLButtonElement
  const frameEl = document.getElementById('timeline-frame') as HTMLElement
  const rangeEl = document.getElementById('timeline-range') as HTMLElement
  const viewport = document.getElementById('viewport') as HTMLElement
  const ctx = canvas.getContext('2d')

  const colors = {
    text: cssVar('--tm-text-faint', '#6f6b64'),
    tick: cssVar('--tm-line-hover', '#5f5c57'),
    tickMinor: cssVar('--tm-line', '#2c2c2c'),
    // The selected object's slidable zone: the sand selection tint.
    zoneFill: cssVar('--tm-selection', 'rgba(181, 166, 140, 0.28)'),
    zoneFillHot: 'rgba(181, 166, 140, 0.40)',
    zoneStroke: cssVar('--tm-focus', '#b5a68c'),
    playhead: cssVar('--tm-accent', '#e6e3de'),
  }
  const monoFont = `10px ${cssVar('--tm-font-mono', 'Consolas, monospace')}`

  let state: TimelineState = viewer.getTimelineState()
  let view: TimeView | null = null
  /** Identity of the animated content the view was last framed for. */
  let framedFor = ''
  let drag: Drag | null = null
  let zoneHot = false
  let width = 0
  let height = 0

  function animatedSignature(): string {
    return viewer
      .getObjects()
      .filter((object) => object.animation !== null)
      .map((object) => object.id)
      .join(',')
  }

  function resizeCanvas(): void {
    const rect = track.getBoundingClientRect()
    width = Math.max(0, Math.floor(rect.width))
    height = Math.max(0, Math.floor(rect.height))
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = Math.max(1, Math.round(width * dpr))
    canvas.height = Math.max(1, Math.round(height * dpr))
    canvas.style.width = `${width}px`
    canvas.style.height = `${height}px`
    ctx?.setTransform(dpr, 0, 0, dpr, 0, 0)
  }

  function draw(): void {
    if (!ctx || !view || width === 0 || height === 0) return
    ctx.clearRect(0, 0, width, height)
    const fps = state.fps

    // Frame ruler: labelled major ticks + unlabelled minor ticks.
    const step = tickStepFrames(view, width, fps)
    const minorDiv = step % 5 === 0 ? 5 : step % 2 === 0 ? 2 : 1
    const minor = step / minorDiv
    const firstFrame = Math.floor((view.start * fps) / minor) * minor
    const lastFrame = Math.ceil(view.end * fps)
    ctx.font = monoFont
    ctx.textBaseline = 'top'
    ctx.lineWidth = 1
    for (let frame = firstFrame; frame <= lastFrame; frame += minor) {
      const x = Math.round(timeToX(view, frame / fps, width)) + 0.5
      if (x < -1 || x > width + 1) continue
      const major = frame % step === 0
      ctx.strokeStyle = major ? colors.tick : colors.tickMinor
      ctx.beginPath()
      ctx.moveTo(x, major ? height - 9 : height - 5)
      ctx.lineTo(x, height)
      ctx.stroke()
      if (major) {
        ctx.fillStyle = colors.text
        ctx.fillText(String(frame), x + 3, 3)
      }
    }

    // Loop-range end markers (the whole animated sequence) — two hairlines.
    if (state.range) {
      ctx.strokeStyle = colors.tick
      for (const t of [state.range.start, state.range.end]) {
        const x = Math.round(timeToX(view, t, width)) + 0.5
        if (x < 0 || x > width) continue
        ctx.beginPath()
        ctx.moveTo(x, 0)
        ctx.lineTo(x, height)
        ctx.stroke()
      }
    }

    // Animation zone — only for the outliner-selected object.
    if (state.zone) {
      const x0 = timeToX(view, state.zone.start, width)
      const x1 = timeToX(view, state.zone.end, width)
      const left = Math.max(-2, x0)
      const right = Math.min(width + 2, x1)
      if (right > left) {
        ctx.fillStyle = zoneHot || drag?.kind === 'slide' ? colors.zoneFillHot : colors.zoneFill
        ctx.fillRect(left, 2, right - left, height - 4)
        ctx.strokeStyle = colors.zoneStroke
        ctx.strokeRect(Math.round(left) + 0.5, 2.5, Math.round(right - left) - 1, height - 5)
        if (right - left > 36) {
          ctx.save()
          ctx.beginPath()
          ctx.rect(left + 4, 0, right - left - 8, height)
          ctx.clip()
          ctx.fillStyle = colors.zoneStroke
          ctx.textBaseline = 'bottom'
          ctx.fillText(state.zone.name, Math.max(left, 0) + 6, height - 5)
          ctx.restore()
        }
      }
    }

    // Playhead.
    const px = Math.round(timeToX(view, state.time, width)) + 0.5
    if (px >= -6 && px <= width + 6) {
      ctx.strokeStyle = colors.playhead
      ctx.fillStyle = colors.playhead
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.moveTo(px, 0)
      ctx.lineTo(px, height)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(px - 4.5, 0)
      ctx.lineTo(px + 4.5, 0)
      ctx.lineTo(px, 6)
      ctx.closePath()
      ctx.fill()
    }
  }

  function updateReadout(): void {
    frameEl.textContent = String(timeToFrame(state.time, state.fps))
    if (!state.range) {
      rangeEl.textContent = ''
      return
    }
    const first = timeToFrame(state.range.start, state.fps)
    const last = timeToFrame(state.range.end, state.fps)
    rangeEl.textContent = `${first}–${last} · ${formatFps(state.fps)} fps${state.normalized ? ' · rebased' : ''}`
    rangeEl.title = state.normalized
      ? 'Start frames were more than 100 frames apart, so every animation was rebased to the earliest start frame.'
      : 'Loop range: earliest first keyframe to latest last keyframe.'
  }

  function updateButtons(): void {
    playBtn.classList.toggle('playing', state.playing)
    loopBtn.classList.toggle('active', state.loop)
    loopBtn.setAttribute('aria-pressed', String(state.loop))
    loopBtn.title = state.loop ? 'Loop: on' : 'Loop: off'
  }

  function refresh(): void {
    state = viewer.getTimelineState()
    const visible = state.hasAnimation && state.range !== null
    if (bar.hidden === visible) {
      bar.hidden = !visible
      viewport.classList.toggle('has-timeline', visible)
    }
    if (!visible || !state.range) {
      view = null
      framedFor = ''
      drag = null
      return
    }
    // Frame to the global bounds when the timeline opens and whenever the set
    // of animated objects changes (adding more keeps the same behaviour).
    const signature = animatedSignature()
    if (!view || signature !== framedFor) {
      view = frameView(state.range)
      framedFor = signature
    }
    if (width === 0) resizeCanvas()
    updateButtons()
    updateReadout()
    draw()
  }

  // ===== Pointer input =======================================================

  function localX(e: MouseEvent): number {
    return e.clientX - track.getBoundingClientRect().left
  }

  function overZone(x: number): boolean {
    if (!view || !state.zone) return false
    return x >= timeToX(view, state.zone.start, width) && x <= timeToX(view, state.zone.end, width)
  }

  function scrubTo(x: number): void {
    if (!view) return
    const clamped = Math.min(width, Math.max(0, x))
    viewer.setAnimationTime(snapToFrame(xToTime(view, clamped, width), state.fps))
    state = viewer.getTimelineState()
    updateReadout()
    draw()
  }

  track.addEventListener('pointerdown', (e) => {
    if (!view || drag) return
    const x = localX(e)
    if (e.button === 1) {
      e.preventDefault() // no middle-click autoscroll
      drag = { kind: 'pan', startX: x, startView: view }
    } else if (e.button === 0 && e.ctrlKey) {
      // Sliding needs the object selected in the outliner (its zone visible).
      if (!state.zone || !overZone(x)) return
      drag = { kind: 'slide', id: state.zone.id, startX: x, startOffset: state.zone.offset }
    } else if (e.button === 0) {
      const resume = state.playing
      if (resume) viewer.setAnimationPlaying(false)
      drag = { kind: 'scrub', resume }
      scrubTo(x)
    } else {
      return
    }
    track.setPointerCapture(e.pointerId)
    track.classList.toggle('sliding', drag.kind === 'slide')
    draw()
  })

  track.addEventListener('pointermove', (e) => {
    if (!view) return
    const x = localX(e)
    if (!drag) {
      const hot = e.ctrlKey && overZone(x)
      if (hot !== zoneHot) {
        zoneHot = hot
        track.classList.toggle('zone-hot', hot)
        draw()
      }
      return
    }
    if (drag.kind === 'scrub') {
      scrubTo(x)
    } else if (drag.kind === 'slide') {
      const span = view.end - view.start
      viewer.setObjectTimeOffset(drag.id, drag.startOffset + ((x - drag.startX) / width) * span)
    } else {
      const span = drag.startView.end - drag.startView.start
      view = panView(drag.startView, (-(x - drag.startX) / width) * span)
      draw()
    }
  })

  function endDrag(e: PointerEvent): void {
    if (!drag) return
    const finished = drag
    drag = null
    if (track.hasPointerCapture(e.pointerId)) track.releasePointerCapture(e.pointerId)
    track.classList.remove('sliding')
    if (finished.kind === 'scrub' && finished.resume) viewer.setAnimationPlaying(true)
    draw()
  }
  track.addEventListener('pointerup', endDrag)
  track.addEventListener('pointercancel', endDrag)

  track.addEventListener('pointerleave', () => {
    if (drag || !zoneHot) return
    zoneHot = false
    track.classList.remove('zone-hot')
    draw()
  })

  // Wheel: zoom the visible time bounds, anchored at the cursor.
  track.addEventListener(
    'wheel',
    (e) => {
      if (!view || !state.range || e.deltaY === 0) return
      e.preventDefault()
      const x = localX(e)
      const length = Math.max(state.range.end - state.range.start, 1 / state.fps)
      view = zoomView(
        view,
        xToTime(view, x, width),
        e.deltaY > 0 ? ZOOM_STEP : 1 / ZOOM_STEP,
        MIN_VISIBLE_FRAMES / state.fps,
        Math.max(length * 50, 120)
      )
      draw()
    },
    { passive: false }
  )

  // Double-click frames the whole animation again. (The viewport's own
  // double-click opens a file — never let this one reach it.)
  bar.addEventListener('dblclick', (e) => {
    e.stopPropagation()
    if (e.target !== canvas && e.target !== track) return
    if (!state.range) return
    view = frameView(state.range)
    draw()
  })
  track.addEventListener('auxclick', (e) => e.preventDefault())
  bar.addEventListener('contextmenu', (e) => e.preventDefault())

  // ===== Transport ===========================================================

  playBtn.addEventListener('click', () => {
    viewer.setAnimationPlaying(!viewer.getTimelineState().playing)
    playBtn.blur()
  })
  loopBtn.addEventListener('click', () => {
    viewer.setAnimationLoop(!viewer.getTimelineState().loop)
    loopBtn.blur()
  })

  // Space toggles playback while the timeline is on screen.
  document.addEventListener('keydown', (e) => {
    if (e.code !== 'Space' || e.repeat || bar.hidden) return
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const focused = document.activeElement as HTMLElement | null
    const tag = focused?.tagName
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return
    if (document.querySelector('.modal-overlay:not([hidden]):not([style*="display:none"]):not([style*="display: none"])')) return
    e.preventDefault()
    // A focused button would also "click" on the key's release — drop focus.
    if (tag === 'BUTTON') focused?.blur()
    viewer.setAnimationPlaying(!viewer.getTimelineState().playing)
  })

  // ===== Wiring ==============================================================

  new ResizeObserver(() => {
    if (bar.hidden) return
    resizeCanvas()
    draw()
  }).observe(track)

  viewer.onSceneChange(refresh)
  viewer.onAnimationTick(() => {
    if (bar.hidden) return
    state = viewer.getTimelineState()
    updateReadout()
    draw()
  })

  refresh()
  // The tick labels are canvas text: redraw once the mono webfont has loaded,
  // or they keep the fallback face until something else triggers a draw.
  void document.fonts?.ready.then(() => {
    if (!bar.hidden) draw()
  })
  return { refresh }
}
