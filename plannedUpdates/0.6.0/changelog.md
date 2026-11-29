# AssetViewer 0.6.0

> **Status: BUILT (2026-11-20), second build after the owner's first pass at the
> SpaceMouse** — the cap felt sluggish, dull up and down, and capped at a low top
> speed. This build recalibrates full travel and adds sensitivity settings (see
> "SpaceMouse", **Feel** and **Sensitivity**); it awaits a second pass.
> Everything below was checked by unit tests, by scripts driving the built app, and
> on the packaged build. What only a person at the device can judge (how the cap
> feels, the direction of each axis, the FIT button, what the 3DxWare driver adds) is
> listed under "Not verified". Not tagged yet.
> Plan: `plan.md` in this folder (decisions D1–D13 taken at their defaults).

## Goal

SpaceMouse navigation, viewer preferences that survive a restart, the app icon built
from the approved raw art, and the outliner shown from the first object on.

## What shipped

### Settings: schema v2 on a file (C1, R2.9)

- Settings moved from one `localStorage` key to `settings.json` in the app data
  folder: `%APPDATA%\asset-viewer`, or `data\asset-viewer` beside a portable exe.
  (The folder takes `package.json`'s `name`, not the product name. The plan said
  `AssetViewer`; that was wrong.)
- The main process writes the file atomically (temp file, flush to disk, rename).
  The renderer calls it over synchronous IPC, so a setter returns after the bytes
  are on disk. Chromium commits `localStorage` on a 5-second timer, which is why the
  old store could not meet the kill-safety requirement.
- The contract, permanent from this version:
  - **Forward-only migration.** A file at an older version is translated key by key
    (`MIGRATIONS`); values that are present and valid are kept, missing keys take
    the shipped default. v1's `gamepadEnabled` and `invertLookY` carry over, from a
    v1 file or, on the first 0.6.0 run, from the old `localStorage` key (which is
    left in place, so a downgrade to 0.5.1 still finds it).
  - **A newer file is tolerated.** What validates is read; nothing is wiped.
  - **Unknown keys are kept** on every rewrite.
  - **Write-through** on every change. Slider drags write at most every 100 ms and
    flush on release.
  - **Self-healing.** Text that is not a JSON object → defaults, the bad file kept
    once as `settings.json.corrupt`. A parseable file with a bad value → that key
    alone resets. Either way a clean file is written at once.
  - **A failed write** keeps the value in memory, is retried on the next change and
    every second, and shows a line in Settings → Viewer until it succeeds.

### Persistent viewer preferences (R2.1–R2.3, R2.7, R2.8)

- Persisted: environment, exposure, intensity, environment rotation, background,
  environment-as-background and its blur, shaded / normals / wireframe / grid /
  axes, point size, grid cells and cell scale, tone mapping, shadows, AO and bloom
  with their intensities, the orientation correction, each sidebar panel's
  open/closed state, and the three navigation settings. Auto-rotate is not persisted.
- Shipped defaults (first run and Reset): **AO off, bloom off, PBR Neutral**. A
  stored tone mapping is never remapped on load.
- One boot apply. Settings are read before the viewer is built; preferences are
  applied once; the render loop starts after the environment map is in place
  (capped at 500 ms). The second AO/bloom apply and the control defaults in the
  markup are gone.
- The forced collapse of every panel at boot is gone. First-run default: panels
  collapsed, outliner open.
- **Settings → Viewer → Reset viewer preferences** asks first (in place), restores
  every viewer key, applies live and writes through. Navigation settings keep their
  own reset.
- Siblings of the "reset every session" pattern, found and fixed:
  - the outliner opening itself (`outliner.ts`), now a stored panel state;
  - the viewport grid button and the Grid switch holding separate state (the
    button started un-highlighted with the grid on) — one preference now;
  - the same split between the auto-rotate button and its switch;
  - control defaults duplicated in `index.html` (`checked`, slider values).
- Also: the environment is no longer fetched and prefiltered again after every
  model load when it has not changed.

### Rendering controls (R2.4, R2.5)

- **AO intensity** and **bloom intensity** sliders under their switches (0–1, step
  0.01, defaults 0.85 and 0.15, the former constants). Live while dragged, disabled
  while the switch is off, persisted.
- **Blur background**, directly under "Environment as background", shown only while
  that is on, stored under its own key and untouched by the parent switch.
- **Background blur — the measurement (D5).** Both methods were built:

  | 1M-triangle mesh, 1787x1380, RTX 5090, uncapped | fps | of unblurred |
  |---|---|---|
  | environment, no blur | 3893 | 100% |
  | three's `backgroundBlurriness` (prefiltered map) | 3923 | 101% |
  | separable Gaussian on the background layer | 3597 | 92% |

  The Gaussian costs about 0.02 ms a frame here. By eye it is the better picture: a
  clean defocus of what is on screen. The prefiltered map blurs in the environment's
  own space at full dynamic range: at a strength that reads as blurred, one studio
  light washes out a large part of the view, and at a lower strength its cube faces
  show as blocks. **The Gaussian ships.** The other path stays in the code behind a
  constant (`BACKGROUND_BLUR_METHOD`) and a QA switch.
  - The background is drawn alone at quarter resolution, blurred (25 taps, two
    rounds, sigma 2.5% of the viewport height) and composited under the scene by
    coverage, tone mapped there. The asset is never blurred.
  - Limitation, shared with the solid-colour background since 0.5.1: while the blur
    is on, the background is not part of the scene render, so a transmissive (glass)
    material does not refract it.

### Grid (R2.6)

- Two fields in Visualization: **Cells** (per side, 2–400, default 40) and **Scale**
  (0.01–100, default 1).
- Click = text entry (Enter or leaving the field commits; text that is not a number
  keeps the previous value; a decimal comma is accepted). Press-drag = scrub: right
  or up increases, left or down decreases, 4 px a step, base steps 1 and 0.1, **Alt
  x0.1, Shift x5**. A modifier pressed mid-drag re-anchors instead of jumping.
- Cell = 0.5 x scale x unit, extent = cells x cell. `unit` is a power of ten from the
  scene radius (1 for an empty scene and for a radius of 0.7–7), so at the defaults
  the plate is between 1.4x and 14x the asset's diameter at any size, and exactly
  the old 20-unit plate for ordinary assets.
- A rebuild replaces the grid helper only; the camera pose is bit-identical before
  and after.
- A text field now owns the keys typed into it (the viewport shortcuts skip it).

### Outliner (R4)

- Shown whenever the scene holds an object; absent only for an empty scene.
- Auto-open removed (D11); it follows its stored panel state.
- Unchanged: a single object transforms without being selected; removing the last
  object equals Close Model.

### App icon from the raw art (R3)

- `icon/assetViewer_icon_rawArt.png` is the source; `scripts/render-icons.ts` builds
  `build/icon.ico` (16..256), `build/icon.png` (256) and the titlebar marks from it.
  `tests/iconAssets.test.ts` is unchanged and green.
- Done to the art: the field outside the hexagon is transparent; the mark is cropped
  to the hexagon plus a 3% margin; 48 px and up are the art resampled (Lanczos), with
  a light unsharp mask at 48.
- **32 px and below are redrawn** from the art's measured geometry and sampled
  colours, with the outline, the gap and the seams at a whole pixel and the vertical
  walls on pixel boundaries. The plan said 16 and 24; at 32 the art's outline still
  comes out at 0.8 px and faint, so 32 is redrawn too.
- Titlebar: the same mark, one file per display scale (16 / 20 / 24 / 32 for 100 /
  125 / 150 / 200%), generated in the same run. The placeholder SVG is gone.
- Removed: `build/icon.svg`, `scripts/generate-icon.js`, `icon/icon.png`.

### SpaceMouse (R1)

- **Route.** WebHID in the renderer. No native module, no driver SDK, nothing to
  rebuild. The main process allows HID access only for 3Dconnexion devices, only for
  the app's page, only while the setting is on. No prompt and no user gesture.
- **Identity.** Vendor `0x256F` (all products), and under Logitech's `0x046D` only
  the listed 6DOF products. Shape: a Multi-axis Controller collection declaring all
  six of X, Y, Z, Rx, Ry, Rz; a receiver's mouse interface or a CadMouse is never
  opened. The report layout is read from the device's own descriptor, so combined
  (rotation in report 1) and split (rotation in report 2) models are both handled
  without per-product offsets. The layout of the unit this was built against
  (`256F:C631`) is written out in `spaceMouseReport.ts`.
- **Mode.** `'spacemouse'` is registered in the navigation manager. The cap leaving
  its deadzone captures the camera from the mode the user is in:
  - from **Orbit**: turn about a pivot, pan, dolly. The pivot is picked once per
    gesture: the scene centre while the whole scene is in view, otherwise the
    surface at the centre of the view; a miss keeps the orbit target. A dolly stops
    the minimum orbit distance short of the pivot.
  - from **Traverse**: Traverse's own fly model (`traverseMath.flyAdvance`, shared
    code), same speed multiplier and easing.
  - Roll is ignored in both.
- **Hand-back.** After the cap has rested 200 ms; at once on a mouse press in the
  viewport (the same press starts the mouse drag); on an explicit mode switch; when
  the window loses focus; when the device is unplugged. After a mouse takeover the
  cap must come to rest before it can capture again. Every switch runs the existing
  orbit/pose handoff.
- **Feel.** Radial deadzone 6%, response exponent 1.5, 50 ms low-pass, and a
  dominance filter: the capture showed a straight push registering as up to 82% as
  much tilt, so the smaller of the two groups (translation, rotation) is faded out
  below a 30% share. All tunables are in `SPACEMOUSE_CONFIG`.
- **Full travel (changed after the owner's first pass).** The first build scaled
  the axes by the ±350 counts the descriptor declares. The gesture capture shows
  that this unit, held against its stop, reads 220–260: so a full push reached only
  40–55% of every configured rate, and the 1.8 exponent then left the comfortable
  middle of the travel at 8–25%. That was the sluggishness and the early ceiling.
  Now 70% of the declared range (245 counts) is full travel, the default exponent is
  1.5, and a unit that reads past 245 keeps speeding up to the end of the declared
  range instead of being clamped. Same deflections, before → after: 100 counts
  0.08 → 0.21, 150 counts 0.19 → 0.44, 220 counts 0.41 → 0.84, 245 counts
  0.50 → 1.00.
- **Sensitivity (added after the owner's first pass).** Settings → Navigation →
  SpaceMouse has seven sliders: **Speed** (all motions), **Curve** (the response
  exponent, 1.0 linear to 3.0), and one multiplier each for **Left / right**,
  **Up / down**, **Forward / back**, **Twist** and **Tilt**. Multipliers run
  0.20× to 5.00× on a log scale, 1.00× in the middle. They scale the output after
  the capture decision, so a change is felt on the next frame, also while the cap
  is held and the Settings window is open, and a low sensitivity never changes when
  the cap takes or hands back the camera. A multiplier above 1 raises the top
  speed (in Traverse, past the keyboard's fly speed). The Curve setting does not
  move the dominance filter's threshold. Double-click puts a slider back; Reset
  navigation settings restores all seven. Stored as `spaceMouseSpeed`,
  `spaceMouseCurve` and `spaceMouseSpeed{Right,Up,Forward,Turn,Tilt}`.
- **Focus.** HID input is not routed by window focus. The cap is ignored unless
  AssetViewer is focused (not in the proposition; without it the cap would move this
  camera while another application is in use).
- **Driver wheel emulation (D13).** The capture confirmed that 3DxWare sends wheel
  notches to this app on tilt. Wheel events are dropped while any raw axis is off
  zero and for 250 ms after. Nothing is written into the driver's folders.
- **Gamepad exclusion.** The capture showed Chromium listing the device as
  `SpaceMouse Pro Wireless (Vendor: 256f Product: c631)`, `mapping ""`. The gamepad
  path now drops 3Dconnexion ids before its filter and its notice.
- **HUD.** "Space Mouse", top right of the viewport, dark blue translucent; shown on
  capture, 200 ms fade on release. `data-capture="true|false"` on `#spacemouse-hud`
  is the test probe. The blue is recorded in `style.md` as the one exception.
- **Buttons.** Button usage 2 (FIT; the right button of two-button models) frames
  the scene, once per press. All other buttons are ignored.
- **Setting.** Settings → Navigation → SpaceMouse navigation, on by default, with the
  connected device's name. Off closes the device and removes every listener. Flipping
  the switch off and on quickly closes the device fully before reopening it.

### Other

- `--qa` launch flag: exposes the viewer to `scripts/qa` (absent otherwise).
- `scripts/qa/launch.mjs` starts the built app with a throwaway profile.

## Verification

| Check | Result |
|---|---|
| `npm test` | 582 passed, 0 failed (465 before 0.6.0) |
| `npm run typecheck`, `typecheck:addons` | clean |
| Renderer `tsc -p tsconfig.json` | no new errors (14 pre-existing, unchanged) |
| `scripts/qa/checkPreferences.mjs` (built app) | 32 / 32 |
| `scripts/qa/checkSpaceMouse.mjs` (built app) | 47 / 47 |
| Packaged `win-unpacked` build | starts, version 0.6.0, no renderer errors |

What those cover:

- **Persistence by round trip**: every key written through one store and read back
  through a fresh one; the same against a real file; and in the built app, every
  control changed, the process tree killed immediately, and the values read from disk
  and again from the controls after relaunch.
- **No default-state flash**: the page reloaded with a screencast running and a
  non-default look stored; every frame of the boot is either blank or the stored
  look (3 blank, then 264 final).
- **Migration and self-heal**: v1 → v2 with values intact (store, real file, built
  app); six kinds of corrupt text; a hand-truncated file in the built app; newer
  version; unknown keys; failed writes.
- **SpaceMouse**: the report parser against the descriptor and bytes recorded from
  the real unit; identity and exclusion in both directions; the capture state
  machine; orbit → spacemouse → orbit and traverse → spacemouse → traverse ten times
  each with motion in between, position bit-identical and direction within 1e-9;
  Orbit never updated during a capture. In the built app: the real device enumerated
  and opened through WebHID with no prompt (also in the packaged build); capture
  from both modes; release with no jump; mouse takeover on the same frame, with the
  same press dragging Orbit; no re-capture from a still-deflected cap; wheel guard;
  the setting off leaving the page with no HID device at all, also after a relaunch.
  Sensitivity: with the Settings window open and a twist held at full travel, the
  measured turn rate is 1.61 rad/s (configured 1.6); moving Speed to 2.00× makes it
  3.20 on the spot, Twist 0.50× brings it back to 1.57; each slider is on disk under
  its own key, survives a relaunch, and goes back on double-click and on Reset.
  Cap motion in those runs was fed as HID reports into the controller, not made by a
  hand.
- **Icon**: the committed ICO, PNG and titlebar files are byte-identical to what the
  pipeline builds from the raw art; corners transparent at every size; the packaged
  exe's embedded icon extracted and inspected (the cube mark).
- **Packaged build**: `settings.json` lands in `data/asset-viewer/` beside the exe in
  portable mode; the titlebar mark loads.

## Not verified

- **The cap in a hand, second pass.** The owner's first pass found the first build
  sluggish, dull up and down, and capped at a low top speed. The recalibration and
  the sliders answer that from the recorded capture, not from a hand on the new
  build: whether 1.00× now feels right, and what "dull up and down" was (a lift or
  press reads no weaker than the other axes in the capture, so it may be the
  general sluggishness, the shorter travel of pressing down, or the tilt), is for
  the owner to judge. The slider values found there become the shipped defaults.
- **Still open from the first pass.** Direction of each axis, the deadzone, whether
  the dominance filter helps or gets in the way, and whether Orbit-capture should
  move the camera (as built, 3Dconnexion's "Target Camera" sense) or the object. The
  gesture capture of 2026-11-20 did not isolate the axes cleanly enough to settle
  the signs; they follow 3Dconnexion's documented frame. Every number is in
  `SPACEMOUSE_CONFIG` and the signs are in `mapAxes`.
- **Where the cap really stops.** The 220–260 figure is read from held gestures in
  one short capture of one unit. A unit that reaches the declared 350 would run up
  to 1.78× the configured rates at a hard push.
- **The FIT button.** No button report arrived during the gesture capture, so button
  handling is tested against the descriptor only.
- **What 3DxWare does with buttons** in an app it does not know (its radial menu,
  its own settings window). Only its wheel emulation was observed.
- **Wheel guard against the real driver.** Tested with synthetic wheel events while
  reports were fed; the real timing between the driver's wheel events and the HID
  reports was not measured.
- **A real gamepad** after the exclusion change (unit-tested only; no pad here).
- **Other SpaceMouse models.** Only `256F:C631` was available. Split-layout models
  are covered by a descriptor written from the documented layout, not a recorded one.
- **Icons in Windows.** Taskbar, Explorer file-association icon, installer and
  shortcut were not looked at on screen; Windows caches icons, so judge on a fresh
  icon cache. On a light Explorer background the mark's white outline does not show
  (white on white); the cube does. That is the art.
- **Integrated GPU.** All frame rates are from an RTX 5090.
- **Alt-scrub on the packaged build.** Alt is swallowed during a scrub so Windows
  does not take it for the window menu; checked with synthetic input only.

## Deviations from the plan

- Settings folder is `asset-viewer`, not `AssetViewer` (see above).
- Background blur: the plan expected `backgroundBlurriness` to win; the Gaussian did.
- Icon: redrawn up to 32 px, not 24; four titlebar sizes instead of two.
- Orbit-capture dolly stops short of the pivot instead of only slowing down.
- Wheel guard holds 250 ms after rest, not 150 ms.
- Only `setDevicePermissionHandler` is installed in main; a permission-check handler
  turned out not to be needed and would have touched every other permission.
- Dominance filter added after the capture showed the axis coupling.
- Sensitivity settings and the full-travel calibration were not in the plan; they
  came from the owner's first pass at the device.

## Files

New: `src/main/settingsFile.ts`, `src/main/hidAccess.ts`,
`src/shared/spaceMouseDevices.ts`, `src/renderer/app/state/prefRules.ts`,
`src/renderer/app/ui/scrubField.ts`, `src/renderer/viewer/gridSpec.ts`,
`src/renderer/viewer/controls/spaceMouseReport.ts`, `spaceMouseMath.ts`,
`spaceMouseController.ts`, `src/renderer/assets/app-icon-{16,20,24,32}.png`,
`scripts/qa/launch.mjs`, `checkPreferences.mjs`, `checkSpaceMouse.mjs`,
`measureBackgroundBlur.mjs`, and tests `settingsFile`, `prefRules`, `gridSpec`,
`scrubField`, `iconPipeline`, `spaceMouseDevices`, `spaceMouseReport`,
`spaceMouseMath`, `spaceMouseNavigation`.

Rewritten: `settingsStore.ts` and its test, `scripts/render-icons.ts`.

Removed: `build/icon.svg`, `scripts/generate-icon.js`, `icon/icon.png`.
