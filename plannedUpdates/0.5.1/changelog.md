# AssetViewer 0.5.1

> **Status: BUILT (2026-11-20)** — awaiting owner sign-off. The checks below were
> automated or driven with synthetic input; the real mouse and keyboard pass, a real
> `Add selected`, and an integrated-GPU measurement are still the owner's to do
> (see "Not verified").
> Plans: `plan.md` (Tech Moca UI refresh) and `plan-rendering.md` (tone mapping, AO,
> bloom) in this folder.

## Goal

Give the app the Tech Moca look without moving anything, remove the screenshot
button, rebuild the settings window, and raise rendering quality with a PBR Neutral
tone-mapping option, ambient occlusion and bloom.

## What shipped

### UI-1 — Tech Moca tokens, fonts and chrome (plan.md Phase 1)

- `tokens.css` carries the Tech Moca dark tokens under their own `--tm-*` names.
  The 0.5.0 token names are gone; nothing reads them.
- Saira Condensed, Inter and JetBrains Mono ship with the app (220 KB, including the
  latin-ext files for Inter and JetBrains Mono) with their OFL licence texts in
  `fonts/` beside `index.html`. Nothing is fetched from the network.
- Every rule in `app.css` moved to the new surfaces, type scale and shapes. Glass
  blur and non-floating shadows are removed.
- Layout is unchanged: title bar, viewport, sidebar, status bar and panel headers
  match the 0.5.0 bounds at 1400x939 and 900x600.
- Every control shows a keyboard focus ring. The sidebar switches are focusable; a
  mouse click on one does not keep focus, so Space and the 1-4 tool keys behave as
  in 0.5.0.
- Modals never exceed the window height. The help modal used to clip at 900x600; it
  scrolls now.
- Background presets are Dark `#101010`, Stone `#5F5C57` and Greige `#ECE9E2`.
  Transparent and the blue presets are removed. The grid and the selection box are
  neutral and sand instead of teal.
- "Show environment as background" is now "Environment as background" (the longer
  label wrapped in the 260 px sidebar).
- Deviation from Tech Moca, on purpose: panel headers, modal section titles, About
  labels and status-bar values use `--tm-text-dim` at full opacity, not faint at 80%.

### UI-2 — Screenshot button removed (plan.md Phase 2)

- The sidebar button, its click handler, the `renderer:screenshot` IPC handler, the
  preload bridge and its type are removed. On its normal path the button never saved
  a file. `ViewerApp.takeScreenshot()` stays, with no caller, for a future
  image-export feature.
- `.screenshot-btn` is renamed `.primary-btn`.

### UI-3 — Settings window rebuilt (plan.md Phase 3)

- Same 460 px width, now one section at a time behind a tab bar: Navigation, File
  associations, About. Only the section scrolls; the header, tabs and footer stay.
- It is a real modal: `role="dialog"`, focus goes to the active tab on open, Tab is
  trapped inside, Escape and a click on the backdrop close it, and focus returns to
  the gear button. Help > About opens it on the About tab.
- **Viewport shortcuts no longer fire behind an open modal.** With Settings, Help or
  the export confirm open, G / W / A / R / F / 1-4 used to act on the scene; now the
  modal owns the keyboard.
- Navigation: two switches with real states. Invert look Y is disabled while gamepad
  navigation is off (its value is kept). The status note is neutral, warn or ok, and
  `Reset navigation settings` puts both back to their defaults.
- File associations, additive only: the list marks which types to **add** and never
  releases one. Families are grouped Mesh / Scene / CAD / Point cloud / Splat from
  the format registry, each with its extensions and one of four states: owned,
  partly owned, other app, not set. Owned rows are ticked and locked. The summary
  and `Add selected` are pinned below the list, the button is disabled when there is
  nothing to add, and taking a type from another app is called out before applying.
  Select all, Clear and Refresh are new; so are the error and empty states.
- About: version, Electron, Node, mode and the executable path, with a Copy button.
- **Associations made by the installer are recognised as AssetViewer's.** The NSIS
  installer registers its own ProgID (`AssetViewer Model`) for all 28 extensions,
  which the state check reported as another app's: on a machine where the installer
  had run, every family read "Other app" and selecting one warned that it "will be
  taken from another app". Now the installed build shows them as **Owned**, and a
  portable or development copy shows **Installed copy** (tickable, to open with that
  copy instead) with no takeover warning. A test keeps the ProgID name in step with
  `electron-builder.yml`.
- **Re-apply owned.** Owned rows are locked, so a new toggle beside Select all queues
  the fully owned families; `Add selected` then writes them again so they point at
  the copy that is running (after moving a portable copy, say). It only rewrites
  entries that are already AssetViewer's.
- The rules live in `app/ui/associationPlan.ts` (16 unit tests); the window is
  `app/ui/settingsModal.ts`. No main-process or IPC change.

### REN-1 — Tone mapping options

- The Rendering panel offers None / Linear / Cineon / ACES / PBR Neutral. ACES stays
  the default. PBR Neutral is `THREE.NeutralToneMapping`.
- Keys changed: `neutral` is now `none`, and `sgi` (labelled "sRGB") is now `cineon`.
  Nothing persists tone values, so no saved setting is affected.
- The select is set from state at startup. It used to show ACES only because ACES
  was its first option.

### REN-2 — Postprocessing chain: ambient occlusion and bloom

Every frame renders through one composer (`viewer/postprocessing.ts`):
scene (4x MSAA, half-float) -> AO -> bloom -> output. Two switches in the Rendering
panel, session-only: **Ambient occlusion** (off by default, see Performance) and
**Bloom** (on by default).

- **Antialiasing:** MSAA is kept by giving the composer a 4-sample render target. No
  SMAA pass.
- **Solid backgrounds stay exact.** The scene is rendered over a transparent clear,
  tone mapped, and composited over the preset colour by a custom output step derived
  from three's `OutputShader`. Checked in 18 combinations (3 presets x exposure
  0.5 / 1 / 2 x ACES / PBR Neutral, AO and bloom on): the background is the exact
  preset hex every time and the exposure slider does not move it.
- **Environment as background** uses three's stock `OutputPass`, unchanged. Against a
  0.5.0 build at the same camera (AO and bloom off), every non-edge pixel is within
  1/255 (95.5% identical, 4.5% off by one). The agreed tolerance was 2/255. The
  solid-background path gives the same figures for the model's pixels.
- **AO** is GTAO at half resolution with the default 16 samples. Its radius is 10% of
  the scene's bounding-sphere radius (thickness 4x and denoise depth 8x the radius),
  because GTAO's radius is in world units and assets are never rescaled. Intensity
  0.85. The transform gizmo is hidden from the AO pass; wireframe view skips it;
  three itself skips lines and points, so the grid, axes, selection box and point
  clouds produce no AO. The shadow map is not re-rendered for the AO draw. AO
  normals are face normals, so geometry without stored normals (for example 3MF)
  works.
- **Bloom** is `UnrealBloomPass`, strength 0.15, radius 0.4.
  - Threshold: **not 1.0.** A white matte surface at the default lighting Intensity
    (1.2) peaks between 1.8 and 7.7 in scene-linear values depending on the
    environment preset, so 1.0 made every bright matte surface glow. The threshold
    is 6.5 x the lighting Intensity (7.8 by default) and follows the Intensity
    slider. With that, a white matte asset has no pixels above the threshold and a
    glossy metal one has under 2%.
  - The knee above the threshold is half the threshold wide, and what feeds the
    bloom is capped at 4x the threshold, so one very hot reflection cannot throw a
    large white blob.
- **Gaussian splats bypass the chain** and render directly, exactly as in 0.5.0. The
  splat shader writes display-ready colours, which an output pass would tone map and
  encode a second time. While a splat is in the scene, AO and bloom do nothing.
- `takeScreenshot()` renders through the same chain.

#### Performance

Measured at 1400x939 with vsync and the frame limiter off, camera auto-rotating, on
an NVIDIA RTX 5090. **Not yet measured on an integrated GPU**, which is what the
budget in `plan-rendering.md` names. The repository has no heavy or CAD fixture, so
two were generated: one mesh of 1,000,000 triangles, and 2,000 separate objects
(640,000 triangles) as a stand-in for a tessellated CAD assembly.

| Asset | 0.5.0 | Composer only | + bloom | + AO + bloom |
|---|---|---|---|---|
| 1M-triangle mesh | 4135 fps | 3802 fps (92%) | 2748 fps (66%) | 1613 fps (39%) |
| 2,000 objects | 284 fps | 240 fps (84%) | 243 fps (85%) | 129 fps (45%) |

The budget was at least 30 fps and at least 60% of the 0.5.0 figure. Bloom passes
both. AO passes 30 fps here but fails the 60% ratio on both assets: it draws all
geometry a second time, so on any geometry-bound scene it costs about half the
frame rate, whatever the GPU. Per decision R2, **AO ships off by default** and bloom
stays on.

#### Known limits

- AO does not ground an object on the floor: the grid is lines and there is no
  ground mesh. It shows in creases and where parts meet.
- Cutout and transparent materials are drawn opaque in the AO pass.
- Tone mapping now runs after the MSAA resolve, not before it. The edge of a very
  bright highlight against a dark background can look more stepped than in 0.5.0.
- The transform gizmo is tone mapped with the rest of the frame, so its colours
  shift slightly under ACES.
- Lines and points drawn over a creased area are darkened by the AO beneath them.

## Known issues

- Only per-user associations are read (`HKCU`). A machine-wide install's associations
  read as "Not set".

## Verification

- `npm run typecheck`, `npm run typecheck:addons`, `npm test` (441 tests: 5 new for
  the tone-mapping map, 16 for the association rules) and `npm run build` pass.
- `scripts/qa/checkAnimationUi.mjs` 30/30 and `checkTransformGizmo.mjs` 9/9.
- `scripts/qa/checkSettings.mjs` (new) 34/34: tabs and arrow keys, focus trap and
  return, the shortcut guard, the navigation switches and reset, the association
  list and its summary, Escape, backdrop and Close.
- `scripts/qa/captureUiStates.mjs` (new) captured the 0.5.0 baseline and the new UI in
  the same eight states at both sizes.
- `npm run release` built the portable exe and the NSIS installer and assembled
  `release/v0.5.1/`.
- Smoke test of both builds over CDP: each reports 0.5.1 in About, loads a model,
  has the three fonts and their licence files, offers the five tone options with AO
  off and bloom on, and logs no console errors.
  - The packaged app (`release/win-unpacked`, what the installer installs) runs as
    "Installed": all 20 families read **Owned**, `Re-apply owned` queues "20 types to
    re-apply to this copy." (not applied), and `checkSettings.mjs` passes 31/31
    (the selection checks are skipped when every family is owned).
  - The portable exe runs as "Portable": all 20 families read **Installed copy**.
- QA note: start the app with
  `--disable-features=CalculateNativeWinOcclusion` when driving it over CDP. A
  window covered by another window stops rendering, and screenshots then hang.

## Not verified

These need the owner, a real input device, or hardware this build was not run on.

- **Real mouse and keyboard.** Every input check above was synthetic (CDP). The
  manual pass in plan.md section 9 has not been done.
- **`Add selected` was never pressed.** It writes file associations to the registry.
  Its rules and messages are unit-tested; the write, the Windows confirmation and the
  refreshed list are not. The same goes for `Re-apply owned` followed by Add.
- **`Copy`** in About was not pressed (it overwrites the clipboard), and opening the
  window from Help > About was not exercised.
- **Integrated GPU.** All frame rates are from an RTX 5090.
- **The NSIS installer was built but not run.** Installing would replace the copy of
  AssetViewer already on the machine.
- A real CAD file, an animated model with AO on, and the bright-highlight edge case
  in plan-rendering.md section 3.7 were not looked at.
