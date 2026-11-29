# AssetViewer 0.6.0 — SpaceMouse, persistent preferences, app icon, outliner

Status: **implemented 2026-11-20** on branch `release/0.6.0`; decisions D1–D13 taken at
their defaults by the owner. What shipped, what was measured and where the build
deviates from this plan: `changelog.md`. Base: tag `v0.5.1` (`e04a64d`).
Input: the owner's v0.6.0 proposition (R1–R4, C1–C2). Every claim in it was checked
against the code, and the SpaceMouse route was tried on the hardware plugged into this
machine. Section 2 lists what differs from the proposition, section 3 the decisions
that are the owner's, section 4 what still needs a five-minute hardware session.

## 1. Short answer

The proposition is implementable as written, with five changes of substance:

1. **SpaceMouse needs no native module.** Chromium's WebHID reaches the device from
   the sandboxed renderer on `assetviewer://`, with no user gesture, once the main
   process grants it. Tried here on Electron 33.4.11 with a SpaceMouse Pro Wireless
   (`256F:C631`) while the 3DxWare driver was running: enumerate, descriptor, open all
   succeeded (`spike/capture-2026-11-20-c631-descriptor.log`). The main process only
   holds the permission filter. No node-gyp, no DLL, nothing to rebuild.
2. **Settings are not a file today.** They are one `localStorage` key inside
   Chromium's store. The durability and "hand-corrupted file" requirements need a real
   file, so the plan moves settings to `settings.json`, written by the main process.
3. **The device table in the proposition is incomplete** (the unit on this desk is not
   in it) and the report layout differs per model. The plan parses reports from the
   device's own HID descriptor, which WebHID hands over already parsed, and keeps a
   static table only as identity filter and fallback.
4. **Raw HID input is not routed by window focus.** Without a focus gate the cap would
   move AssetViewer's camera while the owner works in another application. Not in the
   proposition; added as a requirement.
5. **The 3DxWare driver emulates a mouse wheel for applications it does not know.** Its
   default profile maps cap tilt to wheel events, so with the driver running the app
   receives the HID report and a synthetic wheel event for the same gesture. The plan
   swallows wheel input while the cap is deflected (D13).

Order of work: hardware capture (owner, 5 min) → settings store → preference wiring and
boot order → rendering controls → grid → outliner → icon → SpaceMouse → QA and release.

## 2. Verification of the proposition

Confirmed as stated: A (nav modes, handoff, gamepad gate, no SpaceMouse code), B (only
two keys persist; in-code defaults AO off / bloom on / ACES), C (env-as-background sets
`scene.background`, no blur in app code), D (`GridHelper(20, 40)` = 0.5-unit cells),
E (outliner gated on more than one object), F (icon pipeline, placeholder titlebar SVG,
raw art present), `pbr-neutral` key, forced collapse at `main.ts:532`.

Corrections:

| # | Proposition says | What is true | Consequence |
|---|---|---|---|
| X1 | Settings file, wiped on version mismatch | `localStorage` key `assetviewer.settings.v1` (`settingsStore.ts:13`). Wipe-on-mismatch is confirmed (`:55`). Chromium commits `localStorage` to disk on a 5-second timer, without fsync | No file exists to corrupt or migrate, and a kill within 5 s of a change loses it. See D1 |
| X2 | Gamepad enumeration "would currently claim a SpaceMouse" | Chromium does list it as a gamepad (its raw-input fetcher registers the multi-axis usage), with `mapping === ""`, once an axis passes 0.5. The app would not let it drive: only `mapping === 'standard'` pads are accepted (`gamepadController.ts:120`). It would show the "Ignored. Non-standard mapping" warning, and only while gamepad navigation is on | Exclusion is still needed, for the notice. Smaller change than implied |
| X3 | Exclude by VID | `0x046D` is Logitech's VID and also covers Logitech gamepads | Match VID+PID for `0x046D`; whole VID only for `0x256F` |
| X4 | "Two 3-float vectors per input report" | Six signed 16-bit values, logical range ±350. On this unit all six are in report 1; older wired models send translation in report 1 and rotation in report 2 | Parse from the descriptor, merge partial reports |
| X5 | Product table `C632/C633/C635/C638/C63A/C641/C652` | The connected unit is `C631` (SpaceMouse Pro Wireless, cabled) and is missing, as are `C62E`, `C62F` and `C636` | Full table in section 4.1 |
| X6 | Main-process HID service, new native dependency | WebHID works in the renderer (verified) | `src/main/` gets a permission filter only. See D2 |
| X7 | Pivot: ray "along the initial push direction" | A twist or tilt has no direction into the scene. 3Dconnexion's own rule (manual, "Auto" rotation centre): whole model in view → centre of its volume; closer → the object near the centre of the view | Whole scene inside the view → bounds centre. Otherwise ray through the view centre at gesture start; miss → existing closest-approach-to-bounds rule (`traverseToOrbit`) |
| X8 | Roll ignored in perspective for Traverse-capture only | OrbitControls forces world-up on its next `update()`. Any roll picked up in Orbit-capture would snap on return | Roll ignored in both behaviours. See D4 |
| X9 | Boot applies state twice at ~390 and ~660 | Confirmed: `applyVisualizationSettings()` at `main.ts:165`, AO and bloom again at `:667`/`:675`. The flash has a second cause: the render loop starts at `:43`, before settings load at `:48`, and the HDR loads asynchronously | Settings load before `new ViewerApp`; the loop starts after the first environment resolves |
| X10 | "No blur exists anywhere on that path" | True for app code. three.js has `scene.backgroundBlurriness` built in (PMREM-filtered background, no extra pass) | Cheaper candidate than a Gaussian pass. See D5 |
| X11 | Raw art is ready to raster | 1304², fully opaque, square background `#2F2F2E`. At 16 px the white hexagon outline disappears and the seams smear (previewed at 16/24/32/48) | Key the background to transparent outside the hexagon; hand-tuned 16 and 24 px variants. See D10 |
| X12 | FIT button, "1/2 menu buttons" as separate cases | On this unit report 3 is a bitmask where button usage N sits at bit N−1, and usage 2 is FIT. On two-button models bit 1 is the right button, whose default is also Fit | One rule: bit 1 = Fit. Other bits ignored |

Found while reading, not in the proposition:

- **Focus gate** (short answer, item 4).
- **Two controls, one state, no sync.** `#ctrl-grid` toggles its own `active` class
  (`main.ts:496`) and never looks at `#vis-grid`; it starts un-highlighted while the
  grid is on. Control defaults are also duplicated in `index.html` (`checked`,
  `value="1.20"`). Persistence makes both visible on every boot. Fixed in WP2 by one
  `syncControlsFromState()`.
- **Orientation already survives loads within a session** (`clearModel` does not reset
  it). Persisting it is a small step, but see D8.
- **Dead icon files.** `icon/icon.png` is deleted in the working tree and referenced
  nowhere; `scripts/generate-icon.js` and `build/icon.svg` become dead once the PNG is
  the source. WP6 removes them.
- **Environment rotation and auto-rotate** are not in R2.1. See D7.

## 3. Decisions for the owner

Each has a default. "Defaults" as a reply is enough to start.

| # | Decision | Default (recommended) | Alternative |
|---|---|---|---|
| D1 | Where settings live | `settings.json` in the app data folder, written by the main process: temp file, flush, rename. Synchronous IPC, so a setter returns after the bytes are on disk. v1 values are imported once from `localStorage` | Stay on `localStorage`: no file to hand-corrupt (acceptance 7 untestable), and up to 5 s of changes lost on a kill (C1 not met) |
| D2 | HID route | WebHID in the renderer, permission filter in main | `node-hid` or FFI in main: new native dependency, asar unpack, rebuild on every Electron bump |
| D3 | When capture ends | Capture is the `'spacemouse'` mode. It ends when the cap has rested ~200 ms, on a mouse press on the canvas (not on wheel, see D13), on an explicit mode switch, on window blur, or on disconnect. Each exit runs the same handoff back to the mode it came from. At rest the active mode is always Orbit or Traverse | Stay in `'spacemouse'` until the mouse is used: status bar, auto-rotate and shortcuts would need a third resting state |
| D4 | Roll | Ignored in both behaviours | Allow roll in Orbit-capture and accept a snap on return |
| D5 | Background blur | Build both behind one flag in WP3, compare by eye and by frame time, ship one. Expected winner: `backgroundBlurriness` (no pass, correct behind glass). The separable Gaussian is the proposition's first choice and stays the candidate to beat | Gaussian only, as R2.5 orders |
| D6 | Grid meaning | Cell = `0.5 × scale × unit`; extent = `count × cell`. `unit` is a power of ten taken from the scene radius (1 for an empty scene and for anything around today's 5-unit reference), so a millimetre part and a building both get a readable grid. The grid stays on the world origin at Y = 0. Defaults: count 40, scale 1.0 = today's plate | Fixed unit (extent never adapts), or centre the grid under the asset |
| D7 | Keys beyond R2.1 | Persist environment rotation. Do not persist auto-rotate | Persist both, or neither |
| D8 | Orientation | Persist the current correction (one of 24 axis-aligned states) and apply it at boot, which matches today's in-session behaviour | Do not persist: a Z-up correction left on will tilt the next Y-up asset opened days later |
| D9 | Self-heal granularity | Unparseable file → defaults, old file kept once as `settings.json.corrupt`. Parseable file with bad values → only those keys reset. Both rewrite a clean file immediately | Any error resets the whole file, as C1 literally says; one bad value would then wipe every preference |
| D10 | Icon background | Transparent outside the hexagon, in every size and in the titlebar | Keep the dark square tile: visible as a lighter box on the `#141414` titlebar |
| D11 | Outliner auto-open | Remove it. The panel follows its persisted state; first-run default is expanded (it is one row) | Keep auto-open when a second object arrives: it would overrule the persisted state |
| D12 | Pro buttons other than FIT | Ignored in 0.6.0 | MENU opens Settings; T / R / F snap to views |
| D13 | Driver wheel emulation | Handle it inside the app: canvas wheel events are dropped while any raw axis is off zero and for 150 ms after. Nothing is written outside the app's own folders | Write a `AssetViewer-KMJ.xml` profile into `%APPDATA%\3Dconnexion\3DxWare\Cfg` that disables the driver's bindings for this exe (the route the community Unreal plugin takes). Cleaner input, but the app then writes into another vendor's settings, also in portable mode. Fallback if the in-app rule leaks in WP0 |

## 4. To verify before SpaceMouse code is written (WP0)

One session, about five minutes, owner at the device:

    node_modules\electron\dist\electron.exe plannedUpdates\0.6.0\spike --show

The window lists four gestures. The log (`spike/out.log`) then answers:

1. **Axis signs and ranges** per gesture, and whether the cap keeps reporting while
   held steady (decides the stale-input rule).
2. **What exactly 3DxWare injects** into an application it does not know: which
   gestures produce wheel events, how many, and whether any key events arrive. This
   sizes the D13 rule.
3. **The device's `id` string in the Gamepad API** (the exclusion parses vendor and
   product from it; the format is known, the product-name part is not).
4. **Button report bytes** for FIT and the others, and whether the driver also reacts
   to them (radial menu, its own settings window).

Recorded bytes from this session become the fixtures for the parser tests (R1.7).

### 4.1 Research results (2026-11-20)

Verified on this machine:

- WebHID from a sandboxed renderer on `assetviewer://`: `getDevices()` returns the
  device with no gesture once `setDevicePermissionHandler` grants it; `open()` succeeds
  beside the running 3DxWare driver.
- C631 descriptor: one collection, usage page 1 / usage 8. Input report 1 = X, Y, Z,
  Rx, Ry, Rz, each 16-bit, ±350. Report 3 = button bitmask (usages 1–3, 5–6, 9, 13–16,
  23–27; usage N at bit N−1). Report 23 = battery. Output report 4 = LED.
- `app.getPath('userData')` follows the portable `appData` override (resolves to
  `data/asset-viewer` beside the exe; the folder takes package.json `name`), so one call serves both builds.
- three.js r170: `UnrealBloomPass.strength` feeds the pass's mip composite (`:265`),
  `GTAOPass.blendIntensity` feeds its blend (`:417`), `scene.backgroundBlurriness`
  accepts a PMREM background (`WebGLBackground.js:35`, `:90`).

From sources (PySpaceMouse `devices.toml`, spacenavd `dev.c`, 3Dconnexion FAQ and
manual, Chromium 130 and Electron 33 source):

| VID:PID | Model | Rotation arrives in |
|---|---|---|
| 046D:C625 / C626 / C627 / C629 / C62B | SpacePilot, SpaceNavigator, SpaceExplorer, SpacePilot Pro, SpaceMouse Pro | report 2 |
| 256F:C635, C641 | SpaceMouse Compact, SpaceMouse Module USB (identity of C641 uncertain) | report 2 |
| 256F:C62E, C62F | SpaceMouse Wireless: cabled, receiver | report 1 |
| 256F:C631, C632, C638 | SpaceMouse Pro Wireless: cabled, receiver, Bluetooth | report 1 |
| 256F:C633 | SpaceMouse Enterprise | report 1 |
| 256F:C63A | SpaceMouse Wireless, Bluetooth | report 1 |
| 256F:C652 | Universal Receiver (also exposes a mouse interface, to be skipped) | report 1 |
| 256F:C636 | SpaceMouse Module | not documented; descriptor decides |

- Values are signed 16-bit little-endian, scale 350, on every model. Buttons are always
  report 3. Blender and FreeCAD do not key on the product: a report 1 of 12 data bytes
  or more carries rotation too. The descriptor walk gives the same answer.
- PySpaceMouse's sign convention: x +, y −, z −, pitch −, roll −, yaw +. To be
  confirmed by the capture, not assumed.
- Chromium: the multi-axis usage is not on the WebHID protected list and neither
  vendor is on the HID blocklist. `requestDevice()` needs a user gesture;
  `getDevices()` does not. Gamepad `id` format: `"<name> (Vendor: 256f Product: c631)"`.
- `localStorage`: 5 s default commit delay, rate-limited to 60 commits an hour, no fsync.
- 3DxWare: per-application profiles inherit a default that maps tilt to the mouse
  wheel. A profile named `<exe>-KMJ.xml` in `%APPDATA%\3Dconnexion\3DxWare\Cfg` can
  disable it (mechanism taken from the community Unreal plugin; no official schema).
- 3Dconnexion manual: "Target Camera Mode" orbits the rotation centre; "Fly Mode"
  treats the cap as the camera; "Lock Horizon" keeps the horizon level. The community
  Unreal plugin's default ignores roll and keeps yaw in world space. No statement was
  found for 3Dconnexion's official Unreal plugin.

## 5. Work packages

One commit per package. `npm test` and `npm run typecheck` green at each.

### WP1 — Settings store v2 (R2.9, C1)

Files: `app/state/settingsStore.ts` (rewrite), new `src/main/settingsFile.ts`,
`src/preload/index.ts`, `src/renderer/types.d.ts`, `tests/settingsStore.test.ts`,
new `tests/settingsFile.test.ts`.

- `settingsFile.ts`: `readText()` and `writeTextAtomic(text)`, both synchronous.
  Folder: `app.getPath('userData')` (portable: `data/asset-viewer` beside the exe).
  Exposed over `ipcRenderer.sendSync` as `electronAPI.settings.read()` / `.write(text)`.
- The store stays pure with an injected backend (the existing `SettingsStorage`
  shape), so tests keep their fake. Default backend = the file bridge.
- Schema v2, flat keys, one validator per key (type, range or enum, default).
- `MIGRATIONS: Record<number, (raw) => raw>`, applied in sequence from the stored
  version. A migration only renames, translates or drops deprecated keys; it never
  resets a key that is present and valid. v1 → v2 carries `gamepadEnabled` and
  `invertLookY`.
- Stored version newer than the build: read what validates, default the rest.
- Unknown keys are kept verbatim on rewrite. The file is stamped with the running
  build's version, so a later upgrade re-runs its (idempotent) migrations.
- First run of 0.6.0: file absent and `localStorage` has the v1 key → import, write
  the file, leave the old key in place (a downgrade to 0.5.1 still finds it).
- API: `store.get()`, `store.set(key, value)` (validate → write through),
  `store.reset(keys)`, `store.lastError`. A failed write keeps the value in memory,
  retries on the next change and on a 1 s timer, and shows a line in Settings until a
  write succeeds.
- Sliders: write on `input` at most every 100 ms, always on `change`.

Tests (round trip = write, new store instance, read): v1 → v2 carry; v1 import from
`localStorage`; corrupt text; wrong-typed value resets one key only; newer version
tolerated; unknown key survives a rewrite; every setter writes through; failed write
then recovery; atomic write leaves no partial file (temp file with a throwing rename).
The four existing v1 tests are replaced by their v2 equivalents; none is weakened.

### WP2 — Preference wiring, one boot apply, panels, Reset (R2.1–R2.3, R2.7, R2.8)

Files: `main.ts`, `app/state/viewerState.ts`, `app/ui/settingsModal.ts`, `index.html`.

- Boot order: load store → build `ViewerState` from it → `new ViewerApp` →
  `applyViewerPrefs()` once → `syncControlsFromState()` once → wait for the first
  `setEnvironment()` (capped at 500 ms) → `startRenderLoop()`.
- Remove the second AO/bloom apply (`main.ts:667`, `:675`) and the hard-coded control
  defaults in `index.html`. The per-load re-apply (`main.ts:203`, `:905`) stays: new
  meshes need the material mode and point size.
- Defaults: AO off, bloom off, tone mapping `pbr-neutral`
  (`DEFAULT_TONE_MAPPING_KEY`, `viewerState.ts`, `ViewerApp.ts:211`). A stored tone
  mapping is validated against `TONE_MAPPING_OPTIONS` and otherwise left alone.
- Every control handler goes through one `setPref(key, value)`: state, viewer, store.
- Panels: delete the forced collapse (`main.ts:532`); each `.panel` reads and writes
  `panel.<name>.collapsed`. First-run default stays collapsed (outliner: see D11).
- Fix the `#ctrl-grid` / `#vis-grid` drift through `syncControlsFromState()`.
- Settings window: new "Viewer" tab with **Reset viewer preferences**. It asks first
  (the existing confirm modal), then `store.reset(viewerKeys)`, `applyViewerPrefs()`,
  `syncControlsFromState()`. Navigation keys keep their own reset.
- Audit for siblings of the forced-collapse pattern: `outliner.ts:59` (D11), the two
  found above. Result goes in the changelog.

### WP3 — AO and bloom intensity, background blur (R2.4, R2.5)

Files: `viewer/postprocessing.ts`, `viewer/ViewerApp.ts`, `index.html`, `main.ts`.

- AO slider 0–1, step 0.01, default 0.85 → `aoPass.blendIntensity`.
- Bloom slider 0–1, step 0.01, default 0.15 → `bloomPass.strength`. That value feeds
  the pass's own mip composite, so it holds on both output paths.
- Each slider sits under its switch and is disabled while the switch is off.
- Blur switch directly under "Environment as background", shown only while that is on,
  stored under its own key, untouched by the parent switch. Candidates per D5:
  (a) `scene.background = envPMREM` + `backgroundBlurriness`; (b) background rendered
  alone at half resolution, separable Gaussian, composited under the scene by coverage
  through an extended `BackgroundCompositePass`. Measure both with the uncapped-fps
  launch flags on the heaviest sample; record the numbers in the changelog.
- Test: pure `blurControlVisible(envAsBackground)` and the store keys; sliders by
  round trip.

### WP4 — Grid controls (R2.6)

Files: new `app/ui/scrubField.ts`, new `viewer/gridSpec.ts`, `ViewerApp.ts`,
`index.html`, `app.css`, tests for both new modules.

- `gridSpec(count, scale, sceneRadius)` → `{ size, divisions }`, pure (D6).
- `ViewerApp.setGrid(count, scale)` disposes and rebuilds the helper only. It does not
  touch camera, controls or bounds. Rebuilt again when the scene radius changes unit.
- `scrubField`: pure `scrubValue(start, dx, dy, { step, alt, shift, min, max, integer })`
  with `delta = dx − dy`, 4 px per step, Alt ×0.1, Shift ×5. Thin DOM glue with pointer
  capture. Movement under 3 px = click = text entry, committed on Enter or blur;
  invalid text restores the previous value. Count: integer 2–400, step 1. Scale:
  0.01–100, step 0.1.
- Check on the packaged build that releasing Alt after a scrub does not open the
  window menu.

### WP5 — Outliner (R4)

Files: `app/ui/outliner.ts`, `index.html` comment, `tests/sceneObjects.test.ts` or a
new outliner test.

- `visible = objects.length >= 1`. Auto-open removed (D11).
- Unchanged and re-checked: implicit single-object transform (`ViewerApp.ts:591`), the
  "select an object" toast only with more than one object, removing the last object
  equals Close Model (`removeObject` already calls `clearModel` + `resetLoadedFile`).

### WP6 — Icon from the raw art (R3)

Files: `scripts/render-icons.ts`, `build/icon.ico`, `build/icon.png`, new
`src/renderer/assets/app-icon-16.png` and `-32.png`, `index.html`, `app.css`, new
`tests/iconPipeline.test.ts`. Removed: `build/icon.svg`, `scripts/generate-icon.js`,
`icon/icon.png`. `tests/iconAssets.test.ts` is not edited.

- Source: `icon/assetViewer_icon_rawArt.png`. Steps: fit the hexagon's six corners,
  build an antialiased polygon mask, alpha outside it → 0, crop to the mark plus 3%
  margin (the mark now fills 74% of the canvas).
- Ladder 16..256 by Lanczos from the cropped master, light unsharp mask at 48 and below.
  16 and 24 get a tuned variant: outline thickened to one pixel, cube edges snapped to
  the pixel grid, same palette and proportions.
- Titlebar: `<img>` with `srcset` 16/32 from the same run, replacing the inline SVG.
- New test: the pipeline is deterministic, the titlebar PNGs exist at 16² and 32² with
  transparent corners, and the ICO's 256 entry matches the cropped master.
- End-to-end check on the NSIS build: exe, taskbar, Explorer association icon,
  installer and shortcut. Windows caches icons; clear the icon cache or use a fresh
  account before judging.

### WP7 — SpaceMouse (R1)

New: `src/shared/spaceMouseDevices.ts`, `src/main/hidAccess.ts`,
`viewer/controls/spaceMouseReport.ts`, `spaceMouseMath.ts`, `spaceMouseController.ts`.
Changed: `NavigationController.ts`, `traverseController.ts`, `traverseMath.ts`,
`gamepadController.ts`, `ViewerApp.ts`, `main.ts`, `settingsModal.ts`, `index.html`,
`app.css`, `src/main/index.ts`, `src/preload/index.ts`, `style.md`.

1. **Identity** (`spaceMouseDevices.ts`, shared by main and renderer): product table,
   `is3dconnexionDevice(vid, pid)`, `is3dconnexionGamepadId(id)`.
2. **Permission** (`hidAccess.ts`): `setDevicePermissionHandler` and
   `setPermissionCheckHandler` grant HID only for a table match, only to the app's own
   origin (plus the dev server), and only while the setting is on. The renderer reports
   the setting over IPC. Off = main refuses, renderer never calls `navigator.hid`.
3. **Parsing** (`spaceMouseReport.ts`, pure): `layoutFromCollections()` walks the
   collection with usage page 1 / usage 8 and records report id, bit offset, size and
   logical range for X, Y, Z, Rx, Ry, Rz and the button bits. `parseReport()` returns
   the axes a report carries; the controller merges them. A device whose descriptor
   lacks those six usages is rejected (the 6DOF shape check). Static layouts from the
   table are the fallback. The layout of the C631 is written in the file header from
   the capture.
4. **Filtering** (`spaceMouseMath.ts`, pure): normalise to −1..1, radial deadzone per
   vector, response curve, exponential low-pass, `stepCapture(state, input, now)`.
5. **Mode** (`SpaceMouseMode`, name `'spacemouse'`, registered in the manager):
   - Entry is requested by the controller when a filtered vector leaves the deadzone,
     the window has focus, no mouse button is down on the canvas and no gizmo drag is
     running. The manager records `returnMode`.
   - From Orbit (3Dconnexion's Target Camera sense): damping flushed, pose taken with
     `orbitToTraverse`, pivot picked once per gesture by the X7 rule (the raycast runs
     against `modelRoot` and is skipped above a triangle budget). Translation pans and
     dollies in proportion to the pivot distance; rotation yaws about world-up and
     pitches about camera-right through the pivot, pitch clamped at ±89.9°.
   - From Traverse: the same integration as Traverse. `TraverseController.update`'s
     wish-and-velocity block moves into `traverseMath.flyStep()` and both callers use
     it, so speed, damping and `speedMult` are shared by construction.
   - Exit (D3) runs `traverseToOrbit` with the pivot as the preferred point, or hands
     the shared yaw/pitch pose back to Traverse. A mouse press is caught in the capture
     phase on `window`, so the mode has switched before the canvas listeners of Orbit
     or Traverse see the same event: the press that takes over also starts the drag.
     After a mouse takeover the cap must return to rest before it can capture again.
   - Axes are levels, integrated once per frame by the active mode only. No deltas are
     queued, so nothing can apply twice.
   - Wheel guard (D13): a capture-phase listener drops canvas wheel events while any
     raw axis is off zero and for 150 ms after, in every mode, so the driver's
     emulated wheel never reaches Orbit's zoom or Traverse's dolly.
6. **Gamepad exclusion**: `gamepadController.poll()` drops 3Dconnexion ids before the
   standard-mapping filter and the non-standard notice.
7. **HUD**: `#spacemouse-hud` top right of the viewport (the corner is free), dark blue
   translucent, text "Space Mouse", `data-capture="true|false"`, 200 ms fade. `style.md`
   records the exception to the no-blue rule: this overlay only.
8. **Buttons**: bit 1 → `fitCameraToModel()` on the press edge. Others ignored.
9. **Settings**: Navigation tab gets "SpaceMouse" (default on) and a status line
   (device name, or "No device connected"). Help window gets a SpaceMouse section.

Tests: report parser against the recorded descriptor and bytes (combined and split
layouts); identity table; wheel guard (dropped while an axis is off zero, passed 150 ms
after rest); gamepad exclusion in both directions (a 3Dconnexion id never
reaches the notice; a Logitech pad id is not excluded); `hidDeviceAllowed` with the
setting off; `stepCapture` (deadzone, rest timeout, re-arm after mouse takeover, blur);
handoffs orbit → spacemouse → orbit and traverse → spacemouse → traverse in
`cameraHandoff.test.ts` style (view direction and position unchanged to 1e-9, repeated
ten times); manager test that Orbit's `controls.update()` is not called during capture;
HUD state from the capture state.

Real-device pass with the owner on the packaged build, per the 0.4.1 lesson: capture
log over `--remote-debugging-port`, both behaviours, mouse takeover in both, twenty
alternations with screenshot hashes before and after each handoff.

### WP8 — QA, documents, release

- `scripts/qa/checkSettings.mjs` extended: set every R2.1 key, kill the process tree,
  relaunch, compare; first-frame screenshot against the steady state (no flash).
- Hand-corrupt `settings.json`, relaunch, change one value, relaunch.
- Portable build: `settings.json` lands in `data/asset-viewer/` beside the exe, nothing
  new under `%APPDATA%`.
- `plannedUpdates/0.6.0/changelog.md`, README, `style.md`, `docs/Website-manifest.md`,
  `.oni/memory.md`. Version 0.6.0. `npm run release`, local tag `v0.6.0`, no push.

## 6. Acceptance criteria → where they are met

| AC | Package | Proof |
|---|---|---|
| 1, 2 | WP7 | handoff and capture unit tests; real-device pass |
| 3 | WP7 | exclusion tests; `hidDeviceAllowed` off; gamepad regression run |
| 4 | WP1–WP3, WP8 | round-trip tests; kill-and-relaunch script; first-frame comparison |
| 5 | WP2 | defaults test; stored tone mapping untouched by load |
| 6 | WP4 | `scrubValue` and `gridSpec` tests; camera pose equal before and after a rebuild |
| 7 | WP1, WP8 | migration and self-heal tests; manual corrupt-file run |
| 8 | WP6 | `iconAssets` unmodified and green; new pipeline test; NSIS spot-check |
| 9 | WP5 | outliner visibility test; transform rules re-run |
| 10 | all | `registrationMatrix`, format gate and modal tests untouched; portable check |

## 7. Risks

- **3DxWare double input.** Known for tilt → wheel; the capture shows whether keys or
  buttons are affected too. If the in-app wheel guard is not enough, D13's alternative
  (a driver profile) is the fallback and needs the owner's yes.
- **Pivot raycast on very large meshes** hitches once per gesture. Triangle budget and
  bounds fallback bound it.
- **Feel** (deadzone, curve, rates, direction sense in Orbit-capture) cannot be set from
  a desk without the device in hand. One tuning session with the owner is planned
  inside WP7; the constants live in one block.
- **Synchronous settings writes** block the renderer for the duration of a ~1 KB file
  write. Throttled on slider drags; measured in WP8.

## 8. Out of scope

Navlib / 3DxWare SDK integration, SpaceMouse settings beyond on/off (speed, invert,
per-axis), view buttons, LED or battery display, orthographic views, a light theme,
new formats.
