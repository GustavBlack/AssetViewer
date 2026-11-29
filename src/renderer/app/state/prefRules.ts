// 0.6.0: small rules that tie one preference's control to another's value.
// Pure, so the sidebar's wiring in main.ts stays a list of bindings
// (tests/prefRules.test.ts).

/**
 * "Blur background" is offered only while the environment is shown as the
 * background. Its stored value is independent of that switch: turning the
 * background off and on again brings the blur back as it was left.
 */
export function blurControlVisible(environmentAsBackground: boolean): boolean {
  return environmentAsBackground
}

/** Whether a blur is actually drawn: needs a background image to blur. */
export function backgroundBlurActive(
  environmentAsBackground: boolean,
  backgroundBlur: boolean,
  environment: string
): boolean {
  return environmentAsBackground && backgroundBlur && environment !== 'none'
}

/** An effect's strength slider follows its switch. */
export function intensityControlEnabled(effectEnabled: boolean): boolean {
  return effectEnabled
}
