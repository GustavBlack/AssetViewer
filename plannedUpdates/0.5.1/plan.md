# AssetViewer 0.5.1 — Tech Moca UI Refresh + Settings Restructure

Status: reviewed, all decisions closed 2026-11-20. No code changed yet.
Target release: **0.5.1**. Base: tag `v0.5.0` (commit `16f52bb`).
Design source: Tech Moca, `<ONI harness>\apps\desktop\src\renderer\src\tech-moca\`
(`css/tokens.css`, `css/components.css`, `css/fonts.css`, `fonts/`) and
`<ONI harness>\docs\design\tech-moca\STYLE-GUIDE.md`.

0.5.1 carries two work items: this plan (the UI refresh) and `plan-rendering.md`
in this folder (PBR Neutral tone mapping, ambient occlusion, bloom). Section 14
says how they fit together.

This revision replaces `plannedUpdates/tech-moca-ui-refresh-plan.md`. Section 13
lists what the review changed and why. Section 4 records the owner's answers to
the five questions the review raised. None are open.

## 1. Short answer

Yes for structure and behavior. It is not a token swap.

The app's colors are mostly centralized in `src/renderer/styles/tokens.css`, but the
legacy token names describe the old palette's roles, and those roles do not line up
with Tech Moca's. Mapping by name would put the sidebar and modals on the wrong
surface, turn the primary button sand, and leave about 40 selectors that need a
hand edit anyway. So the honest scope is one pass over `app.css`, selector by
selector, against the tables in section 6.

What stays: the DOM outside the settings window, panel order, shortcuts, the 36 px
titlebar, the 260 px sidebar, and the 24 px statusbar. What changes: colors, fonts,
type rules, shape, borders, depth, focus visibility. The only layout change is the
settings window.

## 2. Scope

### In scope

- Tech Moca dark palette, typography, shape, borders, and depth for the existing UI.
- Local font files (Saira Condensed, Inter, JetBrains Mono) with OFL licences.
- Visible keyboard focus on every control, and no global shortcuts firing behind an
  open modal.
- Removal of the screenshot button and its unused IPC plumbing.
- A restructured settings window with a horizontal section switcher, real states,
  and a small explanatory strip for file associations.
- Neutral background presets in Visualization, and neutral 3D helper colors
  (grid centre line, selection box).
- Documentation updates (`style.md`, `README.md`, `docs/Website-manifest.md`).
- The 0.5.1 release steps (section 10).

### Out of scope

- Moving panels, changing the sidebar width, changing the titlebar or statusbar
  height, or changing keyboard shortcuts.
- New viewer features, loaders, exporters, or format support. The release's
  rendering change is `plan-rendering.md`, not this plan.
- A light theme toggle. The token file can support light later; this pass ships dark.
- New persisted settings beyond the existing gamepad flags.
- Redesigning the help modal beyond the shared token/type changes.
- Releasing (un-registering) a file association from inside the app. See O1.
- A transparent viewport background. Removed in this release; see O2.
- Detecting that the executable moved since associations were applied.

## 3. Current state

### 3.1 Files that matter

| File | Role |
|---|---|
| `src/renderer/styles/tokens.css` | Color, spacing, type, radius, transition, z-index tokens. |
| `src/renderer/styles/app.css` | 1,313 lines of component styles. |
| `src/renderer/index.html` | Titlebar, viewport, sidebar panels, statusbar, help, confirm, settings. |
| `src/renderer/main.ts` | UI wiring, global shortcuts, settings modal, association apply, screenshot handler. |
| `src/renderer/app/ui/timeline.ts` | Canvas colors and font read once at init. |
| `src/renderer/viewer/ViewerApp.ts` | Background color map, grid and selection-box colors, `takeScreenshot`. |
| `src/main/createWindow.ts` | Window background color and minimum size (900 x 600). |
| `src/main/index.ts` | `renderer:screenshot`, `about:info`, `associations:*` IPC handlers. |
| `src/main/fileAssociations.ts` | `FILE_FAMILIES`, registry ops (pure, tested). |
| `src/preload/index.ts`, `src/renderer/types.d.ts` | Bridge and its types. |
| `src/renderer/app/formats/formatRegistry.ts` | `descriptorFor()`, `FormatCategory`. |
| `style.md`, `README.md`, `docs/Website-manifest.md` | Docs that describe the old look, the screenshot button, and the old background names. |

### 3.2 Token usage in `app.css`

Exact counts (0.5.0): `--color-accent-teal` 22, `--color-accent-teal-dim` 6,
`--color-accent-teal-glow` 3, `--color-accent-orange` 5, `--color-accent-orange-dim` 2,
`--radius-sm` 16, `--radius-md` 5, `--radius-lg` 3. Every one of the 38 accent uses
has a row in section 6.4.

### 3.3 Hardcoded colors to replace

Line numbers are from 0.5.0 and may shift.

| File:line | Current | Replacement |
|---|---|---|
| `app.css:79-80` | `#e81123` close hover, `color: white` | `var(--tm-error-bg)` background, `var(--tm-error)` text |
| `app.css:175` | toolbar shadow | Remove |
| `app.css:207`, `234`, `1020`, `1183` | `rgba(24,24,24,.85)` widgets | Opaque `var(--tm-bg-raised)`, remove `backdrop-filter` |
| `app.css:353` | select chevron data-URI stroke `#71717a` | Tech Moca select chevron (two `linear-gradient`s in `var(--tm-text-faint)`) |
| `app.css:388` | slider thumb shadow | Remove |
| `app.css:511` | export menu shadow | `var(--tm-shadow-float)` |
| `app.css:558` | orange hover wash | Primary button hover, see 6.4 |
| `app.css:649` | `rgba(24,24,24,.92)` drag overlay | `color-mix(in srgb, var(--tm-bg) 92%, transparent)`, remove blur |
| `app.css:680` | `rgba(0,0,0,.6)` modal backdrop | `var(--tm-backdrop)` |
| `app.css:694` | modal shadow | `var(--tm-shadow-modal)` |
| `app.css:800` | export overlay backdrop | `var(--tm-backdrop)` |
| `app.css:816` | export popup shadow | `var(--tm-shadow-modal)` |
| `app.css:887-897` | `--bg-elevated`, `--border`, `--text-primary`, `--accent` with fallbacks | Real tokens; these four variables do not exist, so the fallbacks are what renders today |
| `app.css:1311` | orange drag-add wash | `var(--tm-selection)` |
| `index.html:17-18` | titlebar icon `#5fa093`, `#181818` | `currentColor` (inherits `--tm-text`) and `var(--tm-bg)` |
| `index.html:47-49` | empty-state icon `#525252` | `currentColor`; the parent already sets a color |
| `index.html:394` | drag arrow `#5fa093` | `currentColor`; the parent already sets a color |
| `timeline.ts:61-67` | 3 fallback hexes, 2 teal `rgba()` zone fills, 2 accent fallbacks | See 6.8 |
| `ViewerApp.ts:173`, `215` | `0x181818` initial background | `0x101010` |
| `ViewerApp.ts:1332-1353` | `setBackground`: the `colorMap`, the `transparent` branch, the `0x1e1e24` fallback | See 6.9 |
| `ViewerApp.ts:264` | selection box `0x5fa093` | `0xb5a68c` (sand: selection/focus) |
| `ViewerApp.ts:304` | grid `0x5fa093` centre, `0x262626` lines | `0x5f5c57` centre, `0x2c2c2c` lines |
| `createWindow.ts:32` | `backgroundColor: '#181818'` | `'#141414'` |

Also missing today: `.panel-label` and `.panel-select` (Orientation panel,
`index.html:323-324`) have no CSS at all, so that select renders with the browser's
default styling. They get the form-label and select treatment in this pass.

### 3.4 Screenshot surface

| File:line | What |
|---|---|
| `index.html:357-364` | `#screenshot-btn` markup |
| `main.ts:436-449` | click handler |
| `main.ts:441` | `screenshot:saved` send; no handler exists anywhere |
| `app.css:539-563` | `.screenshot-btn` styles |
| `main/index.ts:192-196` | `renderer:screenshot` IPC handler (`capturePage`) |
| `preload/index.ts:59-60` | `screenshot` bridge |
| `types.d.ts:31` | `electronAPI.screenshot` type |
| `ViewerApp.ts:1505-1511` | `takeScreenshot()` |
| `README.md:25` | splat export row says "copy-original + screenshot" |
| `docs/Website-manifest.md:132`, `155`, `184`, `191`, `274`, `301` | screenshot button and "screenshot out" for splats |

Two facts the first draft missed:

- **The button does not save anything today.** On the normal path the handler gets a
  captured image back, discards it, and sends `screenshot:saved`, which nothing
  listens for. Only when the capture returns null does the canvas fallback download
  a PNG. So the README and the website manifest already promise something the app
  does not do.
- `.screenshot-btn` is also the style of `#confirm-ok` ("Export anyway") and
  `#assoc-apply` ("Apply selected"). The class must survive the button.

### 3.5 Settings window today

One scrolling 460 px panel with three stacked sections: Navigation, Windows file
associations, About. Gaps:

- No section navigation. About is reached by scrolling; Help > About calls
  `scrollIntoView`.
- No focus trap, no backdrop close, no focus restore.
- Global shortcuts keep working behind it. The handler at `main.ts:941` checks for
  typing only on the 1-4 tool keys, so G, W, A, R, F act on the scene while
  Settings, Help, or the export confirm is open.
- `Invert look Y` is enabled even when gamepad navigation is off.
- Association checkboxes always open unchecked, including for families AssetViewer
  already owns. `Apply selected` is always enabled and only ever adds.
- Association state only distinguishes `ours`, `other app`, and `none`. Mixed
  ownership inside a family is reported as `other app`.
- No select all, clear, refresh, or legend for the state column.
- Status messages are plain text, with no ok/warn/error treatment.
- `about-hint` contains a newline in `textContent`, but CSS collapses it to a space.
- No copy control for the executable path.
- No error state if `listAssociationFamilies` or `listAssociations` fails.

Known defects in code this plan does not call (recorded so nobody wires them up
by accident):

- `associations:remove` (`main/index.ts:240-254`) passes the state string `'ours'`
  where `registryOpsForRemoval` expects the ProgID `AssetViewer.<ext>`, so for an
  owned extension it deletes the ProgID but leaves `.ext` pointing at it.
- `regArgsFor` (`fileAssociations.ts:177-180`) turns a delete of the `(Default)`
  value into `reg delete <key> /f`, which deletes the whole `.ext` key rather than
  its default value. It should pass `/ve`.

## 4. Decisions on the review's questions

All five were answered by the owner on 2026-11-20. None are open. The labels O1-O5
are kept because the rest of the plan refers to them.

**O1. Association apply model: additive only.**
The app only adds associations. Unchecking never releases one. Families AssetViewer
already owns show a checked, locked checkbox. Apply is enabled when at least one
family that is not fully owned is checked. Releasing a type stays a manual step for
the user, in Windows Settings > Apps > Default apps or in the other app's own
settings. The section's copy must make clear that the list marks which types to
**add**, and does not manage existing ownership (8.5, 8.8). The two defects in 3.5
stay future work.

**O2. Background presets: three solids.**
Dark `#101010` (default), Stone `#5F5C57`, Greige `#ECE9E2`. Transparent is not
shipped in 0.5.1: it is removed from the select and from `ViewerApp.setBackground`.
It is reviewed again when the screenshot / image-export feature is revisited
(future work). Backgrounds are not persisted, so no migration is involved.

**O3. Screenshot plumbing: removed, except `takeScreenshot()`.**
Delete the `renderer:screenshot` IPC handler, the preload bridge, and the
`electronAPI.screenshot` type. Keep `ViewerApp.takeScreenshot()`. This supersedes
owner answer 4 in section 13 for those three pieces.

**O4. Faint text: dim at full opacity for panel text.**
Panel headers, modal section titles, About labels, and statusbar values use
`--tm-text-dim` at full opacity, with no 80% reduction. `--tm-text-faint` remains
only for the timeline range, tick labels, chevrons, idle icons, and placeholders.
This is an **intentional deviation from Tech Moca**, whose source uses faint for
eyebrows and a faint statusbar at 80% opacity; `style.md` records it as such.
Reason: faint is 3.5:1 on the floor, 3.25:1 on raised surfaces, and 2.6:1 at 80%,
and in AssetViewer these elements are navigation and live values.

**O5. 0.5.0 is signed off.**
0.5.0 has been tested in production. The sign-off note in
`plannedUpdates/0.5.0/changelog.md` is cleared. There is no fix-landing gate before
the reskin. If 0.5.0 findings arrive later, land them as their own commits, as
normal practice.

## 5. Phase 0: baseline and guardrails

1. Create a branch off `v0.5.0`. Commit once per phase (and per sub-step in Phase 1)
   so a visual regression can be bisected. The repo has a single commit today.
2. Capture screenshots at 1400 x 939 and 900 x 600 of six states: empty state,
   loaded model, sidebar with every panel open, settings, help, export confirm.
   Save them under `test-assets/out/ui-baseline-0.5.0/`.
3. Record the bounding boxes of `.titlebar`, `.sidebar`, `.statusbar`, `.viewport`,
   and each `.panel-header` for the layout comparison in Phase 4.

## 6. Phase 1: Tech Moca tokens, fonts, and chrome

### 6.1 Tokens

1. Copy the Tech Moca **dark** block and the shared type/shape/motion block into
   `tokens.css` **under their own `--tm-*` names, values unchanged**. Take only what
   the app uses: surfaces, lines, text, accent, focus, `--tm-selection`, status
   (`ok`/`warn`/`error` with their `-bg` and `-line`), shadows, backdrops, fonts,
   the `--tm-fs-*` scale, tracking, radii, motion. Using the source names keeps one
   vocabulary between the two projects and makes every `--tm-*` reference in this
   plan resolve.
2. Add a comment block at the top naming Tech Moca as the source of truth. Do not
   put the `<ONI harness>\...` path in shipped CSS; `style.md` records where the
   tokens came from.
3. Keep `--space-*` and `--z-*` as they are. They are app layout, all on the 2 px
   grid already.
4. **Transitional aliases.** In the same commit, redefine each legacy token as an
   alias so the app is never half-themed between commits:

   | Legacy token | Alias |
   |---|---|
   | `--color-bg-primary` | `var(--tm-bg)` |
   | `--color-bg-secondary` | `var(--tm-bg-raised)` |
   | `--color-bg-tertiary` | `var(--tm-bg-raised)` |
   | `--color-bg-hover` | `var(--tm-bg-hover)` |
   | `--color-bg-active` | `var(--tm-accent-wash)` |
   | `--color-text-primary` / `-secondary` / `-tertiary` / `-muted` | `var(--tm-text)` / `-dim` / `-faint` / `-disabled` |
   | `--color-accent-teal` | `var(--tm-accent)` |
   | `--color-accent-teal-dim` | `var(--tm-line-hover)` |
   | `--color-accent-teal-glow` | `var(--tm-accent-wash)` |
   | `--color-accent-orange` | `var(--tm-focus)` |
   | `--color-accent-orange-dim` | `color-mix(in srgb, var(--tm-focus) 45%, var(--tm-line))` |
   | `--color-border` / `--color-border-light` | `var(--tm-line)` / `var(--tm-line-hover)` |
   | `--color-status-ready` / `-loading` / `-error` | `var(--tm-ok)` / `var(--tm-warn)` / `var(--tm-error)` |
   | `--font-sans` / `--font-mono` | `var(--tm-font-body)` / `var(--tm-font-mono)` |
   | `--radius-sm` / `-md` / `-lg` | `var(--tm-r-xs)` / `var(--tm-r)` / `var(--tm-r-card)` |
   | `--transition-fast` / `-normal` | `var(--tm-t-fast) var(--tm-ease)` / `var(--tm-t-fade) var(--tm-ease)` |
   | `--bg-dark` | `var(--tm-bg-sunken)` |

   Delete `--bg-midnight`, `--bg-charcoal`, `--bg-slate`, `--bg-light` now. Nothing
   in CSS reads them; the real map is in `ViewerApp.ts`.
5. **The aliases are scaffolding.** Sections 6.3-6.8 move each selector to the
   correct `--tm-*` token. The last commit of Phase 1 deletes every legacy name.
   Check: `grep -rnE -- "--color-|--bg-|--radius-|--font-sans|--font-mono|--transition-" src/renderer`
   returns nothing.

### 6.2 Fonts

Copy from `...\tech-moca\fonts\` into `src/renderer/styles/fonts/`:

- `saira-condensed-latin-300-normal.woff2`
- `saira-condensed-latin-500-normal.woff2`
- `inter-latin-wght-normal.woff2`
- `jetbrains-mono-latin-wght-normal.woff2`

Those four are 122 KB. Recommended in addition, because the titlebar and the
outliner show file names: `inter-latin-ext-wght-normal.woff2` (83 KB) and
`jetbrains-mono-latin-ext-wght-normal.woff2` (15 KB). With `unicode-range` they are
only fetched when a name needs them; without them, names with characters such as
ł, ő, or ş render in two typefaces.

Add `src/renderer/styles/fonts.css` with `@font-face` rules copied from the Tech
Moca `fonts.css` for the files shipped (keep `font-display: swap` and the
`unicode-range` values), paths changed to `./fonts/...`. Link it from `index.html`
before `tokens.css` so Vite bundles and hashes the files.

No CSP change is needed: there is no `font-src`, so fonts fall under
`default-src 'self'`, and the shell is served from `assetviewer://app/`.

Put `LICENSE-inter.txt`, `LICENSE-jetbrains-mono.txt`, and
`LICENSE-saira-condensed.txt` in `public/fonts/` so they land in `dist/fonts/` and
in the packaged app. Mention them in `README.md`.

### 6.3 Surfaces and lines

| Element | Surface | Line |
|---|---|---|
| `body`, `.titlebar`, `.statusbar` | `--tm-bg` | `--tm-line-soft` (titlebar bottom, statusbar top) |
| `.viewport` | `--tm-bg-sunken` | none |
| `.sidebar` (an inspector) | `--tm-bg-raised` | `--tm-line-soft` left |
| `.panel` divider, `.settings-section` rule, `.tool-sep`, `.titlebar-filename` divider | n/a | `--tm-line-soft` |
| `.modal`, `.export-popup`, `.export-mode-menu` | `--tm-bg-raised` | `--tm-line` |
| `.viewport-toolbar`, `.viewport-info`, `.ctrl-btn`, `.timeline`, `.nav-toast` | opaque `--tm-bg-raised` | `--tm-line` |
| Selects and text inputs | `--tm-bg-raised` | `--tm-line`; hover `--tm-line-hover`; focus `--tm-focus` |
| Slider track, toggle track (off), `.export-progress`, `.timeline-track`, spinner ring | `--tm-bg-sunken` | `--tm-line` where there is a border today |
| Secondary buttons (`.export-btn`, `.orient-btn`, `.modal-close`) | transparent | `--tm-line`; hover fill `--tm-bg-hover` |
| `kbd`, `.format-badge` | transparent | `--tm-line` |
| Scrollbar thumb | `--tm-line`; hover `--tm-line-hover` | n/a |

### 6.4 Accent audit (all 38 uses)

Tech Moca rules applied: the accent is off-white and never a hue; a pressed toggle
button uses sand text (`.tm-btn.is-on`); a selected segment uses an accent fill with
ink text (`.tm-seg.is-on`); sand also marks focus and in-progress.

| Selector | Today | New |
|---|---|---|
| `.titlebar-title` | teal text | `--tm-text` |
| `.tool-btn.active` | teal on glow | `--tm-accent` fill, `--tm-accent-ink` icon (segment on) |
| `.ctrl-btn.active` | teal text, teal-dim border | `--tm-focus` text, `color-mix(in srgb, var(--tm-focus) 45%, var(--tm-line))` border (toggle on) |
| `.timeline-btn.active` | teal text | `--tm-focus` (toggle on) |
| Slider thumb (webkit + moz) | teal, 2 px ring | `--tm-accent`, 2 px ring in `--tm-bg-raised`, no shadow |
| `.slider-value` | teal | `--tm-text-dim` |
| Toggle checked: track bg, border, knob | glow, teal-dim, teal | `--tm-accent`, `--tm-accent`, `--tm-accent-ink` |
| `.form-group select:focus` | teal-dim border | `--tm-focus` border |
| `.export-btn:hover` | teal-dim border | `--tm-line-hover` border |
| `.export-mode-item:hover` | teal-dim border-color | drop the declaration; the item has no border |
| `.drag-overlay` border, icon, text | teal | 2 px dashed `--tm-line-hover`; icon `--tm-text-dim`; text `--tm-text` |
| `.modal h3`, `.export-title` | teal | `--tm-text` |
| `.export-spinner` top, `.export-progress-fill` | teal | `--tm-focus` (in progress) |
| `.assoc-state.ours` | teal | `--tm-ok` |
| `.settings-row input` `accent-color` | teal | removed; the rows become switches (8.4) |
| `.speed-hint` | teal | `--tm-focus` |
| `.nav-toast` border | teal | `--tm-line` |
| `.outliner-add:hover` | teal | `--tm-text` |
| `.outliner-row.selected` | glow bg, teal bar | `--tm-accent-wash` bg, 2 px `--tm-accent` bar |
| `.outliner-row.selected .outliner-icon` | teal | `--tm-text` |
| `.outliner-anim` | teal | `--tm-text-dim` (a marker, not a selection state) |
| `.outliner-row:focus-visible` | teal-dim outline | global focus rule (6.7) |
| `.panel-header span` | orange | see 6.5 and O4 |
| `.screenshot-btn` (primary button) | orange outline + text | `--tm-accent` fill and border, `--tm-accent-ink` text, weight 600; hover `--tm-accent-strong` |
| `.timeline-frame` | orange | `--tm-text` |
| `.export-btn.disabled-reason:hover` | orange-dim border | `--tm-line-hover` (stays dashed) |
| `.drag-add-zone` | orange text, orange-dim dashed | `--tm-text-dim` text, 1.5 px dashed `--tm-line-hover` |
| `.drag-add-zone.hot` | orange wash, solid | `--tm-selection` fill, solid `--tm-focus` border, `--tm-text` text |

### 6.5 Type

Use the Tech Moca scale: 13 px body, **12 px for dense rows, hints, and small
buttons**, 11 px mono meta, 10.5 px mono labels, 10 px micro. Nothing below 10 px.
Display type (Saira Condensed) is never below 14 px for tabs and brand and 17 px
for titles, never bold, never italic. Caps come from `text-transform`, not typed.

| Selector | Treatment |
|---|---|
| `body` | Inter 400, 13 px / 1.45, `--tm-text` |
| `.titlebar-title` | Saira Condensed 500, 14 px, caps, +0.06em, `--tm-text` |
| `.titlebar-filename` | JetBrains Mono 400, 11 px, `--tm-text-dim` |
| `.panel-header span` | JetBrains Mono 500, 10.5 px, caps, +0.12em, `--tm-text-dim` (O4); hover `--tm-text` |
| `.form-group label`, `.panel-label` | JetBrains Mono 500, 10.5 px, caps, +0.08em, `--tm-text-dim` |
| `.form-group select`, `.panel-select` | Inter 400, 12 px, `--tm-text` |
| `.slider-value` | JetBrains Mono 400, 11 px, tabular, `--tm-text-dim` |
| `.toggle-label` | Inter 400, 12 px, `--tm-text` |
| `.export-btn`, `.export-mode-item`, `.orient-btn`, `.modal-close` | Inter 400, 12 px, `--tm-text-dim`; hover `--tm-text` |
| Primary button | Inter 600, 12 px, `--tm-accent-ink` |
| `.export-hint`, `.about-note`, `.confirm-message`, `.assoc-status` | Inter 400, 12 px / 1.45, `--tm-text-dim` |
| `.outliner-row` | Inter 400, 12 px; idle `--tm-text-dim`, selected `--tm-text` |
| `.empty-state-title` | Saira Condensed 300, 21 px, `--tm-text` |
| `.empty-state-subtitle` | Inter 400, 13 px, `--tm-text-dim` |
| `.format-badge` | JetBrains Mono 400, 10 px, caps, pill, `--tm-text-dim` |
| `.viewport-info` | JetBrains Mono 400, 11 px, `--tm-text-dim` |
| `.nav-toast` | JetBrains Mono 400, 12 px, `--tm-text` |
| `.drag-overlay p` | Saira Condensed 500, 17 px, `--tm-text` |
| `.drag-add-zone` | Inter 400, 13 px |
| `.modal h3` | Saira Condensed 500, 21 px, `--tm-text` |
| `.modal-section-title` | JetBrains Mono 500, 10.5 px, caps, +0.08em, `--tm-text-dim` (O4) |
| `.shortcut-row` | Inter 400, 12 px, `--tm-text-dim`; `kbd` JetBrains Mono 400, 11 px, `--tm-text` |
| `.export-title` | Saira Condensed 500, 17 px, `--tm-text` |
| `.export-subtitle` | Inter 400, 12 px, `--tm-text-dim` |
| `.statusbar` | JetBrains Mono 400, 10.5 px; values `--tm-text-dim`, no opacity (O4) |
| `.timeline-frame` | JetBrains Mono 500, 12 px, tabular, `--tm-text` |
| `.timeline-range` | JetBrains Mono 400, 10 px, `--tm-text-faint` |
| `.assoc-state` | JetBrains Mono 500, 10 px, caps, status color |
| `.about-label` | JetBrains Mono 500, 10.5 px, caps, `--tm-text-dim` (O4) |
| `.about-grid` values | JetBrains Mono 400, 12 px, `--tm-text` |

Inter is wider than Segoe UI. "Show environment as background" is the longest
sidebar label; if it wraps at 260 px, shorten the label to "Environment as
background" rather than shrinking type.

### 6.6 Shape, depth, motion

- Pill (`--tm-r-pill`): `.modal-close`, the primary button, `.format-badge`,
  `.viewport-toolbar` (a segmented control), toggle tracks, `.nav-toast`, the new
  settings chips and copy pill.
- Circular: `.tool-btn`, `.ctrl-btn`, `.timeline-btn`, `.statusbar-btn`,
  `.outliner-add`, `.outliner-remove`.
- **Not pills:** `.titlebar-btn` stays a 46 x 36 full-height rectangle (the Windows
  caption convention). `.export-btn` and `.orient-btn` sit in dense grids and read
  as a keypad; they use `--tm-r` (8 px).
- Inputs and selects: `--tm-r` (8 px). Cards, modals, popups, the timeline bar:
  `--tm-r-card` (10 px). `kbd`: `--tm-r-xs` (4 px).
- Remove `backdrop-filter` from `.viewport-info`, `.ctrl-btn`, `.timeline`,
  `.nav-toast`, and `.drag-overlay`.
- Shadows only on things that float: `.export-mode-menu` and `.nav-toast`
  (`--tm-shadow-float`), `.modal` and `.export-popup` (`--tm-shadow-modal`). Remove
  the toolbar and slider-thumb shadows.
- Dashed borders only for blocked, empty, or drop-target states:
  `.export-btn.disabled-reason`, the drag overlay, the drag-add zone, and the new
  empty panel in settings.
- No gradients (the select chevron's two `linear-gradient` triangles are the one
  allowed use, as in the source), no glow, no blue.
- Motion: `--tm-t-fast` 120 ms for hover, `--tm-t-switch` 140 ms for switch knobs,
  `--tm-t-fade` 160 ms for toasts and overlays. No bounce. Replace the two literal
  `0.3s ease` opacity transitions (`.speed-hint`, `.nav-toast`) with `--tm-t-fade`.

### 6.7 Focus and keyboard reachability

`app.css` has three focus rules today (`select:focus`, `.outliner-row`,
`.outliner-remove`). Everything else has no visible focus.

1. Add the Tech Moca global rule to `tokens.css`:
   `:focus-visible { outline: 2px solid var(--tm-focus); outline-offset: 2px; }`
   Buttons use a 1 px outline at the same offset, as in the source. Inside
   `overflow: hidden` containers (`.outliner-row`, `.timeline-track`) use a negative
   offset so the ring is not clipped. Remove `outline: none` from
   `.form-group select:focus` only where a border-color change replaces it.
2. Sidebar toggles hide their checkbox with `display: none`, which removes them
   from the tab order. Replace it with a visually-hidden input (`position: absolute;
   opacity: 0; width: 1px; height: 1px`) and add
   `.toggle-label input:focus-visible + .toggle-track { outline: ... }`.
3. Add `::selection { background: var(--tm-selection); color: inherit; }`.

### 6.8 Timeline canvas

`timeline.ts` reads its colors and font once in `initTimeline`.

| Key | Today | New |
|---|---|---|
| `text` | `--color-text-tertiary` / `#737373` | `--tm-text-faint` / `#6f6b64` |
| `tick` | `--color-border-light` / `#4d4d4d` | `--tm-line-hover` / `#5f5c57` |
| `tickMinor` | `--color-border` / `#383838` | `--tm-line` / `#2c2c2c` |
| `zoneFill` | `rgba(95,160,147,.22)` | `--tm-selection` / `rgba(181,166,140,.28)` |
| `zoneFillHot` | `rgba(95,160,147,.34)` | `rgba(181,166,140,.40)` |
| `zoneStroke` | `--color-accent-teal` / `#5fa093` | `--tm-focus` / `#b5a68c` |
| `playhead` | `--color-accent-orange` / `#cf8b5e` | `--tm-accent` / `#e6e3de` |
| `monoFont` | `--font-mono` | `--tm-font-mono` |

The canvas draws before JetBrains Mono has loaded and does not redraw on its own.
After `document.fonts.ready`, redraw the timeline once.

### 6.9 Background presets and 3D helpers

Per O2. Update the `index.html` options and `ViewerApp.setBackground` together.
The `viewerState` default stays `dark`.

| Value | Label | Color |
|---|---|---|
| `dark` (default) | Dark | `#101010` |
| `stone` | Stone | `#5F5C57` |
| `greige` | Greige | `#ECE9E2` |

Remove `midnight`, `charcoal`, `slate`, `light`, and `transparent` from the select.
In `setBackground`, replace the map with the three values above, delete the
`transparent` branch, and make the fallback `0x101010`. Leave the renderer's
`alpha: true` as it is; changing it is not part of this release. Grid and
selection-box colors change as listed in 3.3. Transform-gizmo axis colors stay:
red/green/blue there is a convention, not chrome.

Check the grid on Greige: `0x2c2c2c` lines on `#ECE9E2` are strong. If they
dominate, that is existing behavior on the old Light preset too; note it, do not
fix it in this release.

## 7. Phase 2: remove the screenshot button

1. Remove the button markup from `index.html`.
2. Remove the click handler from `main.ts`, including the `screenshot:saved` send.
3. Rename `.screenshot-btn` to `.primary-btn` in `app.css` and on `#confirm-ok` and
   `#assoc-apply`, and fix the stale `/* Screenshot button */` comment above
   `.export-actions`. The class is restyled in 6.4 anyway, so the rename is free.
   The old rule's `margin: var(--space-md)` existed for the sidebar button; drop it
   and check the two remaining buttons' spacing.
4. Per O3: delete the `renderer:screenshot` handler (`main/index.ts:192-196`), the
   `screenshot` bridge (`preload/index.ts:59-60`), and the `electronAPI.screenshot`
   type (`types.d.ts:31`). Keep `ViewerApp.takeScreenshot()` with the comment
   "No UI since 0.5.1. Revisit with the image-export feature."
5. `README.md:25`: the splat export cell becomes "copy-original".
6. `docs/Website-manifest.md`: remove section 7 (Screenshot button) and the
   screenshot mentions on lines 132, 184, 274, and 301; update the background list
   on lines 74 and 155 and the palette table at 112-114.
7. Search the tree for `screenshot`. Expected remaining hits:
   `ViewerApp.takeScreenshot()`, the splat loader comment, and the QA scripts' CDP
   capture calls.

## 8. Phase 3: settings window restructure

### 8.1 Goals

- One section visible at a time, with a horizontal section switcher.
- Every choice has a visible consequence and a real state.
- No dead controls, no always-enabled Apply, no ambiguous ownership.
- Keyboard and screen-reader behavior that matches a modal.

### 8.2 Wireframe

```
┌─ Settings ──────────────────────────────────────────────┐
│ SETTINGS                                                │
│ [NAVIGATION] [FILE ASSOCIATIONS] [ABOUT]                │
│ ─────────────────────────────────────────────────────── │
│ Some accessories identify as gamepads, so this is       │
│ off until you turn it on.                               │
│ Gamepad navigation                         [switch]     │
│ Invert look Y                              [switch]     │
│ Only applies while gamepad navigation is on.            │
│ ┌ note ───────────────────────────────────────────────┐ │
│ │ Gamepad navigation is off.                          │ │
│ └─────────────────────────────────────────────────────┘ │
│ [Reset navigation settings]                             │
│ ─────────────────────────────────────────────────────── │
│                                             [Close]     │
└─────────────────────────────────────────────────────────┘
```

Associations pane:

```
│ Tick the types to add. Applying never removes one.      │
│ ① Pick types ── ② Add ── ③ Confirm in Windows           │
│ [Select all] [Clear] [Refresh]                          │
│ ┌ scrolls ────────────────────────────────────────────┐ │
│ │ MESH                                                │ │
│ │ [ ] OBJ                              NOT SET        │ │
│ │     .obj                                            │ │
│ │ [x] STL                              OWNED    (locked)│
│ │     .stl                                            │ │
│ │ SCENE                                               │ │
│ │ [ ] FBX                              OTHER APP      │ │
│ │     .fbx                                            │ │
│ │ [-] USD                              PARTLY OWNED   │ │
│ │     .usd .usda .usdc .usdz                          │ │
│ └─────────────────────────────────────────────────────┘ │
│ ── pinned ───────────────────────────────────────────── │
│ 2 types to add. 1 will be taken from another app.       │
│                                         [Add selected]  │
│ ─────────────────────────────────────────────────────── │
│                                             [Close]     │
```

About pane:

```
│ VERSION        0.5.1                                    │
│ ELECTRON       33.x                                     │
│ NODE           20.x                                     │
│ MODE           Installed                                │
│ EXECUTABLE     C:\...\AssetViewer.exe        [Copy]     │
│ Associations point at this executable. If you move it,  │
│ apply the associations again.                           │
```

### 8.3 Structure

- Keep the width: `max-width: 460px`. Keep `max-height: 80vh`.
- The modal becomes a flex column: header (title + tabs), one scrolling pane, an
  optional pinned action bar owned by the pane, and the footer. **Only the pane
  scrolls.** The modal itself no longer has `overflow-y: auto`.
- Header: `SETTINGS` in Saira Condensed 500, 21 px. Tabs use the Tech Moca tab:
  Saira Condensed 500, 14 px, caps, +0.06em, `--tm-text-dim`; active tab
  `--tm-text` with a 2 px `--tm-accent` underline.
- Footer: `Close`, a secondary button.
- The associations pane's status line and `Apply selected` live in the pinned
  action bar, so they stay visible while the 20-row list scrolls. At the 900 x 600
  minimum the modal is 480 px tall and the list shows four to five rows.
- Rename `.about-modal` to `.settings-modal` in CSS; nothing else uses it.

### 8.4 Navigation section

- Intro: one sentence on why gamepad navigation is opt-in.
- `Gamepad navigation` switch. Applies instantly and persists, as today.
- `Invert look Y` switch. Disabled while gamepad navigation is off, with the hint
  "Only applies while gamepad navigation is on." Its stored value is kept.
- Switches follow `.tm-switch`: a real `button role="switch"` with `aria-checked`,
  or the visually-hidden checkbox pattern from 6.7. Either way they are focusable.
- Status note with real states, from the existing `navGamepadStatusText()` inputs:
  - Off: neutral note, "Gamepad navigation is off."
  - Enabled, no pad: warn note, "Enabled. No gamepad connected."
  - Connected: ok note, "Connected: <id>."
  - Non-standard: warn note, "Ignored. Non-standard mapping: <id>."
- `Reset navigation settings`: a quiet secondary button. It sets both flags to
  their defaults by running the same code path as switching gamepad navigation off
  (`gamepadNav.disable()`, the hand-back to Orbit, `persistSettings()`), then
  refreshes the section. It uses the existing `settingsStore` shape; no migration.

### 8.5 File associations section

Model: additive only (O1). No main-process or IPC change. The list marks which
types to add. It never releases one, and the copy has to say so.

- Intro: "Tick the file types you want AssetViewer to open from Explorer. Applying
  only adds them; it never removes one." Then one line on per-user associations
  and the Windows confirmation.
- The primary button reads `Add selected`. It keeps the id `assoc-apply`, and this
  plan still calls the action "Apply".
- Strip: three numbered steps on one line, HTML/CSS, numbered circles joined by a
  hairline (`.tm-steps` look, laid out horizontally). Not an image.
- Group by `descriptorFor(family.extensions[0]).category`, in the app's order.
  With the 0.5.0 registry that gives:
  - Mesh (9): OBJ, STL, PLY, 3MF, 3DS, DXF, VTK, AMF, OFF
  - Scene (5): GLB / glTF, FBX, USD, Collada, VRML
  - CAD (4): Rhino 3DM, STEP, IGES, IFC
  - Point cloud (1): LAS / LAZ
  - Splat (1): Gaussian Splat

  PLY and DXF sit under Mesh because that is what the registry says. Group headings
  are mono eyebrows. A family whose first extension has no descriptor goes in a
  last group, "Other", so nothing can disappear.
- Row: checkbox and family label on the first line, state badge right-aligned;
  extension chips on the second line. The family labels from `FILE_FAMILIES` are
  used as they are. If "USD (usd/usda/usdc/usdz)" is shortened to "USD" because the
  chips now carry the extensions, change it in `fileAssociations.ts` and check
  `tests/fileAssociations.test.ts`.
- Ownership, per family, from the per-extension states:

  | State | Rule | Badge | Checkbox |
  |---|---|---|---|
  | owned | every extension is `ours` | `OWNED`, `--tm-ok` | checked, disabled |
  | partly owned | some but not all are `ours` | `PARTLY OWNED`, `--tm-warn` | `indeterminate`; clicking checks it |
  | other app | none `ours`, at least one `other:*` | `OTHER APP`, `--tm-text-dim` | unchecked |
  | not set | every extension is `none` | `NOT SET`, `--tm-text-faint` | unchecked |

  A disabled owned row carries the title "Owned by AssetViewer. To give it to another
  app, use Windows Settings > Apps > Default apps or that app's own settings."
- Pending selection = checked families that are not fully owned. Of those,
  "taken from another app" = families with at least one `other:*` extension.
- Put both rules in pure functions with a unit test
  (`src/renderer/app/ui/associationPlan.ts`, `tests/associationPlan.test.ts`):
  `familyOwnership(extensions, states)` and
  `pendingAssociations(families, states, checkedIds)`.
- Controls: `Select all` checks every row that is not owned. `Clear` unchecks every
  row that is not owned and restores indeterminate rows. `Refresh` re-queries the
  registry and re-renders, keeping nothing pending.
- Status line (pinned), always reflecting the pending selection:
  - Nothing pending: "Nothing to add." and the button is disabled.
  - Pending, no takeover: "3 types to add."
  - Pending with takeover: warn treatment, "3 types to add. 2 will be taken from
    another app. AssetViewer does not remember the previous app."
- Apply: calls the existing `applyAssociations(pendingIds)`, then re-queries and
  re-renders. While it runs, Apply and the controls are disabled and the status
  reads "Writing registry entries...".
- After apply: ok note with the count, or error note naming how many entries
  failed, with a "Show details" disclosure listing the failed registry keys from
  the existing `failed` array. The status region is `role="status"` with
  `aria-live="polite"`.
- Error state: if `listAssociationFamilies` or `listAssociations` rejects, show an
  error note with `Try again`. Empty state (no families): a dashed panel with one
  sentence and `Try again`.

### 8.6 About section

- Definition list, mono labels and mono values: Version, Electron, Node, Mode,
  Executable. `about:info` already returns `exePath`.
- `Executable` gets a `Copy` pill using `navigator.clipboard.writeText`. The shell
  origin is registered `secure`, so the API should be available; on rejection show
  "Could not copy. Select the path and press Ctrl+C." and make sure the path text
  is selectable (`user-select: text`).
- Note as its own paragraph: "Associations point at this executable. If you move
  it, apply the associations again."

### 8.7 Behavior and accessibility

- `role="dialog"`, `aria-modal="true"`, `aria-labelledby` on the title.
- On open, focus the active tab. On close, restore focus to whatever opened the
  dialog when that was the gear button; when it was opened from the Help menu,
  leave focus on the document.
- Trap Tab inside the modal.
- Escape closes. A click on the backdrop closes; a click that starts inside the
  modal and ends on the backdrop does not (check `mousedown` target).
- Tabs: `role="tablist"`, `role="tab"` with `aria-selected` and `aria-controls`,
  `role="tabpanel"`. Left/Right move between tabs, Home/End jump; only the active
  tab is in the tab order.
- `openSettings('about')` selects the About tab instead of scrolling.
- Keep the `hidden` attribute and the `.modal-overlay[hidden]` rule. Do not use
  `style.display` for the settings overlay.
- **Shortcut guard.** At the top of the global `keydown` handler (`main.ts:941`),
  if the help modal, the export confirm, or the settings overlay is open, handle
  Escape and return. This also stops Space on a focused switch from toggling
  playback. Outside modals nothing changes: do not add a general typing guard,
  because a focused slider is an `INPUT` and G/W/A must keep working after a
  slider drag.
- The existing Escape branch closes help and settings and then clears the outliner
  selection only when no modal was open. Keep that order when the settings logic
  moves out of `main.ts`; `closeSettings()` must be callable from it.

### 8.8 Copy

Plain, short, exact. Buttons are verbs. Errors say what to do. No exclamation
marks.

- "Gamepad navigation is off."
- "Enabled. No gamepad connected. Connect a pad or turn this off."
- "Tick the file types you want AssetViewer to open from Explorer. Applying only
  adds them; it never removes one."
- "Nothing to add."
- "3 types to add. 2 will be taken from another app. AssetViewer does not
  remember the previous app."
- "Added. Windows may ask once per file type."
- "Owned by AssetViewer. To give it to another app, use Windows Settings > Apps >
  Default apps or that app's own settings."
- "3 entries failed. Another app or a policy may own them."
- "Could not read the registry. Try again."

### 8.9 Code organization

`main.ts` is 1,254 lines. Move the settings modal into
`src/renderer/app/ui/settingsModal.ts`:

- `initSettingsModal({ state, viewer, gamepadNav, persistSettings, syncNavModeUI })`
  returning `{ open(section?), close(), isOpen() }`
- Tab switching, focus trap, backdrop handling
- Navigation section wiring (moved, not rewritten)
- Association rendering and apply, using `associationPlan.ts`

`main.ts` keeps the gamepad controller setup and calls into the handle for the
status updates it already triggers (`updateNavGamepadStatus`).

## 9. Phase 4: verification

### Automated

- `npm run typecheck`, `npm run typecheck:addons`, `npm test`, `npm run build`
- New: `tests/associationPlan.test.ts` (four ownership states; pending and takeover
  sets; owned rows never pending).
- `tests/settingsStore.test.ts` and `tests/fileAssociations.test.ts` should pass
  unchanged under O1. If a family label changes, update the latter.
- Re-run `scripts/qa/checkAnimationUi.mjs` and `scripts/qa/checkTransformGizmo.mjs`.
  They use `.outliner-row`, `.tool-btn[data-tool]`, and `.active`, which this plan
  keeps, plus pixel hashes of the canvas, which will change with the background and
  grid colors. Re-baseline the hashes if they are compared against stored values.

### Residue checks

Each must return nothing outside comments and this plan:

- Old palette, every notation:
  `grep -rnEi "5fa093|cf8b5e|b3744a|4d8479|e81123|0f172a|1e293b|18181b|1e1e24|f4f4f5|71717a|#181818|0x181818|#1f1f1f|#383838" src`
- Old rgb triplets: `grep -rnE "24, ?24, ?24|95, ?160, ?147|207, ?139, ?94" src`
- Legacy token names: the grep in 6.1 step 5.
- Glass: `grep -rn "backdrop-filter" src/renderer` returns nothing.

`#262626` is deliberately not in the list: it is `--tm-accent-wash`.

### Manual, with a real keyboard and mouse

Synthetic input missed a real-input bug in 0.4.1, so do these by hand.

- Run at 1400 x 939 and at the 900 x 600 minimum.
- Empty state, loaded model, sidebar, settings, help, confirm, export overlay.
- Tab through the whole window: every control shows a sand focus ring, including
  the sidebar toggles and the titlebar buttons.
- With Settings open, press G, W, A, R, F, 1-4, and Space: nothing happens behind
  the modal. Close it: they work again, including right after dragging a slider.
- Settings: tabs switch with click and with arrow keys; Escape and backdrop close;
  focus is trapped and returns to the gear button; Help > About opens on About.
- Settings at 900 x 600: no horizontal scroll; the list scrolls; the status line
  and Apply stay visible.
- Gamepad enable / invert / reset persist across a restart. Invert is disabled
  while gamepad navigation is off and keeps its value.
- Associations: the intro says the list only adds; owned rows are checked and
  locked; a partly owned family shows
  indeterminate; Apply is disabled with nothing pending; selecting a family owned
  by another app shows the takeover warning; apply writes the entries and the rows
  refresh. Check the registry under `HKCU\Software\Classes` for one family.
- On an NSIS-installed build, note what state the families show. The installer
  registers its own ProgID for all 28 extensions, which the state query may report
  as "other app". If so, record it as a follow-up; do not fix it here.
- Copy path puts the executable path on the clipboard.
- The screenshot button is gone and the console shows no IPC errors.
- DevTools Network: fonts load from the app origin only; no external requests.
- A model with a non-Latin file name shows a readable name in the titlebar and the
  outliner (fallback font is fine; tofu boxes are not).
- The Background select lists exactly Dark, Stone, and Greige, and each is clearly
  different from the others.
- Viewport widgets (toolbar, info, controls, timeline, toast) are legible over the
  Dark and the Greige background.
- No gradients, glow, or glass in the chrome. Dashed borders only on blocked, empty,
  and drop-target states.
- Contrast, measured: `--tm-text` on `--tm-bg` 14.4:1; `--tm-text-dim` 6.3:1 on the
  floor and 5.9:1 on raised; `--tm-text-faint` 3.5:1 on the floor and 3.25:1 on
  raised, used only where O4 allows.

### Layout regression

Retake the six Phase 0 screenshots. Compare the recorded bounding boxes: titlebar
36 px, sidebar 260 px, statusbar 24 px, same panel order. Panel body heights may
change by a few pixels where 11 px text became 12 px; that is expected.

## 10. Phase 5: release 0.5.1

1. `package.json` version `0.5.1`; run `npm install --package-lock-only` so
   `package-lock.json` matches.
2. Write `plannedUpdates/0.5.1/changelog.md` in the format of the 0.4.1 and 0.5.0
   changelogs. It covers both work items (section 14). `scripts/release.mjs` copies it to `RELEASE_NOTES.md` and silently
   skips it when the file is missing.
3. `README.md`: note the Tech Moca look and the font licences; remove the
   screenshot promise.
4. Rewrite `style.md` as the AssetViewer application of Tech Moca: where the tokens
   came from, the surface map (6.3), the type table (6.5), the shape rules (6.6).
   Remove the old teal/orange system. Record the O4 deviation from the source.
5. `npm run release` (gates, portable build, NSIS build, `release/v0.5.1/`).
6. Smoke-test both exes. Check the installed build's About tab reads 0.5.1.
7. Commit, then tag locally: `git tag v0.5.1`. There is no remote; nothing is pushed.

## 11. Risks

| Risk | Mitigation |
|---|---|
| A late 0.5.0 finding arrives during the reskin | One commit per phase; the fix lands as its own commit (O5). |
| Selector pass misses a legacy token | Aliases keep the app themed throughout; the final grep in 6.1 proves none remain. |
| `.screenshot-btn` is reused by two other buttons | Rename to `.primary-btn` on all three uses in one commit. |
| Opaque widgets over the viewport read worse than glass | Raised surface with a 1 px line; checked over Dark and Greige. |
| Inter is wider than Segoe UI in a 260 px sidebar | 12 px for dense rows; shorten the one long label if it wraps. |
| Focus trap or shortcut guard blocks real input | Manual keyboard pass; guard only when a modal is open. |
| Settings refactor breaks association apply | IPC payloads unchanged; pure functions unit-tested; registry checked by hand. |
| One click takes many types from other apps | Takeover count in the pinned status line before Apply. |
| Font files add installer weight | 122 KB, or 220 KB with the two latin-ext files. |
| Canvas text drawn before the mono font loads | Redraw after `document.fonts.ready`. |

## 12. Acceptance criteria

- The chrome uses only Tech Moca colors and fonts. The residue checks in section 9
  return nothing. No legacy token names remain.
- The layout outside the settings window is unchanged: same panel order, same
  titlebar, sidebar, and statusbar sizes, same shortcuts.
- Every interactive control is reachable by keyboard and shows a focus ring.
- No global shortcut acts on the scene while a modal is open.
- The screenshot button, its IPC handler, its bridge, and its type are gone.
  `ViewerApp.takeScreenshot()` remains. Docs no longer promise a screenshot.
- Visualization > Background offers Dark, Stone, and Greige, and nothing else.
- The settings window keeps its 460 px width and has: a horizontal section
  switcher; switches with real states; four ownership states; copy that says the
  association list only adds; Apply disabled when
  nothing is pending and visible without scrolling; select all, clear, refresh; a
  copy-path control; a three-step strip.
- `npm run typecheck`, `npm run typecheck:addons`, `npm test`, and `npm run build`
  pass.
- The manual checklist passes at 1400 x 939 and 900 x 600.
- `package.json` reads 0.5.1, `plannedUpdates/0.5.1/changelog.md` exists, and the
  release is tagged `v0.5.1` locally.

## 13. Decisions and review record

### Owner answers, 2026-11-20 (1-5 from the first draft; 6 and 7 at review)

1. Keep the settings window width (460 px). Use horizontal section tabs.
2. Include `Reset navigation settings`.
3. Group associations in asset representation order: Mesh, Scene, CAD, Point cloud,
   Splat.
4. Remove the screenshot button now. Keep the capture plumbing dormant; revisit the
   whole feature later. (Superseded in part by O3: the IPC handler, the bridge, and
   the type are removed; `takeScreenshot()` stays.)
5. Light theme later, alongside themes and colour schemes.
6. This work ships as 0.5.1.
7. The review's questions O1-O5 are answered; see section 4.

### What the review changed

| First draft | Now | Why |
|---|---|---|
| Legacy token names kept as permanent aliases; "selectors stay untouched" | `--tm-*` names copied from the source; aliases only during Phase 1, then deleted | The draft's own type and accent sections needed ~40 selector edits; name-based mapping put the sidebar, modals, and statusbar on the wrong surfaces |
| References to `--tm-*`, `--color-text`, `--color-text-dim` that were never defined | One vocabulary, all defined in 6.1 | The draft could not be implemented as written |
| `--color-selection: #262626` | `--tm-accent-wash` for selected rows; `--tm-selection` is the sand text-selection tint | Matches the source's meaning of each token |
| Two different value sets for the background presets; four near-identical darks | One table (6.9), three distinguishable solid presets; Transparent dropped (O2) | Contradiction; presets 1.03-1.10:1 apart |
| "Keep stored value strings to avoid a settings migration" | Values renamed | Backgrounds are not persisted |
| Accent audit covered about half the uses | All 38 uses listed (6.4); primary button, toggled buttons, progress, drag overlay specified from the source components | Unlisted uses would have turned sand or off-white by accident |
| "No body below 13 px" with 19 selectors specified | Tech Moca scale including 12 px dense rows; every text selector listed (6.5) | The source defines 12 px and 11 px steps; the rest of the UI was undefined |
| Faint text for panel headers and an 80%-opacity statusbar | Dim, full opacity (O4) | 2.6-3.25:1 on text people read |
| Everything a pill or a circle | Titlebar buttons and the two button grids exempt (6.6) | Windows caption convention; dense grids |
| No focus work beyond "confirm focus rings are visible" | Global focus rule, focusable toggles (6.7), shortcut guard (8.7) | Three focus rules exist today; toggles are unreachable; shortcuts fire behind modals |
| Apply "disabled until the selection differs from the current state"; "refactor, not a behavior change" | Additive model stated exactly (O1, 8.5) | The two statements conflicted; the remove path has two defects (3.5) |
| Associations pane with Apply at the end of a 1,000 px scroll; a search box in the wireframe only | Pinned status and Apply; no search box | Apply must stay visible; 20 rows do not need search |
| Wireframe showed GLB and FBX under Mesh | Groups listed from the registry | The registry classes them as Scene |
| All screenshot plumbing kept dormant | Handler, bridge, and type removed; `takeScreenshot()` kept (O3) | The three never completed a save and had no caller left |
| Copy string about the executable having moved | Removed; future work | Needs a registry query that does not exist |
| "No blue" check by hex grep, including `#262626` | Residue checks covering `0x` and `rgb()` notations (section 9) | The draft's grep would flag a new token and miss `0x0f172a` |
| Hardcoded list missed `white`, the select chevron, the timeline zone fills, and all of `ViewerApp.ts` | Listed in 3.3 | Teal grid and selection box would have been the only hue left |
| Docs to update: `style.md`, `README.md` | Plus `docs/Website-manifest.md` | It documents the button and the old presets |
| Orientation select listed as unfinished, no task | Styled in 3.3/6.5; `#orient-status` already explains the disabled state | The select had no CSS at all |
| No release steps; targeted 0.5.0 | Phase 5 | Owner answer 6 |

### Future work

- Light theme and user-selectable colour schemes.
- A screenshot or image-export feature that actually saves a file.
- A transparent viewport background, reviewed together with that feature.
- Releasing a file association from inside the app, after fixing the two defects in
  3.5 and testing the delete arguments.
- Detecting that the executable moved since associations were applied.
- Reporting the NSIS installer's own ProgID as owned, if the manual check in
  section 9 shows it as "other app".

## 14. The second work item: rendering quality

`plan-rendering.md` adds PBR Neutral tone mapping and a postprocessing chain (AO,
bloom). It was added to 0.5.1 after this plan was reviewed.

### Order of work

Phase 0, Phase 1, Phase 2, **rendering**, Phase 3, Phase 4, Phase 5.

Rendering comes after Phase 2 because it edits the same places Phases 1 and 2 do:
`ViewerApp.setBackground` and `takeScreenshot()`, the Rendering panel in
`index.html`, and `main.ts`. It does not depend on Phase 3 (settings), so the two
can swap if that is convenient. It gets its own commits.

### Where the two plans meet

| Topic | This plan | Rendering plan |
|---|---|---|
| Background presets (6.9, O2) | Three exact colors | A postprocessing chain tone-maps the clear color unless the background is composited afterwards. Its R1 is decided: the background is composited afterwards, so the three colors stay exact. If its spike fails, the three values in `setBackground` become compensated values that display as intended at ACES and exposure 1. |
| Sidebar toggles (6.5, 6.7) | Restyled, focusable | Its two new toggles (Ambient occlusion, Bloom) use this pattern. |
| `#render-tone` select | Restyled only | Changes the options to None / Linear / Cineon / ACES / PBR Neutral and sets the select from state at startup. |
| `.screenshot-btn` / `.primary-btn` | Renamed and restyled in Phase 2 | Does not touch it. |
| `takeScreenshot()` (O3) | Kept, no caller | Routed through the composer; checked from DevTools. |
| Persisted settings | None added | None added; the new toggles are `viewerState` only. |
| QA scripts' canvas pixel hashes | Change with the background and grid colors | Change again with the composer. Re-baseline once, after the rendering work. |
| Phase 0 baseline screenshots | Layout comparison | Also the "0.5.0 look" reference for its antialiasing and background checks. |

### Release

- Phase 4 runs the rendering plan's verification (its section 8) as well as this
  plan's.
- Phase 5's changelog, README, and website-manifest edits cover both.
- The two items are separable. If the rendering spike or its performance budget
  fails, 0.5.1 can ship the UI refresh alone and the rendering item moves to the
  next release; say so in the changelog rather than shipping it half-tuned.
