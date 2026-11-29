# 0.4.0 plan — review findings

Reviewed 2026-10-09 against the working tree, the 0.3.3 plan + changelog, the roadmap (Phase 2.75 / 2.8), the UE 5.8.2 install on this machine (with engine source), and the three r170 / vendored sources in `node_modules`.
**Status (updated after review): applied to `plan.md` on 2026-10-09** — see its *Revision history*. Findings that conflict with a locked owner Decision were *not* applied as changes; they are `plan.md` **Open questions 5–7** (units D7, Shift boost, NAV-0 scope) with the Decision text left as locked. This file stays as the evidence record. The tree is not a git checkout; "stale" below means "differs from what the tree shows today", and line numbers are as of the review.

Baseline when reviewed: `npm test` 159/159 pass; `npm run typecheck` exits 0 (but see D5 — it does not look at the renderer).

---

## 1. Verdict

1. **Landmark hygiene is good.** Every `file:line` claim I checked is exact or within ±4 lines. A handful are wrong or stale (§3): the `viewerState.ts` path, "0.3.3 in flight", the "0.3.2 compressed-texture handling", and the `ExportFormat` duplicate count.
2. **0.3.3 has shipped** (its changelog says SHIPPED; `package.json` is 0.3.3). The "0.3.3 lands first" dependency is already met. NAV-1 should be written against the *shipped* code (`fit.ts`, the About modal), which differs from the 0.3.3 plan text.
3. **The NAV-2 keymap does not match UE 5.8.2.** Verified in Epic's source (§4 Q1): vertical is **E up / Q down** (C/Z are FOV), there is **no Shift boost**, the wheel step is **×1.1**, plain wheel **dollies**, and LMB-drag is **planar move + yaw**.
4. **Four design defects would bite on first implementation** (D1–D4): OrbitControls keeps overwriting the camera; W/A collide with the live wireframe/axes shortcuts; FBX array compression needs zlib, not raw deflate; the native File → Export → FBX menu has no texture-mode choice.
5. **The motivating use-case has a gap:** Gaussian splats have no bounds today, so Frame and the 0.3.3 camera limits never run for them, and Traverse has no scale reference (D6).

Decisions that need the owner (everything else is a plan edit): **D7 units**, **Shift boost as an app extension?**, **D4 menu behaviour**, adding a **NAV-0 bounds task**, installing **Blender 5.x + `usd-core`** (§6).

---

## 2. How this was checked

- Read every cited source location in the tree; grepped for claims about absence (`localStorage`, `contextmenu`, `isCompressedTexture`, Gamepad API — all absent from `src/`).
- Ran `npm test`, `tsc -p tsconfig.electron.json`, and `tsc -p tsconfig.json` (the latter to see what the gate does *not* cover).
- UE: `<UE 5.8 install>` is **5.8.2** with `Engine\Source`. Read `EditorViewportClient.cpp`, `CameraController.{h,cpp}`, `EditorViewportSettings.h`, the new `ViewportInteractions/*`, and `Engine\Config\BaseEditorPerProjectUserSettings.ini`. Your 5.8 user config (`%LOCALAPPDATA%\UnrealEngine\5.8\Saved\Config\WindowsEditor`) has **no navigation overrides**, so defaults are what you experience. Diffed the key chords against the 5.6 and 5.7 sources also installed.
- Dumped the node skeleton and footer of `test-assets/fixtures/RotationTest.fbx` (a DCC-written binary 7400 file) with a throwaway script (scratchpad only).
- Not verified (labelled where it matters): Autodesk/Maya behaviour, any running of the export code in a browser (needs canvas), Chromium internals beyond MDN/W3C text.

---

## 3. Landmark verification

| Plan claim | Status | Actual / note |
|---|---|---|
| `ModelExporter.ts:74-75`, `:129-140`, `:77-78`, `:149-177`, notice texts | ✅ exact | FBX/USDC notice strings match. (0.3.3 OBJ-3 step 6's reworded FBX notice was never applied — moot, it's deleted in FBX-4.) |
| `registry.ts:24`, `:37-43` | ✅ exact | `run(asset, orientation)` has no options param yet (additive, as planned). |
| `exportFile.ts:12` usdc filter | ✅ line / ⚠ reachability | `EXPORT_FILTERS` is read only by `saveExportFile` (single-file results). `usd`/`usdc` return *packages* (`ModelExporter.ts:164-175`), so entries `:11-12` are dead before and after USDC-3 unless single-file `.usdc` is emitted (L2). |
| `loaders/fbx.ts` parse call | ✅ | 17 lines, as described. |
| Vendored USD parser "r185, PR #32704" + `tests/usdCrate.test.ts` | ✅ / ⚠ | Header: r185 snapshot, PR + 5 follow-ups. PR #32704 itself merged 2026-01-13 into r183. The test builds only a synthetic **0.3.0** empty-root crate (`usdCrate.test.ts:78`); nothing in-repo exercises compressed (≥0.4) sections. |
| `objWriter.ts` + `tests/objWriter.test.ts` precedent | ✅ | |
| `ModelExporter.ts:4` fflate import | ✅ line / ⚠ content | Imports only `strFromU8, unzipSync`. `zlibSync` exists in the same module (needed, D3). |
| three r170; no FBX/USDC writer; `USDZExporter` = ASCII | ✅ | `USDZExporter.js:211` declares `metersPerUnit = 1` (D7). |
| "`ExportFormat` is defined twice" | ❌ undercount | Also inlined 3× in `preload/index.ts:18, 88, 89`; `types.d.ts` imports ModelExporter's. EXP-0 must cover preload. |
| `collectTextureExports` as the map source | ⚠ | Exists (`exportUtils.ts:74`) but covers 6 slots only; see D8. |
| "reuse the MTL `Ns` heuristic" | ✅ / ⚠ | `objWriter.ts:191` `(1 − roughness)·1000`. It's app code → the addon boundary test forbids importing it; it's also an OBJ-scale (0–1000) number. |
| "same honesty rule as the 0.3.2 compressed-texture handling" (plan line 11; FBX-3 step 4 "house pattern") | ❌ not in tree | `isCompressedTexture` appears nowhere in `src/`; 0.3.2 docs don't mention it. It was specified in the 0.3.3 plan (OBJ-3 step 4) but not implemented. |
| `registrationMatrix` "dialog filters" check (USDC-3 step 2) | ❌ | The test of that name (`registrationMatrix.test.ts:33`) only checks extension uniqueness in `FORMATS`. It never touches `exportFile.ts`. |
| "typecheck runs separately" / EXP-0 & REL-10 typecheck gate | ⚠ | Gate = `tsc -p tsconfig.electron.json` = main + preload only (D5). |
| `controls/` empty | ✅ | |
| `ViewerApp.ts:4`, `:124-131`, `:848-849`, `:682-683` | ✅ | `fitCameraToModel` is `:490-521` (plan `~:487-520`, fine). |
| "`maxDistance` 200 — 0.3.3 CAM-1 rewrites these lines" | ❌ stale | CAM-1 shipped. `:129-130` are now just startup defaults (comment `:127-128`); per-load limits are applied in `fitCameraToModel` `:499-506` via `fit.ts:computeCameraLimits` (near r/1000, far 4000r, min r/100, max 20r). |
| `index.html:86-105` `#viewport-controls` | ⚠ | Block is `:86-110` (`#ctrl-fullscreen` ends `:109`). `:65-79` toolbar ✅ (65-78), `:324` gear ✅. |
| `main.ts:331-345`, `:318-328`, `:467-482` | ✅ | (331-347; 317-328; 467-482). |
| "no `contextmenu` handler on the canvas" | ✅ / ⚠ | True for app code. OrbitControls registers its own and `preventDefault`s while enabled (`OrbitControls.js:198, 1487-1493`); Electron shows no native menu here anyway (no `context-menu` handler in `src/main`). |
| `state/viewerState.ts` (NAV-3 file list) | ❌ wrong path | Actual `src/renderer/app/state/viewerState.ts`. It has no persistence, and `localStorage` is not used anywhere in `src/`. |
| "0.3.3 gear modal = About/Settings" | ⚠ | Modal exists but is titled **"About AssetViewer"** (`index.html:373-401`), opened by the gear (`main.ts:803`) and Help → About. |
| "0.3.3 stays in flight" (Decision 1), "hard dependency: 0.3.3 first" | ❌ stale | Shipped. |
| QAX-1 "Modify `0.4.0/changelog.md`" | ⚠ | File doesn't exist yet → Create. |

---

## 4. Research answers

### Q1 — UE 5.8 bindings (verified in 5.8.2 source)

Key chords are **identical in 5.6, 5.7 and 5.8**, but two behaviours changed between 5.6 and 5.7 — which is concrete evidence for the plan's "moving target" risk:
- **5.6 had a Shift ×2 speed boost** (5.6 `EditorViewportClient.cpp:2081`; effective only with the "experimental navigation" pref, because Shift otherwise cancels the fly keys). **It is gone in 5.7 and 5.8.**
- The **×1.1 / ×0.9 wheel step is new in 5.7**; 5.6 stepped `FlightCameraSpeedScale` by +0.2/+0.5 within 0.1–10 (or 8 discrete settings).

5.8 also adds a second, equivalent implementation of navigation (the interactive-tools `ViewportInteractions` path, used with the new gizmo); defaults match the classic path. Paths below are under `…\UE_5.8\Engine\Source\Editor\UnrealEd\` unless noted.

| Input | UE 5.8.2 behaviour | Source | vs plan |
|---|---|---|---|
| RMB drag | Look. yaw/pitch += Δ · **0.2°/px** (`MouseSensitivty`), pitch ±90°, applied **directly — no smoothing** | `Private/EditorViewportClient.cpp:5627-5637`, `Private/Settings/SettingsClasses.cpp:985`, `Public/CameraController.h:206` | ✓ — but drop the planned look smoothing |
| W / S / A / D | Fly fwd/back/strafe **while LMB, MMB or RMB is down** (default `WASD_RMBOnly`) and **no Alt/Ctrl/Shift/Cmd held**. Arrow keys fly too (unmodified, any time) | `EditorViewportClient.cpp:2134-2146`, `:7570-7573`; `Engine/Config/BaseEditorPerProjectUserSettings.ini:339` | ≈ — "any mouse button; modifiers cancel" |
| **E / Q** | **World up / world down** | `:7575-7576` | ❌ plan says "E/C" |
| R / F | Camera-**local** up / down (with a button down; `F` alone = Focus) | `:7577-7578` | optional |
| **C / Z** | **FOV zoom in / out**, momentary (FOV springs back) | `:7580-7581`; `CameraController.h:213-219` | ❌ plan uses C as "down" |
| Wheel, a button held | Camera speed **×1.1 up / ×0.9 down**; absolute range 1e-5 … 1e4, default 1.0 | `:4473-4490`, `ViewportCameraSpeedMouseWheelInteraction.cpp:43,62`, `Public/Settings/EditorViewportSettings.h:58-67` | ❌ plan: ×1.15, clamp [0.01, 1000] |
| **Wheel, no button** | **Dolly** along the view direction, `speed · 32` units per notch | `:4444-4471`, `:3773-3789` | ❌ missing from plan |
| **Shift** | **No boost in 5.7 / 5.8.** Holding Shift *disables* the fly keys (unless the "experimental navigation" pref is on). (5.6 had ×2 behind that pref; removed in 5.7) | `:2134-2142`, `:5794`; 5.6 `:2081` | ❌ plan "Shift ×4 (verify)" |
| LMB drag | **Planar** move along heading (Δy) **+ yaw** (Δx) — not along pitch | `:5599-5607` | ❌ plan "dolly along view direction" |
| MMB drag | Pan, camera-relative. **LMB+RMB drag** also pans (vertical = world Z) | `:5608-5626` | ✓ / add |
| Alt+LMB / Alt+RMB / Alt+MMB | Orbit / dolly / pan about the pivot | `Experimental/…/ViewportOrbitInteraction.cpp:18-21`, `ViewportDollyInteraction.cpp:15-17`, `ViewportPanInteraction.cpp:22-23` | ✓ partial (plan: Alt+LMB only) |
| F | Focus selection | `Private/EditorViewportCommands.cpp:205` | ✓ |

**Feel, if "exactly UE" includes it.** Translation is a damped-velocity model: `v += impulse·20000·speed·dt; v −= v·min(0.75, 10·dt)` (`CameraController.cpp:238-253`, defaults `CameraController.h:203-204`) → terminal speed `2000·speed` units/s (20 m/s at speed 1, in cm units), ≈0.1 s ease-in/out. UE speeds are cm-based; ours must multiply a **scene-relative base** (D14).

Direct answers to the plan's three sub-questions:
- **Shift boost?** No, not in 5.8.2 (5.6 had ×2, 5.7 removed it). If you want one, ship it as a documented app extension, not as "UE behaviour".
- **E/C vs Q/E?** **E up, Q down** (world). `C`/`Z` are FOV, `R`/`F` are camera-local vertical.
- **Scroll-speed step?** **10 % per notch** (×1.1 / ×0.9).

Proposed NAV-2 table (paste-ready):

| Input | Action |
|---|---|
| RMB drag | Look (yaw/pitch), unsmoothed |
| W/S/A/D (+ arrows) while LMB/MMB/RMB held, no Alt/Ctrl/Shift | Fly forward/back/strafe, view-relative |
| E / Q (same condition) | World up / down |
| Wheel with a button held | Fly speed ×1.1 / ×0.9 (clamped, scene-relative) |
| Wheel with no button | Dolly along view direction |
| LMB drag | Planar move (Δy) + yaw (Δx) |
| MMB drag, LMB+RMB drag | Pan |
| Alt+LMB / Alt+RMB / Alt+MMB | Orbit / dolly / pan about the focus point |
| F | Frame model |
| *Extension (not UE)*: Shift while flying | ×N boost — owner call |
| *Optional*: R/F local up/down; C/Z FOV | Defer |

User-reported only (not official): 5.8.x forum threads describe WASD needing a click in the viewport and controller+mouse no longer combining, tied to the new gizmo path (workaround `Gizmos.Version 0`). It explains why 5.8 can *feel* different from 5.7 without the defaults above having changed.

### Q2 — Gamepad mapping

UE's editor viewport has its own gamepad scheme (`EditorViewportClient.cpp:1839-1932`): **LS** = move (X strafe, Y forward/back); **RS** = look (Y invertible); **LT = world down, RT = world up (analog)**; **LB/RB** = FOV out/in; **D-pad ↑/↓** = move-speed multiplier ±0.25 (0.25–5); **D-pad ←/→** = look-speed multiplier ±0.25 (0.25–3); per-axis deadzone 0.2 with rescale (`GetFilteredDelta`, `:1819-1835`); same damped-velocity physics.

Your proposal matches UE except vertical: **use triggers (analog) for up/down**, not LB/RB (digital). Recommended mapping (W3C Standard Gamepad indices):

| Control | Web index | Action |
|---|---|---|
| Left stick | `axes[0]`, `axes[1]` (web up = −1, invert Y) | Fly: strafe / forward-back, view-relative; magnitude scales speed |
| Right stick | `axes[2]`, `axes[3]` | Look (Invert-Y setting) |
| RT / LT | `buttons[7].value` / `buttons[6].value` | World up / down (analog) |
| D-pad ↑ ↓ | `buttons[12]`, `[13]` | Fly speed (×1.1 per press to match the wheel, or UE's ±0.25) |
| D-pad ← → | `buttons[14]`, `[15]` | Look sensitivity |
| A | `buttons[0]` | Frame model (app addition; UE has none) |
| LS click | `buttons[10]` | Boost (app extension, pairs with Shift) |
| LB / RB | `buttons[4]`, `[5]` | FOV — leave unbound until the app exposes FOV |

NAV-3 plan fixes:
- **`mapping: null` is wrong.** `Gamepad.mapping` is `"standard"` or `""` (empty string) — never `null`. Gate on `mapping === 'standard'`; the non-standard pads are exactly the phantom population.
- **Exposure rule (MDN/W3C text; not verified on this Electron build):** a pad that was already connected is only exposed to the page after the user presses a button or moves it; `getGamepads()` can be empty until then. So (a) poll `getGamepads()` once when the setting turns on — the event may never fire for an already-activated pad; (b) don't auto-switch on "first non-zero input" (noisy axes qualify) — require a button press, or axis > 0.5 sustained ≈100 ms.
- `getGamepads()` returns `null` slots as well as stale entries: filter both.
- Radial deadzone (plan) beats UE's per-axis; use UE's 0.2 unless 0.15 tests better. UE has no quadratic response curve — the damping supplies the ease; add the curve only if it feels better.

### Q3 — Settings placement: same modal, restructured

What exists: gear (`index.html:324`, tooltip "Settings") → `openAbout()` (`main.ts:803`) → modal titled **"About AssetViewer"** (`index.html:373-401`): version grid, associations checklist, footer **[Close] [Apply selected]**. Also reachable via Help → About (Ctrl+I, `menu.ts:68-73`). `.about-modal` already scrolls (`max-height: 80vh; overflow-y: auto`, `app.css:872-875`).

Recommendation: **one window**, retitled **Settings**, with sections **Navigation** (gamepad opt-in, invert look-Y; later default speed) · **File associations** (its **Apply** button moved *inside* the section) · **About** (version grid). The Navigation toggle applies instantly with a live status line; today's footer "Apply selected" would mislead for it. Gear opens at the top; Help → About opens the same modal scrolled to About. A second window adds chrome and a second focus/Escape path (`main.ts:684-691` closes overlays by id) for three settings.

### Q4 — Auto-Traverse for large assets: always start in Orbit

Reasons grounded in the tree:
- **D6:** splats have no bounds → no speed calibration, no Frame target. Entering a mode that can't be calibrated is the worst first impression.
- LMB changes meaning in Traverse (planar move + yaw vs rotate); an automatic switch reads as "my model won't rotate".
- The gamepad path already auto-switches, but only after an explicit opt-in. A manual toggle is one click.

Do instead: a non-modal hint when a splat/point cloud loads ("Large scene — Traverse (lower right) lets you fly through it"), and park "Open large scenes in Traverse" as an opt-in Settings checkbox for 0.4.x if users ask. Revisit auto only after D6 lands.

### Q5 — Extraction (post-0.4.0): standalone npm first for both; upstream only USDC, later

- three.js `CONTRIBUTING.md` has **no addon/exporter policy** (examples only). Maintainers have historically said there were no plans for an FBX exporter (glTF preferred), and in the addons/semver thread they prefer addon authors publish their own packages.
- USD *is* moving upstream now: the USDC loader (PR #32704, authored by the maintainer, merged 2026-01-13, r183) plus r185 `USDZExporter` animation/MIME work. A USDC writer (a binary mode for `USDZExporter`, or `USDCExporter`) has a plausible path; an FBX exporter does not.
- Packaging notes: `three` as a **peerDependency** (a bundled second copy breaks `instanceof`); use `isMesh`-style flags in the addons (L3); `fflate` as a dependency; ship JS + `.d.ts`. Open an upstream discussion before writing a PR. `three-stdlib` mirrors upstream — it is not an upstreaming route.

---

## 5. Defects and gaps in the plan

### Fix before implementing

**D1 · NAV-1 — `controls.enabled = false` does not release the camera.**
`OrbitControls.enabled` is checked only in event handlers (`OrbitControls.js:1118, 1151, 1329, 1343, 1489`). `update()` (`:292-407`) always rebuilds `position = target + spherical(radius clamped to [minDistance, maxDistance])` and calls `lookAt(target)` (`:375-392`); `ViewerApp.ts:849` calls it every frame. In Traverse the fly camera is overwritten each frame — pulled back toward the stale orbit target, clamped to `r/100 … 20r` from it (`fit.ts:72-80`), forced to look at it.
*Fix:* replace `:849` with `activeMode.update(dt)`, with Orbit the only caller of `controls.update()`. Before disabling, flush damping (`enableDamping=false; controls.update(); enableDamping=true`) so `_sphericalDelta/_panOffset` don't replay on return. Auto-Rotate (`ViewerApp.ts:681-684`) only acts inside `update()` → disable `#ctrl-rotate` in Traverse. Regression test: a Traverse frame with no input leaves `camera.position/quaternion` unchanged.

**D2 · NAV-2 — W/A collide with live global shortcuts.**
`main.ts:640-692` is an unconditional document-level handler: **`W` toggles wireframe** (`:671-675`), **`A` toggles axes** (`:677-681`), `G` grid, `R` reset (`:655-658`), `F` frame (`:660-663`) — no mouse-state or focus guard. `menu.ts:47` also binds bare `R` (View → Reset Camera) as an accelerator. RMB+W would flicker wireframe on every key repeat.
*Fix:* Traverse registers a **capture-phase** `window` key handler that consumes (`preventDefault` + `stopImmediatePropagation`) movement keys **while a mouse button is down** — which is UE's own rule (those keys are tool hotkeys without a button). Read `KeyboardEvent.code` (AZERTY/QWERTZ; Shift changes `e.key` case). Clear state on `blur`, `visibilitychange`, `pointercancel`. Add the Traverse bindings to the Help modal (`index.html:341-359`). Optional: the global handler lacks an `input`/`select` guard too (a focused `<select>` still fires `W`/`F`).

**D3 · FBX-1 — compressed arrays must be zlib-wrapped.**
`FBXLoader.js:3743` decodes with `fflate.unzlibSync`. The plan specifies `fflate.deflateSync` (FBX-1 notes, tech stack, landmarks), which emits **raw** RFC 1951; FBX needs the RFC 1950 stream from `zlibSync` (same module). The "raw first" staging is still valid (`Encoding 0`). *Fix:* use `zlibSync`; test by decompressing with `unzlibSync`.

**D4 · FBX-4 — the native menu has no texture-mode choice.**
`menu.ts:31-35` → `main:export 'fbx'` → `main.ts:708-710` → `handleExport('fbx')` with no options. "Explicit choice every time" exists only in the panel popover. *Fix:* two menu items ("FBX — embedded textures…" / "FBX — package folder…", payload `{format, options}`; touches `preload/index.ts:88-89`, `types.d.ts:35`) or make the menu item open the panel popover. Decide in the plan.

**D5 · `typecheck` cannot see the new code.**
`tsconfig.electron.json` includes only `src/main/**` and `src/preload/**` (excludes `src/renderer`). Under the root `tsconfig.json` the renderer has **15 pre-existing errors in 9 files** (`niche.ts` ×5, `gltf.ts` ×2, `ViewerApp.ts` ×2, one each in `usd.ts`, `rhino3dm.ts`, `pipeline.ts`, `las.ts`, `cad.ts`, `objWriter.ts`). So EXP-0's "typecheck passes with stubs" and REL-10's gate say nothing about `export/fbx`, `export/usdc`, `controls/` — the strict binary-layout code that benefits most. *Fix:* add `tsconfig.addons.json` (strict; the two addon dirs, `controls/`, their tests) + a `typecheck:addons` script wired into the gate. It can be clean from day one.

**D6 · Gaussian splats have no bounds (the motivating case).**
`loaders/splat.ts:70` returns an **empty `Group`**; `ViewerApp.ts:219` mounts the renderer un-awaited into `orientationPivot` (`:354`, not `this.model`); `:236` runs `fitCameraToModel()` on the empty placeholder → `box.isEmpty()` → returns at `:494`, **before** `computeCameraLimits` (`:499-506`). Nothing re-fits after mount.
Today: splats keep the startup limits (maxDistance 200, far 1000), and `F`/Frame does nothing for them. For NAV: no radius for speed scaling, no Frame target, no handoff fallback distance.
*Fix:* add a **NAV-0** task: a scene-bounds provider (scan `.splat` positions / PLY header layout at parse with percentile clipping, or the splat library's API) + a re-fit after mount. Fixes splat framing in Orbit as well. (Point clouds are fine: `Points` geometry bounds work.)

**D7 · Units — the passthrough declaration contradicts the sibling USD exporter and glTF. (Owner re-confirmation)**
`USDZExporter.js:205-212` (used by `usd`/`usdz`, which Decision 6 keeps for side-by-side evaluation) declares `metersPerUnit = 1`. USDC-2 step 1 declares `0.01`. FBX `UnitScaleFactor 1.0` means 1 unit = 1 cm. three/glTF scenes are meters.
Consequences: the same model exported as `.usda` vs `.usdc` differs **100×** in declared unit; glTF-sourced assets arrive ~100× small in Maya/Blender/USD tools; QAX-1's "scale sane under passthrough units" cannot pass for meter-authored assets.
Passthrough was deliberate; the *mismatch with the existing USD path* probably wasn't. Options: (a) declare **meters** in both (USD `metersPerUnit = 1`, FBX `UnitScaleFactor = 100`) — still passthrough, real-size-correct for glTF sources, consistent with `.usda`; (b) keep cm and change the ASCII path to match; (c) add a Units choice to the FBX/USD export UI. Whatever is chosen, assert the declared unit in tests and record each DCC's observed behaviour in QAX-1 (how Maya converts at import is the thing to observe — not verified here).

### Fix during the task

**D8 · Texture plumbing the plan assumes isn't there (FBX-3, USDC-2).**
- `collectTextureExports` (`exportUtils.ts:74-111`) extracts 6 slots (map, emissive, normal, ao, metalness, roughness). **Bump and alpha are read by `objWriter.ts:207,218` but never collected**, so they are silently absent (the 0.3.3 changelog says they are exported). No light map. Names are `texture_N.png`, not `<material>_<slot>`.
- **No compressed-texture handling exists** (`isCompressedTexture` appears nowhere). `textureToPngBytes` (`:113-135`) would `drawImage` a KTX2 `CompressedTexture.image` (a plain object) → a TypeError that aborts the export today (reasoned from the code; not run — needs canvas).
- FBX-3's file list omits `exportUtils.ts`; "skip + `onWarning`" has no existing pattern to follow.
*Fix:* a "texture collection v2" step ahead of FBX-3 shared by FBX/USDC/OBJ (slots, naming, compressed-skip returning a warning list); add a KTX2 fixture (none in `test-assets/fixtures`).

**D9 · USDC-1 staging and "oracle" claims.**
1. *Don't stage via a 0.3.0 layout.* The reader switches layout at `minor < 4` (`USDCParser.js:607, 685, 751, 798`); the 0.3 paths layout is a different (recursive) encoder you'd write only to discard — and paths is the fiddly part. Write the ≥0.4 layout from the start with trivially-correct encoders: LZ4 as a single **literal-only block** (valid LZ4; the vendored decoder handles it: wrapper byte `0`, then the block) and integer coding with `commonValue = 0` and every 2-bit code = 3 (32-bit deltas), whose size equals the decoder's `numInts*4 + ((numInts*2+7)>>3) + 4` (`:254`). Tens of lines instead of a ~150-line compressor + vectors; real compression becomes an optional later optimisation (size tuning is already a non-goal).
2. *"A wrong block compressor fails loudly at parse time" is false for the in-repo reader.* `lz4DecompressBlock` `break`s silently on a bad offset and returns a zero-filled buffer (`USDCParser.js:142-146, 166-169`). The vendored parser can accept output OpenUSD rejects.
3. `tests/usdCrate.test.ts` covers only a synthetic 0.3.0 empty-root crate — compressed sections and real prims are trusted from upstream, not tested here.
4. Make the external verdict automatic, not "if installed": `pip install usd-core` (26.8, Python 3.9–3.14, Windows wheels) and check with `pxr.Usd.Stage.Open` + `UsdUtils.ComplianceChecker`; flatten to `.usda` for diffs. (The PyPI page doesn't say whether `usdcat` is shipped — use the module.)
5. Before USDC-2, inventory the ValueRep types required (likely: token, token[] for `xformOpOrder`, matrix4d, Vec2f/Vec3f/Int arrays, specifier/variability, asset paths, SdfPath list-ops for `material:binding`, connection paths for shader inputs, dictionaries for layer data) and confirm the composer reads each. This is where the schedule risk really sits.

**D10 · FBX-3's dogfood can't run under plain `tsx --test`.**
`FBXLoader.js:336` uses `window.URL.createObjectURL(new Blob(...))` for embedded images and `:144` a DOM `TextureLoader` for references; Node has neither, and no test shims a DOM (`objWriter.test.ts:101` avoids canvas by design). *Fix:* test textures at the node-graph level with a ~60-line test-only binary reader (the same reader doubles as a structural diff vs `RotationTest.fbx`, L4); use `FBXLoader` for geometry/hierarchy (works in Node); for texture bindings stub `window.URL.createObjectURL` and `TextureLoader.prototype.load`.

**D11 · "Silent drops are forbidden" isn't met.**
Warnings cover animation/cameras/lights only. Not handled and not warned: **vertex colors** (`caps.hasVertexColors` exists, STL warns on it; fixtures `vertexcolors.3mf`, PLY), `Line`/`Points` in mixed scenes (DXF/3DM/IFC), `InstancedMesh`, `SkinnedMesh` without clips, morph targets, a second UV set. *Fix:* write colors (`LayerElementColor` / `primvars:displayColor` — both oracles read them, `FBXLoader.js:2322`) and extend `warning()` to list what is dropped.

**D12 · FBX-2 geometry expansion costs memory.**
The plan expands indexed geometry to `ByPolygonVertex` streams. At the 12 M-triangle budget (`budgets.ts:35`) that is ≈36 M corners × (normal 3 + uv 2) × 8 B ≈ **1.4 GB** of Float64 before compression. three's indexed attributes are already one-per-vertex, which maps to FBX `ByVertice` + `Direct` (supported: `FBXLoader.js:4107`) with no expansion. Use `ByVertice` for indexed geometry; keep `ByPolygonVertex` for non-indexed.

**D13 · Texture orientation (V-flip) is unspecified.**
`collectTextureExports` flips the PNG iff `texture.flipY` (`exportUtils.ts:125-128`), the rule that pairs with writing `uv = (u, 1 − v)` as `USDZExporter` does (`USDZExporter.js:411`). `objWriter.ts:94` writes `vt` as stored. FBX and USD `st` are bottom-origin. The plan never says which convention FBX/USDC use. This may already be an issue in the OBJ path — *flagged to test, not asserted* (needs canvas). The only textured fixture is an 8×8 checkerboard (`gen_textured_glb.mjs`) that cannot reveal a flip. Add an asymmetric fixture (one marked corner) and a pixel-sample check in the Blender headless scripts.

**D14 · NAV-2 feel and math.**
- Speed clamp `[0.01, 1000]` scene-units/s is absolute; scenes have no unit (splat/COLMAP scale is arbitrary). Derive base speed and clamps from the scene radius (D6).
- UE does **not** smooth mouse-look; its translation uses the damped-velocity model (Q1). The plan inverts this ("exponential smoothing on look deltas").
- RMB-look without pointer lock stalls at the screen edge (`movementX/Y` stop); UE uses an unbounded cursor. Use a *transient* `requestPointerLock()` while a look/drag button is held (not the persistent "play mode" the non-goals exclude); at minimum `setPointerCapture`.
- `traverseToOrbit` pivot: "last orbit distance" can leave the pivot in empty space after flying away. Prefer the closest approach of the view ray to the model centre (clamped to the control limits), falling back to the last distance.
- `preventDefault` wheel (non-passive) and `contextmenu` while in Traverse (the latter is cosmetic in Electron — no native menu).
- Pitch clamp ±89.9° is fine (UE ±90°).

**D15 · NAV-3 persistence.**
There is no existing persistence pattern (`viewerState.ts` is in-memory; no `localStorage` in `src/`). `localStorage` will work — `assetviewer://` is registered `standard` + `secure` (`protocol.ts:22-29`) and portable mode redirects `sessionData` (`index.ts:25-28`) — but write it as a tiny versioned `settingsStore` with try/catch rather than ad hoc, and fix the path (`src/renderer/app/state/…`).

**D16 · FBX popover clipping.**
`.sidebar{overflow-y:auto}` (`app.css:254-262`) and `.panel-body{overflow:hidden}` (`:302-312`) clip an absolutely-positioned child. Render the popover on `document.body`, `position: fixed`, with the modal z-index.

**D17 · Gate ordering.**
The first real-reader check is QAX-1, after FBX-4 and USDC-3 are built, yet the risk section itself says footer/`Definitions` quirks only show against real readers. Move a headless Blender import smoke into the FBX-1/FBX-2 gate, Maya at FBX-2, and `usd-core` into the USDC-1 gate.

### Hygiene

- **L1 · EXP-0:** `ExportFormat` is also inlined in `preload/index.ts` (×3). `main` importing from `renderer` works with `import type`, but a neutral `src/shared/exportFormat.ts` (plus the pure `EXPORT_FILTERS` table, so it's testable) is cleaner.
- **L2 · USDC-3 filter fix is dead code** unless single-file `.usdc` is emitted (see §3). Emit single-file `.usdc` when there are no external textures (untextured / vertex-colored — the common case), a package only when textures exist. Add a pure test for `EXPORT_FILTERS` (`registrationMatrix` doesn't cover it).
- **L3 · EXP-0 boundary test:** resolve relative imports and assert they stay inside the addon root (a `../../exportUtils` is the likeliest leak); use `isMesh`/`isMaterial` flags, not `instanceof THREE.*` (a second bundled `three` breaks `instanceof` once lifted into a package).
- **L4 · FBX container fidelity.** `test-assets/fixtures/RotationTest.fbx` is a real DCC-written 7400 file already in the repo — use it as the structural golden. Top-level order there: FBXHeaderExtension, FileId, CreationTime, Creator, GlobalSettings, Documents, References, Definitions, Objects, Connections, Takes (the plan's assembly list omits FileId, CreationTime, Creator, Documents, References, Takes). Footer (verified byte-for-byte): 163 bytes = 16-byte ID `fabcab09d0c8d466b176fb831cf7267e`, 7 zero bytes (4 zero + 3 pad, so the version lands on a 16-byte-aligned file offset), `u32 7400`, 120 zero bytes, 16-byte magic `f85a8c6adef5d97eece90ce3758f290b`. `FBXLoader` only checks footer *length* (`endOfContent`, `FBXLoader.js:3482-3500`, assumes 160 B + alignment) and never reads the ID/magic, so the FBX-1 gate passes with a wrong footer — add a byte-compare against this fixture. (Whether Autodesk readers validate the footer: not verified.)
- **L5 · Docs:** Decision 1 ("0.3.3 stays in flight") and the roadmap Phase 2.8 "hard dependency" are stale; roadmap line 126 "validated against UE 5.8" should wait for the corrected table; the 0.3.3 plan's `cameraLimits` formulas differ from the shipped `computeCameraLimits`; the 0.3.3 plan reserves streaming for 0.4.0 while this plan/roadmap say "0.4.x candidates"; PR #32704 is r183 (snapshot r185); QAX-1 "Modify" → Create; `index.html:86-105` → 86-110.
- **L6 ·** The project directory is not a git checkout; USDC-1's "separate commit" staging and NAV-1's regression pins assume version control or snapshots.

---

## 6. Environment facts for QAX-1 (this machine)

| Tool | Present? | Note |
|---|---|---|
| Maya 2023 `mayapy` | ✅ `<Maya 2023 install>\bin\mayapy.exe` | MayaUSD plugin dir also present |
| Blender 4.x | ✅ 4.4 and 4.5 (`<Blender install>\…\blender.exe`) | |
| **Blender 5.x** | ❌ **not installed** | Decision 5's 5.x leg needs an install first |
| `usdcat` / `pxr` | ❌ | Python 3.11 / 3.12 / 3.13 are installed → `py -3.12 -m venv .venv-usd` then `pip install usd-core` |
| UE 5.5–5.8 | ✅ (5.8.2) | Could serve as an extra FBX/USD import check (headless Python) — optional |

---

## Sources

- UE viewport controls (official, pointer to defaults): https://dev.epicgames.com/documentation/en-us/unreal-engine/viewport-controls-in-unreal-engine
- UE 5.8 forum report (user-reported): https://forums.unrealengine.com/t/editor-viewport-navigation-issues-in-ue5-8/2753981
- MDN, Using the Gamepad API: https://developer.mozilla.org/en-US/docs/Web/API/Gamepad_API/Using_the_Gamepad_API
- W3C Gamepad (mapping `"standard"` / `""`): https://www.w3.org/TR/2019/WD-gamepad-20191010/
- three.js PR #32704, USDLoader USDC support: https://github.com/mrdoob/three.js/pull/32704
- three.js r185 release: https://github.com/mrdoob/three.js/releases/tag/r185
- three.js CONTRIBUTING: https://github.com/mrdoob/three.js/blob/dev/.github/CONTRIBUTING.md
- Discourse, "FBX exporter in threejs": https://discourse.threejs.org/t/fbx-exporter-in-threejs/9727
- Discourse, "Three.js, semver, and addons": https://discourse.threejs.org/t/three-js-semver-and-addons/45539
- three-stdlib: https://github.com/pmndrs/three-stdlib
- PyPI usd-core: https://pypi.org/project/usd-core/
