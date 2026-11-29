// 0.6.0: a speed-multiplier slider (Settings → Navigation → SpaceMouse).
//
// A multiplier is felt in ratios: ×2 and ×0.5 are the same size of change. The
// slider therefore runs on a log scale — its position is log10 of the gain, so
// 1× sits in the middle and each end is the same factor away. Pure (no DOM);
// tests/gainSlider.test.ts.

/** Slider position (log10 of the gain) → gain, rounded to two decimals and clamped. */
export function gainFromSlider(position: number, min: number, max: number): number {
  if (!Number.isFinite(position)) return 1
  const gain = Math.round(Math.pow(10, position) * 100) / 100
  return Math.min(max, Math.max(min, gain))
}

/** Gain → slider position. */
export function sliderFromGain(gain: number): number {
  return Number.isFinite(gain) && gain > 0 ? Math.log10(gain) : 0
}

/** The slider's `min` / `max` attributes for a gain range, on its 0.01 grid. */
export function gainSliderBounds(min: number, max: number): { min: number; max: number } {
  return { min: Math.floor(Math.log10(min) * 100) / 100, max: Math.ceil(Math.log10(max) * 100) / 100 }
}

export function formatGain(gain: number): string {
  return `${gain.toFixed(2)}×`
}
