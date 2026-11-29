// 0.6.0: a number field that is typed into or scrubbed.
//
//   click            text entry — commit on Enter or on leaving the field;
//                    text that is not a number keeps the previous value
//   press and drag   scrub — right / up increases, left / down decreases
//   Alt              fine steps (x0.1)      Shift   coarse steps (x5)
//
// The value logic is pure (tests/scrubField.test.ts); `attachScrubField` is
// the thin DOM part.

export interface ScrubSpec {
  /** One step at normal speed. */
  step: number
  min: number
  max: number
  /** Whole numbers only. */
  integer?: boolean
}

export interface ScrubModifiers {
  alt: boolean
  shift: boolean
}

export const SCRUB_FINE_FACTOR = 0.1
export const SCRUB_COARSE_FACTOR = 5
/** Pointer travel for one step. */
export const SCRUB_PX_PER_STEP = 4
/** Travel under this is a click (text entry), not a scrub. */
export const SCRUB_CLICK_SLOP_PX = 3

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/** Digits after the point that a step of this size needs. */
function decimalsFor(step: number): number {
  if (!(step > 0) || step >= 1) return 0
  return Math.min(6, Math.ceil(-Math.log10(step) - 1e-9))
}

/** Alt wins over Shift when both are held. */
export function scrubFactor(mods: ScrubModifiers): number {
  return mods.alt ? SCRUB_FINE_FACTOR : mods.shift ? SCRUB_COARSE_FACTOR : 1
}

/**
 * The value after dragging (dx, dy) pixels from where the value was `start`.
 * Screen y grows downward, so "up" is negative dy: travel = dx − dy.
 */
export function scrubValue(
  start: number,
  dx: number,
  dy: number,
  mods: ScrubModifiers,
  spec: ScrubSpec
): number {
  const stepSize = spec.step * scrubFactor(mods)
  const travel = (dx - dy) / SCRUB_PX_PER_STEP
  // Whole steps, counted toward zero, so the value does not move until the
  // pointer has travelled a full step in either direction.
  const steps = travel < 0 ? Math.ceil(travel) : Math.floor(travel)
  let value = start + steps * stepSize
  if (spec.integer) {
    value = Math.round(value)
  } else {
    const decimals = Math.max(decimalsFor(stepSize), decimalsFor(spec.step))
    value = Number(value.toFixed(decimals))
  }
  return clamp(value, spec.min, spec.max)
}

/** Typed text → value; anything that is not a number keeps `previous`. */
export function parseFieldText(text: string, previous: number, spec: ScrubSpec): number {
  const trimmed = text.trim().replace(',', '.')
  if (trimmed === '' || !/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(trimmed)) return previous
  const parsed = Number(trimmed)
  if (!Number.isFinite(parsed)) return previous
  return clamp(spec.integer ? Math.round(parsed) : parsed, spec.min, spec.max)
}

/** How a value is shown in the field. */
export function formatFieldValue(value: number, spec: ScrubSpec): string {
  if (spec.integer) return String(Math.round(value))
  // Up to the fine step's precision, without trailing zeros (1, 0.5, 1.25).
  const decimals = decimalsFor(spec.step * SCRUB_FINE_FACTOR)
  return String(Number(value.toFixed(decimals)))
}

export interface ScrubFieldBinding extends ScrubSpec {
  get(): number
  /** `live` while the pointer is still down; the final call has live = false. */
  set(value: number, live: boolean): void
}

export interface ScrubFieldHandle {
  /** Show the current value (unless the user is typing). */
  sync(): void
}

export function attachScrubField(input: HTMLInputElement, binding: ScrubFieldBinding): ScrubFieldHandle {
  let origin: { x: number; y: number; value: number; mods: ScrubModifiers } | null = null
  let scrubbing = false
  let pointerId = -1
  let latest = binding.get()

  const editing = (): boolean => document.activeElement === input
  const show = (value: number): void => {
    input.value = formatFieldValue(value, binding)
  }

  // A press on a field that is not being typed in must not focus it or start
  // a text selection: it may be the start of a scrub.
  input.addEventListener('mousedown', (e) => {
    if (!editing()) e.preventDefault()
  })

  input.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || editing()) return
    origin = { x: e.clientX, y: e.clientY, value: binding.get(), mods: { alt: e.altKey, shift: e.shiftKey } }
    latest = origin.value
    scrubbing = false
    pointerId = e.pointerId
    input.setPointerCapture(pointerId)
  })

  input.addEventListener('pointermove', (e) => {
    if (!origin || e.pointerId !== pointerId) return
    const dx = e.clientX - origin.x
    const dy = e.clientY - origin.y
    if (!scrubbing) {
      if (Math.abs(dx) + Math.abs(dy) < SCRUB_CLICK_SLOP_PX) return
      scrubbing = true
      input.classList.add('scrubbing')
    }
    // A modifier pressed or released mid-drag re-anchors, so the value does
    // not jump by the distance already travelled at the old step size.
    if (e.altKey !== origin.mods.alt || e.shiftKey !== origin.mods.shift) {
      origin = { x: e.clientX, y: e.clientY, value: latest, mods: { alt: e.altKey, shift: e.shiftKey } }
      return
    }
    const next = scrubValue(origin.value, dx, dy, origin.mods, binding)
    if (next === latest) return
    latest = next
    show(next)
    binding.set(next, true)
  })

  const endPress = (e: PointerEvent, cancelled: boolean): void => {
    if (!origin || e.pointerId !== pointerId) return
    if (input.hasPointerCapture(pointerId)) input.releasePointerCapture(pointerId)
    const wasScrub = scrubbing
    origin = null
    scrubbing = false
    input.classList.remove('scrubbing')
    if (wasScrub) {
      binding.set(latest, false)
      show(binding.get())
    } else if (!cancelled) {
      // A click: type the value.
      input.focus()
      input.select()
    }
  }
  input.addEventListener('pointerup', (e) => endPress(e, false))
  input.addEventListener('pointercancel', (e) => endPress(e, true))

  // Windows gives a lone Alt press to the window menu. While a scrub is
  // running, Alt is only the "fine" modifier.
  const swallowAlt = (e: KeyboardEvent): void => {
    if (scrubbing && e.key === 'Alt') e.preventDefault()
  }
  window.addEventListener('keydown', swallowAlt)
  window.addEventListener('keyup', swallowAlt)

  const commitText = (): void => {
    const next = parseFieldText(input.value, binding.get(), binding)
    if (next !== binding.get()) binding.set(next, false)
    show(binding.get())
  }

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      input.blur() // commits through the blur handler
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      show(binding.get())
      input.blur()
    }
  })
  input.addEventListener('blur', commitText)

  show(binding.get())
  return {
    sync() {
      if (!editing() && !scrubbing) show(binding.get())
    },
  }
}
