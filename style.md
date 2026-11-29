# AssetViewer style

AssetViewer's interface is an application of **Tech Moca**: graphite console,
greige ink, condensed chrome. Tech Moca is the source of truth for colour, type,
shape and motion. This document records how AssetViewer applies it and where it
departs from it. It replaces the 0.5.0 "Windows 11, teal and amber" design system.

- Tokens: `src/renderer/styles/tokens.css`
- Components: `src/renderer/styles/app.css`
- Fonts: `src/renderer/styles/fonts.css` and `src/renderer/styles/fonts/`

## Where the tokens come from

The `--tm-*` tokens in `tokens.css` are copied from Tech Moca's dark theme under
their own names, with their values unchanged. Change a value in Tech Moca first,
then here. Only the tokens the app uses are copied. `--space-*` and `--z-*` are
AssetViewer's own layout tokens.

Only the dark theme ships. The token names leave room for a light theme later.

## Layout

Fixed, and not part of the theme: a 36 px title bar, a 260 px sidebar on the right,
a 24 px status bar, and the viewport in what remains. Minimum window 900 x 600.

## Surfaces

One neutral charcoal; a panel lifts by a single shade.

| Surface | Token | Value | Used for |
|---|---|---|---|
| Floor | `--tm-bg` | `#141414` | window, title bar, status bar, notes inside modals |
| Raised | `--tm-bg-raised` | `#1b1b1b` | sidebar, modals, popups, inputs, widgets floating over the viewport |
| Sunken | `--tm-bg-sunken` | `#101010` | viewport, toggle and timeline tracks |
| Hover | `--tm-bg-hover` | `#232323` | hover fills, progress track |
| Selected | `--tm-accent-wash` | `#262626` | selected outliner row |

Widgets over the viewport (toolbar, polycount chip, round controls, timeline,
toast) are opaque raised surfaces with a hairline. There is no glass blur.

## Lines

Hairlines only, 1 px.

| Token | Value | Used for |
|---|---|---|
| `--tm-line` | `#2c2c2c` | input, button and widget borders; slider track; toolbar separator |
| `--tm-line-soft` | `#222222` | panel dividers, bar edges |
| `--tm-line-hover` | `#5f5c57` | border on hover; dashed drop targets |

Dashed borders mean blocked, empty, or a drop target, and nothing else: a
capability-disabled export button, the drag overlay, the add-to-scene zone, an
empty state.

## Text

| Token | Value | Contrast on floor | Used for |
|---|---|---|---|
| `--tm-text` | `#e6e3de` | 14.4:1 | body, titles, values |
| `--tm-text-dim` | `#9b978f` | 6.3:1 | labels, secondary text, panel headers, status bar |
| `--tm-text-faint` | `#6f6b64` | 3.5:1 | timeline range and ticks, chevrons, idle icons, "not set" |
| `--tm-text-disabled` | `#4a4741` | | disabled only |

**Deviation from Tech Moca, on purpose.** Tech Moca sets eyebrows in faint and the
status bar in faint at 80% opacity. In AssetViewer the panel headers are the
sidebar's navigation and the status bar carries live values, so panel headers,
modal section titles, About labels and status-bar values use `--tm-text-dim` at
full opacity. Faint is kept for things that are not read as content.

## Accent, focus, status

- **Accent** `--tm-accent` `#e6e3de`, with `--tm-accent-ink` `#141414` on top of it.
  Off-white, never a hue. It fills the primary button, the selected tool in the
  toolbar, a switch that is on, and the slider thumb.
- **Focus** `--tm-focus` `#b5a68c`, a quiet sand and the only warmth. It draws focus
  rings, marks a toggled-on button (grid, auto-rotate, traverse, loop, re-apply),
  and marks things in progress (export spinner and progress bar, traverse speed).
  `--tm-selection` is the same sand at 28%: text selection, the timeline's
  slidable zone, the hot add-to-scene zone.
- **Status** `--tm-ok` `#8db592`, `--tm-warn` `#c9b07e`, `--tm-error` `#c9827a`, each
  with a tinted `-bg` and `-line` for notes.

No blue, no teal, no orange, no gradients, no glow. The one gradient in the
stylesheet draws the select chevron, as Tech Moca does.

One exception to "no blue", inside the viewport only (0.6.0): the **SpaceMouse
HUD**. While a SpaceMouse holds the camera, a small label reading "Space Mouse"
sits in the viewport's top right corner: `rgba(16, 34, 78, 0.72)` fill,
`rgba(110, 150, 230, 0.35)` border, `#d6e2ff` text. It marks a different input
device owning the camera, so it is meant to look like nothing else in the
interface. It is flat like the rest (no glow, no gradient), appears on capture
and fades out over 200 ms on release. Blue stays out of the chrome.

## Type

Three families, shipped with the app under the SIL Open Font License 1.1. Nothing
is fetched from the network. The licence texts are in `fonts/` beside
`index.html` in the built app (`public/fonts/` in the repository).

| Family | Role |
|---|---|
| Saira Condensed (300, 500) | display: brand, tabs, modal and notice titles |
| Inter (variable) | body |
| JetBrains Mono (variable) | labels, numbers, file names, status |

| Size | Token | Used for |
|---|---|---|
| 10 px | `--tm-fs-micro` | badges, extension chips, state labels, timeline range |
| 10.5 px | `--tm-fs-label` | field labels, panel headers, status bar |
| 11 px | `--tm-fs-meta` | file name, slider values, polycount, `kbd` |
| 12 px | `--tm-fs-small` | dense rows, hints, small buttons, selects, toggles |
| 13 px | `--tm-fs-body` | body |
| 14 px | `--tm-fs-tab` | brand and tabs (Saira 500, caps) |
| 17 px | `--tm-fs-d5` | notice titles |
| 21 px | `--tm-fs-d4` | modal titles, empty-state title |

Rules: nothing below 10 px; display type is never bold or italic; capitals come
from `text-transform`, not from typed capitals. Labels are mono, caps, tracked
`0.08em`; panel headers `0.12em`; display caps `0.06em`.

## Shape

| Radius | Token | Used for |
|---|---|---|
| pill | `--tm-r-pill` | buttons in modals, the primary button, badges, chips, the toolbar, switches, the toast |
| 50% | | icon buttons: tools, viewport controls, timeline, status bar, outliner |
| 10 px | `--tm-r-card` | modals, popups, the timeline bar, the drag overlay |
| 8 px | `--tm-r` | selects, notes, the export and orientation button grids |
| 6 px | `--tm-r-sm` | outliner and association rows, the timeline track |
| 4 px | `--tm-r-xs` | `kbd` |

Two exceptions to "buttons are pills": the title-bar caption buttons stay
46 x 36 full-height rectangles, the Windows convention, and the export and
orientation buttons sit in dense grids and read as a keypad, so they are 8 px.

## Depth

Only things that float cast a shadow: the export menu and the toast
(`--tm-shadow-float`), modals and the export popup (`--tm-shadow-modal`). Modal
backdrops are `--tm-backdrop`.

## Motion

120 ms for hover and colour (`--tm-t-fast`), 140 ms for switch knobs
(`--tm-t-switch`), 160 ms for toasts and overlays (`--tm-t-fade`). No bounce.

## Focus and keyboard

- Every control shows a sand focus ring: a 2 px outline, 1 px on buttons. Selects
  show it as their border. Inside clipped containers the ring is inset.
- Sidebar switches are real checkboxes, visually hidden, not `display: none`, so
  they stay in the tab order. A mouse click on one does not keep focus.
- Settings switches are buttons with `role="switch"`.
- A modal owns the keyboard while it is open: viewport shortcuts are off, Tab is
  trapped in the Settings window, and Escape closes Help and Settings. No modal is
  ever taller than the window; a long one scrolls.

## Viewport colours

The 3D view is not chrome, but it follows the palette so that no other hue appears.

- Background presets: Dark `#101010` (the default, the Tech Moca viewer well),
  Stone `#5F5C57`, Greige `#ECE9E2`. They display as exactly these colours and do
  not move with exposure or tone mapping.
- Grid: `#5f5c57` centre lines, `#2c2c2c` lines. Selection box: sand.
- The transform gizmo keeps red, green and blue for its axes. That is a convention,
  not chrome.
- The SpaceMouse HUD is dark blue (see "Accent, focus, status").

## Copy

Plain, short, exact. Buttons are verbs. Errors say what to do. No exclamation
marks. A status line says what is true now ("Gamepad navigation is off."), and a
warning says what will happen before it does ("2 will be taken from another app.").
