# 0.3.3 — Windows Integration & Export Fidelity (Plan)

> **For Hermes:** Use subagent-driven-development to implement task-by-task, or execute directly. TDD throughout.
> **Status:** SHIPPED — see `changelog.md` for the verification record. (Status corrected 2026-10-09; the line was left stale after REL.)

**Goal:** Make the release build behave like a real Windows app (app icon, reliable double-click open, file-association manager, About modal) and fix two pipeline complaints (glTF text import, OBJ/FBX export losing materials + textures), plus unbounded camera zoom and true bounding-box framing.

**Non-goals (reserved for 0.4.0):** real FBX writing, point-cloud streaming, per-axis box-fitting, free camera reset poses. Explicitly out of scope: persisting sidebar collapse state (YAGNI until asked).

**Architecture summary:**
- **Icon:** master `build/icon.svg` → generated `build/icon.ico` (multi-size) + `build/icon.png`. Done FIRST because the file-association ProgIDs embed the icon — writing them before the icon is final leads to stale icon caches on user machines.
- **Double-click open:** first-launch `process.argv` scanning (only missing path today) + extension set derived from `formatRegistry` (replaces the hardcoded 8-extension list in `singleInstance.ts`).
- **Associations:** About modal wired to the existing dead `#status-settings` gear button; main-process `fileAssociations.ts` writes per-extension ProgIDs under `HKCU\Software\Classes` via reg.exe (no elevation, no other apps' keys touched).
- **glTF fixes:** BOM-tolerant sniff + parse; structured `sidecar-missing`/`decode-failed` errors instead of silent generic failures.
- **OBJ/FBX export:** replace three.js `OBJExporter` (never emits `usemtl` — the exact root cause of "Maya gets no material info") with a first-party writer; extend MTL to wire every exported map; extend `collectTextureExports` map coverage. FBX stays an OBJ-package fallback this release.
- **Camera:** per-load `maxDistance`/`far` derived from bounding radius (kill the fixed 200-unit cap); fit math uses bounding-sphere radius + horizontal-FOV clamp and preserves viewing direction.

**Tech stack:** Electron 33 main APIs + `child_process.execFile` (reg.exe), three r170 (unchanged), no new runtime npm dependencies (one possible devDependency for SVG rasterization — flagged in LAT-0), existing `tsx --test` runner.

---

## Landmark context (verified against the tree)

- `electron-builder.yml` → `win.icon: build/icon.png`; `build/icon.svg` + `scripts/generate-icon.js` exist today.
- `src/main/singleInstance.ts:22-34` — hardcoded 8-extension list, only handles `second-instance`. `src/main/index.ts` never scans `process.argv` for a first-launch file.
- `#status-settings` gear exists in `index.html:324-329`, **no click handler** in `main.ts`. Existing Help modal (`#help-modal`) is a wiring/ Aside pattern to reuse.
- `src/renderer/app/formats/sniff.ts:98` — `gltf` case: `head.trimStart().startsWith('{')`. `TextDecoder('utf-8')` keeps a U+FEFF char in the decoded string, so a BOM'd file fails the sniff even though it's a valid glTF; UTF-16-BOM files decode to garbage.
- `src/renderer/viewer/loaders/gltf.ts:57-58` — text `.gltf` loads via `loader.loadAsync(model://...)`; no JSON validity pre-check, no structured sidecar errors.
- `src/renderer/viewer/exportUtils.ts:141` — `new OBJExporter().parse(root)` produces the body; `buildObjPackage` prepends `mtllib` and writes a populated MTL, but the OBJ body contains **no `usemtl`** lines → every OBJ re-import (Maya, anything) binds no shader. MTL writer only emits `map_Kd` (color); normal/AO/emissive textures are written to `textures/` but never referenced.
- `src/renderer/viewer/export/registry.ts` — all exporters run on `bakeOrientation(...)` clones (0.3.2); keep that.
- `src/renderer/viewer/ViewerApp.ts:126-128` — `controls.maxDistance = 200` hard cap; `:114-119` camera far = 1000; `:487-508` `fitCameraToModel()` uses vertical FOV only, then places the camera at a fixed-direction offset from center, distance `maxDim / (2·tan(fov/2)) × 1.8`.
- `src/renderer/app/formats/formatRegistry.ts` — single source of truth, `supportedExtensions()` = 28; `tests/registrationMatrix.test.ts` asserts YAML + loader registry + dialog filters stay in sync with it.
- Test conventions: pure functions under test, no Electron in unit tests, fixtures under `test-assets/fixtures/` (`Box.gltf`, `Box0.bin`, `Flamingo.glb`, `textured-cube.glb`, `cube.obj`, `tree.obj`…).

---

## Execution order

LAT-0 (icon) → LAT-1 (double-click open) → LAT-2 (About + associations) → GLTF-2 (import fixes) → OBJ-3 (OBJ/FBX export) → CAM-1 (camera distance + framing) → REL-9 (release)

Icon first (ProgIDs embed it); LAT-1 before LAT-2 because the association manager's "open with" command depends on argv-first-launch working; the rest are independent.

---

### LAT-0 — App icon pipeline

**Objective:** every shipped artifact — portable EXE, NSIS installer, association ProgIDs' DefaultIcon, dev window taskbar, title bar — shows the same designed icon.

**Files:**
- Modify: `build/icon.svg` (design master — keeps being the visual source of truth)
- Create: `scripts/render-icons.ts` — SVG → `build/icon.ico` (16/24/32/48/64/96/128/256) + `build/icon.png` (256×256)
- Modify: `electron-builder.yml` → `win.icon: build/icon.ico`
- Modify: `package.json` → `"icons": "tsx scripts/render-icons.ts"` script; run it before builds
- Create: `tests/iconAssets.test.ts`

**Steps:**
1. Design pass on `build/icon.svg` (owner direction pending — see Open Questions; proceed with current mark until answered).
2. Rasterize the SVG. Dependency reality check first: this repo has no SVG rasterizer (no sharp, no canvas). Options in order:
   a. `sharp` (`npm i -D sharp`) — proven SVG→PNG at all sizes; ICO assembly is ~30 lines (ICONDIR header + PNG-encoded icoentry), no extra dependency needed for the container.
   b. Electron `nativeImage` in a headless electron script — zero new deps but flaky CI story.
   Decision: sharp as devDependency (flag in changelog; it's dev-only, not shipped).
3. Multi-image ICO structure: 6-byte ICONDIR + N × 16-byte ICONDIRENTRY + per-size PNG blobs. Validate with a parser test.
4. Flip `electron-builder.yml` to the ICO; electron-builder takes care of the exe resource.
5. Dev-window icon: `createWindow.ts` passes `icon: path` so dev mode (`npm run dev`) shows it in the taskbar too.
6. Gate: `npm test`, typecheck, portable build, verify icon on `release/AssetViewer 0.3.3.exe` in Explorer.

**Tests:** `tests/iconAssets.test.ts` — icon.ico parses with exactly the expected size set, largest entry is 256×256, icon.png is 256×256.

---

### LAT-1 — Reliable double-click open

**Objective:** double-clicking any of the 28 supported extensions in Explorer opens the app with the model loaded — app running or not.

**Files:**
- Create: `src/main/launchArgs.ts` (pure helper `pickModelPathFromArgv(argv, exists)`)
- Modify: `src/main/index.ts` (first-launch argv scan + queue-until-renderer-ready)
- Modify: `src/main/singleInstance.ts` (use registry-derived extension set)
- Create: `tests/launchArgs.test.ts`

**Root cause (verified):** when the app is already running, `second-instance` forwards the path — but on first launch nothing reads `process.argv` at all, so the app opens with an empty viewport. Additionally the hardcoded list covers only 8 of 28 extensions (drops ply, stl, splat, las/laz, 3dm, step, …).

**Steps:**
1. TDD `pickModelPathFromArgv(argv, existsFn)`: skip Electron launch flags (`--flag`, `-psn…`, everything before the exe path), case-insensitive extension match against the registry set, verify with `fs.existsSync` (falsifies stale shortcuts), return first hit or null. Tests: flags skipped, spaces in path, extension case, nonexistent path, no match, empty argv.
2. `main/index.ts` after `createMainWindow()`: `const modelPath = pickModelPathFromArgv(process.argv, exists)` → if the renderer is still loading (`win.webContents.isLoading()`), buffer it and send on `did-finish-load`; else send `main:file-open` immediately. Renderer already drains via `onFileOpen` → `handleFileOpen`.
3. `singleInstance.ts`: replace the 8-extension `endsWith` chain with the shared registry-derived set (keep the existing restore/focus behavior).
4. Gate: tests + typecheck.

**Manual matrix (attach results to changelog Verification):**
| Scenario | Expected |
|---|---|
| App closed → double-click GLB / PLY / FBX / OBJ / STL / .splat / .usdz | App opens with the model |
| App open → double-click a model | App focuses, model loads |
| Rapid: launch + immediately double-click second file | No crash; both handled sanely |

---

### LAT-2 — About modal + file-association manager

**Objective:** gear → About modal showing app/engine info, with per-family file-association checkboxes, live status, and an Apply that writes/removes HKCU reg entries.

**Files:**
- Create: `src/main/fileAssociations.ts`
- Modify: `src/main/index.ts` (IPC: `associations:list`, `associations:apply`, `associations:remove`)
- Modify: `src/preload/index.ts` + `src/renderer/types.d.ts` (typed bridge)
- Modify: `src/renderer/index.html` (modal markup), `src/renderer/main.ts` (wiring), `src/renderer/styles/app.css` (modal + checkbox list styling)
- Modify: `src/main/menu.ts` (Help → "About AssetViewer" opens the same modal)
- Create: `tests/fileAssociations.test.ts`

**Design:**
- Per-extension ProgID `AssetViewer.<ext>` in `HKCU\Software\Classes`:
  ```
  HKCU\Software\Classes\AssetViewer.gltf                      (Default) = "AssetViewer glTF Model"
  HKCU\Software\Classes\AssetViewer.gltf\DefaultIcon          (Default) = "<exe>,0"
  HKCU\Software\Classes\AssetViewer.gltf\shell\open\command   (Default) = "<exe>" "%1"
  HKCU\Software\Classes\.gltf                                 (Default) = "AssetViewer.gltf"
  ```
  Per-user hive → no elevation. We only ever write our own ProgID keys and the extension default value; other apps' ProgIDs are never deleted. Uncheck = delete `AssetViewer.<ext>` tree + clear if `.ext` default still points at us (Windows then shows its picker on next double-click — stated in UI copy).
- Do NOT use `app.setAsDefaultProtocolClient` — it is URL-protocol-oriented; per-extension ProgIDs are what file managers need.
- `UserChoice` (`HKCU\...\FileExts\<ext>\UserChoice`) is hash-protected by Windows and cannot be set by apps — out of reach by design. Our ProgID surface is the supported one; if the user previously chose another app, Windows shows ours as an option / may ask once. UI copy: "If Windows still asks which app to use, pick AssetViewer once — that choice sticks."

**Format families** (the checkbox list; must cover all 28 extensions exactly once — asserted by test):

| Family | Extensions | Family | Extensions |
|---|---|---|---|
| GLB / glTF | glb, gltf | Laser/Elevation | n/a — see list |
| USD | usd, usda, usdc, usdz | Rhino 3DM | 3dm |
| FBX | fbx | STEP | step, stp |
| OBJ | obj | IGES | iges, igs |
| STL | stl | IFC | ifc |
| PLY | ply | DXF | dxf |
| Gaussian Splat | splat | Collada | dae |
| LAS / LAZ | las, laz | 3MF | 3mf |
| 3DS | 3ds | VRML | wrl, vrml |
| VTK | vtk | AMF | amf |
| OFF | off | | |

Final table lives in one `FILE_FAMILIES` constant in `fileAssociations.ts`; the test asserts union(families) === `supportedExtensions()` with no overlap (mirrors `registrationMatrix.test.ts`).

**Steps:**
1. Pure, testable core in `fileAssociations.ts`: `progIdFor(ext)`, `familyList()`, `registryOpsFor(familyIds, exePath)` → `Array<{ keyPath, valueName?, value, type: 'REG_SZ' | 'REG_DELETE_KEY' }>`; `currentOwnerFor(ext, regQueryOutput)` → parse `reg query` output into a status (`associated-with-us` / `owned-by:<progid>` / `not-associated`). TDD all of it — no Electron needed.
2. Execution side (thin): `execFile('reg', ['add', keyPath, '/ve', '/t', 'REG_SZ', '/d', value, '/f'])` per op; delete path uses `reg delete ... /f` for our ProgID subtree; `reg query HKCU\Software\Classes\.ext /ve` for status. All grouped per family, errors aggregated and reported per family (partial success must be visible).
3. `about.ts` (or a section of `fileAssociations.ts`): `app.getVersion()`, `process.versions.electron/chrome/node`, `process.execPath`, platform — IPC `about:info`.
4. Renderer: gear + Help-menu open the modal. Header: icon, name, version, engine versions, exe path. Associations section: family checkbox list + live status line per family. Footer buttons: **Apply** (write checked; remove unchecked-but-currently-ours) and **Close**. Status refreshes after Apply (round-trip evidence in the UI itself).
5. Portable note: `portablePaths` doesn't affect HKCU; a portable exe keeps working from wherever it lives. If the exe moves, `DefaultIcon`/command paths go stale — harmless (Windows falls back to the picker); Apply rewrites them.

**Acceptance:** gear opens the modal with correct versions; check GLB+USD+PLY+Splat → Apply → Explorer double-click opens those in AssetViewer, other extensions untouched; unchecking removes associations; status reflects reality after each Apply (verified with `reg query` round-trip).

---

### GLTF-2 — glTF (text) import fixes

**Objective:** every previously-working `.gltf` loads; BOM'd files load; missing sidecars fail with a message naming the missing file.

**Files:**
- Modify: `src/renderer/app/formats/sniff.ts`, `src/renderer/viewer/loaders/gltf.ts`
- Create: `tests/gltfBom.test.ts`; Modify: `tests/gltfLoader.test.ts`
- Probe (throwaway): `scripts/gltfProbe.ts` following the `usdcProbe.ts` pattern

**Evidence first (do not code before this):**
1. Probe `test-assets/fixtures/Box.gltf` + `Box0.bin` through the current loader path (`buildGltfLoader` + load via model://) — confirm the happy path actually works today.
2. Take the owner's failing `.gltf` if available (Open Question 4). Inspect: first bytes (EF BB BF / FF FE BOM?), JSON validity (`JSON.parse(decodedText)` directly), and whether the failure reproduces in the loader. Most likely suspects, in order of probability:
   - **UTF-8 BOM** — sniff's `head.trimStart()` does not strip U+FEFF (it's not whitespace) → false `sniff-mismatch` despite a valid file; even where sniff passes, some parse paths choke.
   - **Sidecar resolution** — `.gltf` referencing a `.bin`/texture that no longer sits next to the file (or paths with `../`, case mismatch) → model:// 404s with a generic error that reads as "import broken".
   - **three r170 GLTFLoader strictness changed** vs older exporter output (e.g., `'/'`-extension URLs, KHR extensions). Report exact error if so; upgrading/vendoring three is a 0.4.0 decision — not this release.

**Fixes (each behind its own failing test):**
1. `sniff.ts` `gltf` case: accept an optional leading `\uFEFF` before the `{`; if the head contains interleaved `\u0000` (UTF-16 signatures), return a dedicated reason ("UTF-16 encoded — re-export as UTF-8") instead of the generic mismatch.
2. `gltf.ts` text path: stop using `loadAsync(model://)` for the primary file. Read bytes via `deps.readSourceBuffer` (consistent with the GLB branch), strip BOM, decode UTF-8, `JSON.parse` guard → `LoadError('decode-failed', 'glTF text is not valid JSON', …)` on garbage, then `loader.parseAsync(text, MODEL_ASSET_BASE)` so relative sidecars still resolve via model://.
3. Sidecar errors: wrap model:// fetch failures in `LoadError('sidecar-missing', 'glTF companion <file> not found next to the model', …)` (hook `manager.onError` + the THREE loader's URL callbacks). A missing texture should degrade gracefully (three does by default), a missing `.bin` must fail loudly with the name.
4. Regression pins: plain UTF-8 `.gltf`, BOM'd UTF-8 `.gltf`, `.gltf` with missing `.bin` (asserts LoadError code + message), `.gltf` with invalid JSON.

**Acceptance:** fixtures above pass; owner's failing file (if provided) loads or fails with a precise, named-file error.

---

### OBJ-3 — OBJ & FBX exports with materials + textures

**Objective:** Maya imports an AssetViewer OBJ and gets shader assignment (via `usemtl`) plus diffuse/normal/emissive/AO/metal-rough/alpha maps wired in the MTL; FBX fallback package keeps all of it with a clear notice.

**Files:**
- Create: `src/renderer/viewer/export/objWriter.ts`
- Modify: `src/renderer/viewer/exportUtils.ts` (MTL writer, collectTextureExports coverage)
- Modify: `src/renderer/viewer/ModelExporter.ts` (FBX fallback notice text only)
- Create: `tests/objWriter.test.ts`; Modify: `tests/objLoader.test.ts` (dogfood round-trip)

**Root cause (verified):** three.js `OBJExporter` never emits `usemtl`/material grouping → faces reference no material, so Maya binds nothing even though `model.mtl` exists and is complete-ish. Second issue: the MTL only wires `map_Kd`; other texture classes are written into `textures/` but never referenced (Maya: "shaders have no information").

**Steps:**
1. **TDD the OBJ writer** (pure string-in/string-out, no DOM):
   - Global `v/vt/vn` arrays (dedupe not required this release — same as OBJExporter), 1-based face indices.
   - Emit `o`/`g` per node, `usemtl <name>` before the face runs using that material; geometry group ranges (`geometry.groups`) respected for array materials (each group → its material's `usemtl` block).
   - Unnamed materials get deterministic generated names (`material_1`, …) matching `newmtl` entries 1:1 (test asserts name-set equality).
   - Float formatting: invariant, 6 significant digits, period decimal (plain `String(x)` with magnitude guard — never locale-aware helpers).
   - Compat gate vs today: on `cube.obj`-style fixtures, vertex/normal/UV counts and face topology match `OBJExporter.parse` output (only grouping/usemtl added).
2. **MTL writer upgrade** (in `exportUtils.buildObjPackage`, or a sibling the writer calls):
   - Wire per-map lines: `map_Ke`, normal (emit both `norm` and `map_Norm` alias lines — Maya 2024+ / Blender conventions differ), `map_bump`, `map_d`, `map_Kd` (existing). Metalness/roughness approximations: existing `Ns` heuristic stays, plus a one-line comment `# PBR approximated — use GLB/USDZ for full PBR` in the MTL.
   - Keyword set written must be re-readable by our own loader: extract the loader's `mapKeywords` set (`loaders/obj.ts:29-32`) into a shared module and import from both sides (single source of truth; dogfood enforced by round-trip test).
3. **collectTextureExports coverage:** add alpha + lightmap maps to the existing map/normal/emissive/ao/metalness/roughness list; filename `<materialname>_<slot>.png` (sanitized) instead of opaque indices where a material name exists.
4. **Compressed-texture honesty:** if `texture.isCompressedTexture` (KTX2 sources), it cannot go through canvas re-encode — skip it and append a notice line ("N compressed texture(s) could not be transferred; use GLB/USDZ for lossless PBR"). Silent drops are forbidden by the 0.3.2 conventions.
5. **Dogfood round-trip test:** textured-cube.glb → exportModel('obj') → write package map to a temp dir → run our own `objLoader.load` against it with mock deps (pattern from `tests/objLoader.test.ts`) → assert: mesh has a material named as the MTL entry, `material.map` set, no orphan files (every file in the package is referenced by the OBJ or MTL).
6. **FBX notice:** `exportFbxFallback` keeps the OBJ+MTL+textures package; notice updated: "FBX writing is not available in-engine; saved as OBJ + MTL + textures, which now carry full material/texture wiring. Native FBX output is a 0.4.0 research item."
7. Manual Maya round-trip recorded in changelog (Maya 2024 assumed — Open Question): import OBJ, confirm shaders + mapped textures.

**Risks:** aoMap requires a `uv1` attribute when `texture.channel === 1` — verify at implementation; fall back to notice if absent. Non-ASCII material names — `sanitizeName` (already exists) everywhere.

---

### CAM-1 — Unbounded camera distance + true bounding-box fit

**Objective:** (a) zoom out is limited only by the asset, not a fixed 200-unit cap; (b) Frame (F / toolbar) places the camera so the asset's bounding box is consistently in view, at any window aspect.

**Files:**
- Create: `src/renderer/viewer/fit.ts` (pure math: plain-number bbox bags, no THREE import)
- Modify: `src/renderer/viewer/ViewerApp.ts` (controls limits at :126-128; `fitCameraToModel` at :487-508; `resetCamera`)
- Create: `tests/fit.test.ts` (pure math)

**Current math problems (verified lines):**
- Fit uses vertical FOV only → wide windows under-frame (too close), tall windows over-frame.
- Distance formula from `maxDim` ignores the diagonal → elongated assets poke out of the frustum corners.
- Camera lands at a fixed (0.5, 0.3, 1.0) offset scaled by distance — re-framing after orbiting resets your viewing angle.
- `maxDistance = 200` hard cap; `far = 1000` clips big scenes.

**Fix design:**
1. `fit.ts` exports (pure, plain numbers):
   - `fitDistance({ min, max }, fovDeg, aspect, padding)` → bounding-sphere radius from the box half-diagonal; `distV = r / sin(vFov/2)`, `distH = r / sin(hFov/2)` with `hFov = 2·atan(tan(vFov/2)·aspect)`; return `max(distV, distH) × padding`.
   - `cameraLimits(radius)` → `{ maxDistance: max(200, 4×radius), far: max(1000, 2×(radius + max(200,4×radius))) }` — small assets keep today's roaming room, big assets scale up; far plane covers target + maxDistance with margin to keep near/far ratio sane (ratio guard: warn/clamp before hitting depth-buffer precision, log if ever triggered; no logarithmic depth buffer this release).
2. `fitCameraToModel()`:
   - `this.orientationPivot.updateMatrixWorld(true)` **before** `Box3.setFromObject` so the 0.3.2 pivot rotation is included in world bounds (verify at implementation that the pivot is reachable from the measured root).
   - Distance from `fitDistance(...)`; **preserve the current view direction**: if a model was already framed, keep the existing camera→target direction; otherwise fall back to the default direction. Target = box center.
   - Apply `cameraLimits` (`controls.maxDistance`, `camera.near` stays 0.01, `far` updates + `updateProjectionMatrix`).
   - Padding default 1.15 (fills ~87% of the frame — replaces today's mystery 1.8).
3. `resetCamera()` recomputes distance limits for "no model" defaults (unchanged position (3,2,5)).

**Tests (pure):** cube at aspect 1 → distV==distH; wide window (aspect 2) → distH dominates; zero-size box → no crash; padding monotonicity; radius 200 → maxDistance 800, far ≥ maxDistance + radius; small asset keeps the 200 floor.

**Acceptance (manual):** giant scaled fixture → zoom out far beyond 200 works, nothing clips; small asset behaves like today; F-frame on off-center/elongated assets at different window sizes fills consistently; repeated F keeps viewing direction.

---

### REL-9 — Release

1. `package.json` → 0.3.3.
2. Roadmap note in `plannedUpdates/3d-viewer-format-support-roadmap.md`.
3. Full gate: `npm test`, `npm run typecheck`, `npm run build:portable`, `npm run build:nsis` (icons rendered first).
4. Smoke the release exe: Explorer icon, double-click open (matrix above), About modal, association apply/remove round-trip.
5. Finalize `plannedUpdates/0.3.3/changelog.md` Verification section with real results.

---

## Open questions for the owner

1. **Icon direction:** keep the current teal rounded-square mark or redesign? Any references? (Proceed with the current mark until answered.)
2. **Maya version to validate OBJ round-trip against** (2024 assumed; decides the `norm`/`map_Norm` alias strategy).
3. **Family grouping OK** (28 extensions → 20 family checkboxes), or do you want per-extension checkboxes so `.glb` and `.gltf` can be separated? Default: families as tabled.
4. **A failing `.gltf` file from the real failing batch** — with one I can confirm the BOM/sidecar hypothesis instead of shipping the fix blind. `test-assets/fixtures/Box.gltf` works today, so the probe needs the real thing.

## Risks & tradeoffs

- **Association defaults:** we overwrite the `.ext` default value under HKCU\Software\Classes only when the user applies a family; removal restores a neutral state (Windows picker shows on next open). Other apps' ProgIDs are never deleted. `UserChoice` remains hash-protected and out of reach — one first-time Windows confirmation may still be shown to the user; documented in modal copy.
- **Stale icon caches:** if the icon ever changes in a later release, Explorer may cache the old one (ie4uinit/reboot clears); associations embed the icon path so keeping `build/icon.ico` path stable matters.
- **OBJ precision:** 6 significant digits (documented; same as three's exporter today). GLB/USDZ remain the lossless-PBR paths.
- **Bounding-sphere fit is slightly conservative** (fits the sphere, not the tight box) — acceptable; per-axis box fitting is a 0.4.0 refinement.
- **glTF root cause uncertainty:** without a failing file the fix ships as BOM-tolerance + structured sidecar errors + pinned regressions; if the owner's file points elsewhere (three strictness), escalate before vendoring/patching three.
