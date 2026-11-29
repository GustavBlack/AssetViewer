# AssetViewer 0.5.1 — Rendering quality phase 1: PBR Neutral tone mapping + postprocessing (AO, bloom)

Status: reviewed against the code, all decisions closed 2026-11-20. No code changed yet.
Target release: **0.5.1**, alongside `plan.md` (Tech Moca UI refresh) in this folder.
Stack: three 0.170.0 (installed), `@types/three` 0.170, Electron 33 (WebGL2).

Section 2 says which of the request's claims held up. Section 3 lists what the
request did not cover. Section 4 records the owner's three decisions. None are open.

## 1. Goal

Two rendering-quality upgrades for the viewport:

1. **Tone mapping:** add Khronos PBR Neutral (`THREE.NeutralToneMapping`) as a
   selectable option, for true-to-life color on PBR and product assets where ACES
   desaturates and dims matte base colors.
2. **Postprocessing:** render through an `EffectComposer` chain that adds
   **ambient occlusion** (contact depth in creases and where parts meet) and
   **subtle bloom** (smooth highlight rolloff).

One expectation to adjust: AO will not ground an object on the floor. The grid is
lines and there is no ground mesh, so there is nothing under the model for AO to
darken. AO shows in crevices, corners, and part-to-part contact only. A ground
plane or shadow catcher is a separate feature.

## 2. Review of the request's claims

Every `[confirmed]` claim in the request is correct against 0.5.0, with one small
correction:

| Claim | Result |
|---|---|
| Tone options hardcoded in `index.html` (`aces` / `neutral` / `linear` / `sgi`) and `ViewerApp.setToneMapping()` (`ViewerApp.ts:1438`) | Correct. `'sgi'` is set as the literal `3`. |
| `'neutral'` today means no tone mapping | Correct (`THREE.NoToneMapping`). |
| State default `'aces'` (`viewerState.ts:56`) | Correct. |
| Scene renders directly in `startRenderLoop()` (`:1494`) and `takeScreenshot()` (`:1508`); no postprocessing in `src/` | Correct. |
| Renderer uses `antialias: true`, `pixelRatio = min(devicePixelRatio, 2)` | Correct. It is also created with `alpha: true`. |
| three 0.170 ships `EffectComposer`, `RenderPass`, `GTAOPass`, `UnrealBloomPass`, `OutputPass`, `SMAAPass`; `NeutralToneMapping` and `AgXToneMapping` exist | Correct. Type definitions for all of them are in `@types/three`. No dependency change. |
| `EffectComposer` buffers are HalfFloat with no MSAA samples (`EffectComposer.js:27`) | Correct. A render target passed to the constructor is cloned, `samples` included. |
| `OutputPass` re-reads `toneMapping`, `toneMappingExposure`, `outputColorSpace` each frame (`OutputPass.js:51`) | Correct. |
| `toneMapping` is not persisted | Correct. `settingsStore.ts` holds only the two gamepad flags. |
| `GTAOPass(scene, camera, width, height, parameters, aoParameters, pdParameters)` | Correct. |
| "existing `resize()` path (`setSize` + `setPixelRatio`)" | **Half right.** `resize()` (`ViewerApp.ts:331`) calls only `renderer.setSize`. The pixel ratio is set once in the constructor (`:206`). |
| `[inferred]` splats may not tolerate a depth-based AO pass | Confirmed as a real problem, for a different reason. See 3.3. |

## 3. What the request did not cover

### 3.1 Solid backgrounds will go through tone mapping and exposure

Today a solid `scene.background` color is written as the clear color. Tone mapping
never touches it (`WebGLBackground.js`: `setClear`), so the background shows the
exact color chosen and the exposure slider does not affect it.

Once `OutputPass` is the last pass, the whole frame is tone-mapped, clear color
included. The three presets from `plan.md` (Dark `#101010`, Stone `#5F5C57`,
Greige `#ECE9E2`) will no longer display as those colors, the result will differ
per tone-mapping option, and the exposure slider (0 to 3) will brighten and darken
the background. Dark barely moves; Stone and Greige move visibly.

This contradicts the request's own "must not change" list (background behavior,
exposure slider). An HDR environment shown as background is already tone-mapped
today, so that case is unchanged. See R1.

### 3.2 The tone select shows its first option, not the state

`main.ts` never writes `state.toneMapping` into `#render-tone`. The select shows
ACES at startup only because ACES is its first `<option>`. If the options are
reordered to None / Linear / Cineon / ACES / PBR Neutral, the select will show None
while the renderer uses ACES. Fix: set the select's value from state at startup
(the same applies to `#render-shadows`), or mark ACES `selected`.

### 3.3 What ends up in the AO pass

`GTAOPass` renders the scene a second time with `scene.overrideMaterial` set to a
normal material, into its own depth and normal buffer.

- **Lines and points are skipped by three itself** (`GTAOPass.js:507-520`). The
  grid, axes, selection box, and point clouds do not produce AO. The AO from the
  model is still multiplied over whatever is drawn on top of it, so a line crossing
  a crease darkens slightly at that pixel.
- **The transform gizmo is not skipped.** Its arrows and handles are meshes. Under
  the override material they lose `depthTest: false` and are written into the AO
  buffer, so the gizmo leaves AO footprints on the model while a Move / Rotate /
  Scale tool is active. (The gizmo's invisible picking plane is fine: the renderer
  drops objects whose own material has `visible: false`.)
- **A Gaussian splat is not skipped either.** The splat mesh positions its splats
  in a custom vertex shader. The override material replaces that shader, so the AO
  pass draws the raw instanced geometry instead, and the splat's `onBeforeRender`
  sort hook fires a second time per frame.
- **Wireframe mode.** The AO pass draws solid surfaces regardless, so AO would
  smudge the empty space between wires.
- **Cutout and transparent materials** (alpha-tested foliage, glass) are drawn
  opaque in the AO pass. Known GTAO limitation; accepted, noted in the changelog.

Rule for this release: **hide the gizmo helper and the splat viewer from the AO
pass, and skip the AO pass while wireframe is on.** `GTAOPass` already has the
hook for this (`overrideVisibility` / `restoreVisibility`); extend it in a small
subclass rather than toggling visibility from the render loop.

### 3.4 AO radius is in world units and models are not rescaled

`GTAOPass` defaults to a radius of 0.25 world units. AssetViewer fits the camera to
the model and never rescales the model, so a millimetre-scale CAD part and a
100-unit scene need very different radii. A fixed radius cannot meet "subtle".
Set the radius from the scene bounds whenever the scene changes (a fraction of the
bounding-sphere radius; tune the fraction), or use the pass's `screenSpaceRadius`
option. State which in the changelog.

### 3.5 Cost

The render loop draws every frame, including while idle. With the composer on:

- the scene is drawn into a 4x MSAA HalfFloat target instead of the default
  framebuffer;
- AO draws all geometry a second time, and three re-renders the shadow map for
  that second draw unless it is told not to;
- AO, its denoise, five bloom mip blurs, and the output pass each add a
  full-screen draw.

For vertex-heavy CAD scenes the second geometry draw is the dominant cost, and
lowering AO resolution does not reduce it. R8's "smooth on integrated GPUs" needs
a measurement, not an assumption (section 8).

### 3.6 Conflicts with `plan.md` in the same release

| Request says | `plan.md` says | Resolution |
|---|---|---|
| Do not touch `.screenshot-btn` CSS | Renames it to `.primary-btn` and restyles it (Phase 2) | The rendering work touches neither. The UI plan owns that class. |
| Screenshot PNG must show AO + bloom + tone mapping | The screenshot button and its IPC are removed (O3); `takeScreenshot()` stays with no caller | Route `takeScreenshot()` through the composer anyway. Verify by calling it from DevTools, not through the UI. |
| "Settings toggle" for AO and bloom | No new persisted settings in 0.5.1 | The toggles live in the sidebar's Rendering panel and in `viewerState` only. Not in the Settings window, not persisted. |
| New toggles in the Rendering panel | Tech Moca toggles, focusable, 12 px labels (6.5, 6.7) | Build the new toggles on the restyled toggle pattern. |
| Background behavior unchanged | Three exact presets (O2); Transparent removed | See 3.1 and R1. |
| Line numbers | Phases 1-2 edit the same regions of `ViewerApp.ts`, `index.html`, `main.ts` | Line numbers here are 0.5.0. Do this work after `plan.md` Phase 2. |

### 3.7 Tone mapping moves from before the MSAA resolve to after it

In 0.5.0 each MSAA sample is tone-mapped inside the material shader, and the
resolve averages display values into an 8-bit buffer. Through the composer, the
resolve averages scene-linear HDR values in a half-float buffer and tone mapping
runs afterwards. Three consequences:

- The image cannot match 0.5.0 bit for bit, even with AO and bloom off and even
  where the stock output shader is used unchanged.
- The edge of a very bright highlight against a dark background can look more
  stepped than in 0.5.0, because one sample far above 1.0 dominates the average.
  Check it in the antialiasing comparison (section 8) and record what is seen.
- Materials flagged `toneMapped: false` are tone-mapped with everything else. In
  this app that is the transform gizmo, whose colors shift slightly under ACES.

## 4. Decisions

All three were answered by the owner on 2026-11-20. None are open.

**R1. Solid backgrounds: composite after tone mapping.**
The three presets display as their exact colors and ignore exposure and the tone
option, as in 0.5.0. Approach: the render pass clears to the preset color with
alpha 0; a final output step derived from three's `OutputShader` tone-maps the
scene and blends it over the exact preset color using that alpha; the bloom pass's
blend is set to leave alpha alone (its stock additive blend writes alpha across
the whole frame). It is built on a time-boxed spike (section 6, step 1).

The output step branches on what `scene.background` is:

- a solid `Color`: the composite path above;
- an HDR texture, or the environment shown as background: the stock
  `OutputShader` path, with its code unchanged.

A regression in the environment-as-background case counts as spike failure.

The owner asked for that case to be "byte-identical to 0.5.0". The shader path can
be identical, but the pixels cannot (3.7). The pass criterion, accepted by the owner
on 2026-11-20 in its place:
at the same camera, against the Phase 0 baseline, every non-edge pixel is within
2/255 per channel, and nothing but silhouette and highlight edges differs more.

Fallback if the spike fails: use the stock `OutputPass` and accept the shift, but
replace the three preset values with compensated ones so that Dark, Stone, and
Greige display as intended at the default (ACES, exposure 1). Document in the
changelog and the README that exposure and the tone option then move the
background.

**R2. AO on by default, subject to the measurement.**
The budget in section 8 stands as proposed. If the full chain fails it, AO ships
off by default and the changelog says so. The fallback applies to AO only: bloom
stays on unless the composer + bloom figure, measured separately, also fails.
Bloom defaults on. The changelog records the measured figures and what shipped.

**R3. The `sgi` option becomes Cineon.**
Label "Cineon", key `sgi` renamed to `cineon`, and the literal `3` replaced with
the named `CineonToneMapping` constant. The select reads
None / Linear / Cineon / ACES / PBR Neutral.

## 5. Requirements

- **R-1 Tone mapping options.** One mapping, used by the select and by
  `setToneMapping`:

  | Key | Label | Constant |
  |---|---|---|
  | `none` (was `neutral`) | None | `NoToneMapping` |
  | `linear` | Linear | `LinearToneMapping` |
  | `cineon` (was `sgi`) | Cineon | `CineonToneMapping` (named, not the literal `3`) |
  | `aces` (default) | ACES | `ACESFilmicToneMapping` |
  | `pbr-neutral` | PBR Neutral | `NeutralToneMapping` |

  An unknown key falls back to ACES, as today. The select's value is set from
  state at startup (3.2). AgX is deliberately not added.
- **R-2 Composer chain.** The render loop and `takeScreenshot()` both call one
  composer. Chain: scene render, AO, bloom, output; the output step is last.
  The composer is always in the path. The AO and bloom toggles set `pass.enabled`,
  so antialiasing and tone mapping take the same route whether the effects are on
  or off.
- **R-3 Antialiasing.** Preserve MSAA: construct the composer with a HalfFloat
  render target with `samples: 4`. No SMAA pass.
- **R-4 AO.** GTAO with a toggle in the Rendering panel, default on (R2). Radius
  follows scene size (3.4). The gizmo and splats are excluded and wireframe skips
  the pass (3.3). Grid, axes, selection box, and point clouds produce no AO.
- **R-5 Bloom.** `UnrealBloomPass`, threshold 1.0, low strength, toggle in the
  Rendering panel, default on (confirmed by the owner). The threshold is applied before exposure and tone
  mapping, in scene-linear values. A white matte surface under the default
  lighting may exceed 1.0; if it glows, raise the threshold rather than lowering
  strength further.
- **R-6 Screenshot.** `takeScreenshot()` renders through the composer.
- **R-7 Resize and pixel ratio.** `resize()` calls `composer.setSize(w, h)` after
  `renderer.setSize`. Call `composer.setPixelRatio` with the renderer's ratio once
  at construction, and call `composer.setSize` immediately after constructing it:
  a composer built from a caller-supplied render target otherwise sizes its passes
  with the pixel ratio applied twice until the first resize.
- **R-8 Performance.** No change to the format gate or load paths. AO runs at half
  resolution (a `setSize` override in the AO subclass) with the default 16 samples.
  The shadow map is not re-rendered for the AO draw. Budget and measurement in
  section 8.
- **R-9 State.** `viewerState` gains `aoEnabled` and `bloomEnabled` with update
  methods in the existing setter pattern. Not persisted.

## 6. Implementation steps

Suggestions, not prescriptions. Do them after `plan.md` Phase 2.

1. **Spike R1 first** (time-boxed). On a branch: composer with the MSAA target,
   render pass, bloom, and the custom output step. Checklist:
   - Dark, Stone, and Greige each display as their exact color (color picker).
   - The background is unchanged by exposure and by the tone option.
   - No light or dark fringe on model silhouettes, on any of the three.
   - Bloom halos look right over the background.
   - The output step branches on `scene.background`: a solid `Color` takes the
     composite path; an HDR texture or environment-as-background takes the stock
     `OutputShader` path with its code unchanged.
   - Environment as background meets the R1 criterion against the Phase 0
     baseline. A regression here is spike failure.
   If the spike fails, apply R1's fallback: stock `OutputPass`, compensated preset
   values, documented.
2. Tone mapping (R-1): the key-to-constant map as a small pure function with a
   unit test; update the select and `setToneMapping`; sync both Rendering selects
   from state at startup.
3. New module `src/renderer/viewer/postprocessing.ts`: builds the composer and the
   passes, exposes `render()`, `setSize()`, `setAoEnabled()`, `setBloomEnabled()`,
   `setAoRadius()`, `dispose()`. Imports from `three/addons/postprocessing/...`,
   the style `ViewerApp.ts` already uses for `TransformControls`.
4. AO subclass: extend `GTAOPass` to also hide flagged objects during its override
   draw (the transform helper, the splat viewer), to size itself at half
   resolution, and to suspend shadow-map updates for that draw.
5. `ViewerApp.ts`: construct after the renderer; replace both `renderer.render`
   calls; hook `resize()`; update the AO radius where the scene bounds are already
   refreshed; skip AO while wireframe is on; dispose in `dispose()`.
6. `index.html`, `main.ts`, `viewerState.ts`: two toggles in the Rendering panel
   ("Ambient occlusion", "Bloom"), wired like the Visualization toggles and applied
   in `applyVisualizationSettings()`.
7. Tune AO radius fraction, AO intensity, bloom strength and radius against the
   test assets in section 8. Record the final values, the measured
   frame rates, and whether AO shipped on or off in the changelog.

## 7. Likely touch points

- `src/renderer/viewer/postprocessing.ts` (new), `src/renderer/viewer/ViewerApp.ts`
- `src/renderer/index.html` (`#render-tone` options, two toggles)
- `src/renderer/main.ts` (toggle wiring, select sync, `applyVisualizationSettings`)
- `src/renderer/app/state/viewerState.ts` (`aoEnabled`, `bloomEnabled`)
- `tests/toneMapping.test.ts` (new)
- `README.md`, `docs/Website-manifest.md`, `plannedUpdates/0.5.1/changelog.md`

## 8. Verification

### Automated

- `npm run typecheck`, `npm run typecheck:addons`, `npm test`, `npm run build`.
  Existing contracts, including `tests/registrationMatrix.test.ts`, are untouched.
- New unit test for the tone-mapping map: every key, the unknown-key fallback, and
  that `none` is the only key mapped to `NoToneMapping`.
- `scripts/qa/checkAnimationUi.mjs` and `checkTransformGizmo.mjs` compare canvas
  pixel hashes. They will change. Re-run both and confirm the gizmo script still
  proves the object moves and the camera does not.

### Performance

Budget, confirmed by the owner (R2): on the
integrated-GPU test machine, at 1400 x 939, orbiting the heaviest mesh asset in
`test-assets/` and one CAD file, the frame rate with AO and bloom on stays at or
above 30 fps and no lower than 60% of the 0.5.0 figure for the same asset. Record
four figures per asset: 0.5.0, composer only, composer + bloom, and composer + AO
+ bloom. If the full chain fails the budget, AO ships off by default (R2). Bloom
stays on unless the composer + bloom figure alone fails it.

### Manual

- Tone select shows None / Linear / Cineon / ACES / PBR Neutral, shows ACES at
  startup, and each option applies immediately.
- Under PBR Neutral a matte, saturated yellow or green material keeps visibly more
  saturation than under ACES.
- Creases and part contacts show AO. Flat faces are not darkened. Bloom appears on
  bright highlights only. Both toggles work, and with both off the image matches
  0.5.0 apart from the background rule chosen in R1.
- Model edges are antialiased as in 0.5.0. Compare zoomed crops, including a
  bright specular highlight against the Dark background (3.7).
- Backgrounds, per R1: Dark, Stone, Greige each measured with a color picker, at
  exposure 0.5, 1, and 2, under ACES and PBR Neutral. No fringe on silhouettes
  over Greige.
- HDR environment as background: against the Phase 0 baseline at the same camera,
  non-edge pixels are within 2/255 per channel (R1).
- Gizmo: with Move, Rotate, and Scale active, no AO footprint from the gizmo on the
  model, and the gizmo still picks and drags (real mouse).
- Wireframe on: no AO smudges. Normals and unshaded modes look sane with AO.
- A Gaussian splat (`.splat` and a splat PLY), a point cloud, and a CAD file load
  and display with no new artifacts, and the splat still sorts correctly while
  orbiting.
- Small and large assets both get plausible AO (3.4): one millimetre-scale part,
  one scene tens of units across.
- An animated FBX/GLB plays with AO following the deformation.
- Resize the window and toggle fullscreen: no blur, no stretched frame. On a
  HiDPI display the image is as sharp as 0.5.0.
- From DevTools, `takeScreenshot()` returns a PNG that shows AO, bloom, and the
  selected tone mapping.
- Must not change: environment intensity and rotation, the exposure slider's
  effect on the model, shadow options, the format gate.

## 9. Acceptance criteria

- The tone select offers None / Linear / Cineon / ACES / PBR Neutral, the default
  is ACES, and the select always shows the active option.
- All rendering goes through one composer; AO and bloom toggle without changing
  antialiasing or tone mapping.
- MSAA is preserved.
- AO excludes the gizmo and splats, skips wireframe, and scales with the scene.
- Backgrounds behave as decided in R1.
- The performance budget in section 8 is met, or R2's fallback is applied and
  recorded.
- The automated and manual checks in section 8 pass.

## 10. Notes

- AgX is not added in this phase.
- The shadow setup (single directional light, 1024 map, fixed frustum, no ground
  receiver) is out of scope.
- Follow-ups worth recording: a ground plane or shadow catcher so AO and shadows
  can ground the model; pausing the render loop when nothing changes, which
  matters more now that each frame costs more.
