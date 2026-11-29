# 0.4.0 — Native FBX & USDC Export (Plan)

> **For Hermes:** Use subagent-driven-development to implement task-by-task, or execute directly. TDD throughout.
> **Status:** PLANNED — not started. Owner decisions locked 2026-10-09 (see Decisions section).
> **Review pass 2026-10-09:** landmarks re-verified against the post-0.3.3 tree, the NAV-2 contract verified against UE 5.8.2 engine source, and the defects found applied inline — evidence in [`plan-review.md`](plan-review.md), change list in *Revision history* at the end. Nothing under **Decisions** was overridden; conflicts with locked decisions are raised as **Open questions** (units, Shift boost, NAV-0 scope).

**Goal:** Replace the two export fallbacks — FBX (currently saves OBJ + a notice) and USDC (currently saves ASCII USDA + a notice) — with **real, first-party native writers**: binary FBX 7.4 and USDC crate 0.7. Both are written as **standalone three.js-addon-style modules** so they outlive this app (see Component strategy).

**Second goal (added 2026-10-09):** **Traverse navigation** for large scenes (a recurring 3DGS-era user request): a square button on the viewport toggles between the current orbit camera and an Unreal-Editor-style fly camera that mimics the UE viewport scheme exactly (contract verified against UE 5.8.2 engine source — see NAV-2); **opt-in gamepad navigation** auto-switches to Traverse when a pad connects (the opt-in lives in the settings window so phantom HID devices can never hijack the viewport). Spec: NAV-0..3.

**Non-goals (explicit):**
- FBX **animation, skinning, blend shapes, cameras, lights** — meshes/materials/textures/hierarchy only. If the source scene has them, export geometry and surface a notice (silent drops are forbidden: pre-export confirm for animation/cameras/lights, post-export notice for anything else the exporter reports dropping — FBX-4 step 4). Compressed-texture skipping with a notice is **new work in EXP-1**; it does not exist in the tree today.
- FBX 7.5+ (64-bit offsets) and ASCII FBX (deprecated by Autodesk; 7.4 binary is the interop target — Blender writes 7400, every DCC reads it).
- USDC compression beyond what the format layout requires: structural sections use *stored* (literal-only) LZ4 and 32-bit integer coding (USDC-1) — no writer-side size tuning this release.
- `.usdz` with a crate root layer (stretch: behind a flag only if USDC-2 finishes early — default ships USDA-in-zip unchanged).
- Navigation: no collision/gravity/walk mode, no persistent pointer-lock "play" mode (a *transient* lock while a look/drag button is held is in scope — NAV-2), no touch controls, no gamepad rebinding UI (fixed standard mapping this release), no arrow-key/numpad flight (arrow keys drive focused `<select>`s in the sidebar), no camera-local vertical (`R`/`F`) or FOV (`C`/`Z`) keys from the UE map.
- Phase 3 roadmap items (streaming, E57, USD composition) are separate 0.4.x candidates.
- No new npm runtime dependencies. zlib comes from fflate already bundled with three addons.

**Component strategy (decision):** write both exporters as **addon-style modules** — self-contained, `parseAsync(object, options)` API matching the `GLTFExporter`/`USDZExporter` conventions, zero imports from app code. Payoff:
1. Reusable in other builds verbatim (copy the folder, done).
2. Upstreamable to `three/examples/jsm/exporters/` or publishable as a standalone package once proven (post-0.4.0 decision — see Extraction path).
3. License-clean provenance: written from public format documentation, validated against MIT readers (three `FBXLoader`, the in-repo vendored `USDCParser`) and, for USD, the strict reference implementation (OpenUSD via `usd-core`, dev-only Python). **No GPL reference code** (the Blender exporter is GPL — format knowledge yes, code no).

**Architecture summary:**
- New dirs `src/renderer/viewer/export/fbx/` and `src/renderer/viewer/export/usdc/` — pure TypeScript, no DOM, no Electron; an **import-boundary test** enforces they only import `three`, `three/addons/**`, and relative modules that resolve *inside the addon root*, and use `isMesh`-style flags rather than `instanceof` against three classes (so a lifted package survives a duplicate `three` copy).
- `FBXExporter.parseAsync(object, { embedTextures?, unitScale? })` → `ArrayBuffer` (binary 7400). **Both texture modes ship** (owner decision 2026-10-09): embedded in `Video` nodes (single-file, GLB-like) or referenced → folder package (`model.fbx` + `textures/`). The export panel's FBX button opens a small **left-click context menu** so the user picks the mode per export (spec: FBX-4); the native File → Export menu offers the same two choices.
- `USDCExporter.parseAsync(object, options)` → `ArrayBuffer` (crate). The app layer ships a single `model.usdc` when the scene has no external textures, otherwise a package `model.usdc` + `textures/` (crates reference textures externally; mirrors the USD-ASCII package shape).
- `ModelExporter.ts` drops `exportFbxFallback` and the USDC-via-USDZ path; `export/registry.ts` entries stay capability-gated (`meshOnly`) but lose their fallback notices. `bakeOrientation` clones keep feeding every exporter unchanged.
- `src/main/exportFile.ts:12` bug fixed in passing: the `usdc` filter currently says "USD Scene (ASCII)" and writes `.usd` — becomes `["usdc"]` with a proper label. `EXPORT_FILTERS` is only consulted for single-file results, so the fix goes live with USDC-3's single-file path.
- Cleanup: `ExportFormat` is defined in **three** places — `ModelExporter.ts:14`, `main/exportFile.ts:5`, and inline ×3 in `preload/index.ts:18,88,89` — collapse to one type module (registrationMatrix philosophy: single source of truth). The `EXPORT_FILTERS` table moves to a pure `main/exportFilters.ts` so it is unit-testable.
- Shared plumbing the exporters assume but the tree lacks (EXP-1): texture collection v2 (more slots, stable names, compressed-texture skip + warnings, a defined UV/texture orientation contract). Gating plumbing (EXP-0): a `typecheck:addons` script, because `npm run typecheck` does not look at the renderer.

**Tech stack:** three r170 (unchanged), fflate via `three/addons/libs/fflate.module.js` (**`zlibSync`** for FBX arrays — RFC 1950, which is what `FBXLoader` decodes; *not* `deflateSync`, which is raw DEFLATE — no new deps), the existing `tsx --test` runner. LZ4 is emitted as *stored* (literal-only) blocks and integers as trivial 32-bit deltas, both of which the crate format allows — there is no compressor to write (fflate has no LZ4). Strict reference oracle for USD: `usd-core` from PyPI in a dev-only Python venv (not a runtime dependency). Navigation uses the browser Gamepad API + pointer/keyboard events — no input libraries. Zero new npm dependencies.

---

## Landmark context (re-verified 2026-10-09 against the post-0.3.3 tree)

**Export track:**
- `src/renderer/viewer/ModelExporter.ts:74-75` — `case 'fbx'` routes to `exportFbxFallback` (`:129-140`): builds the OBJ package, returns `format: 'obj'`, notice "FBX export is not available in-engine...". `:77-78` + `:149-177` — `usd`/`usdc` both route to `exportUsdPackage`, which unzips the USDZExporter output and re-serves it as a `.usda` **package** (so no `usd`/`usdc` result takes the single-file `saveExportFile` path today); the USDC notice says it "requires OpenUSD. Saved as a USD folder (ASCII)...".
- `src/renderer/viewer/export/registry.ts:24` — `MESH_EXPORTERS` includes `fbx`, `usd`, `usdc`; `:37-43` — `meshOnly().run` calls `exportModel(bakeOrientation(asset.object!, orientation), format)`. Native exporters plug in at exactly this seam; `run(asset, orientation)` has no options parameter yet (added additively in FBX-4).
- `src/main/exportFile.ts:11-12` — the `usd` and `usdc` entries are both `{ name: 'USD Scene (ASCII)', extensions: ['usd'] }` — wrong label + wrong extension for `usdc`. `EXPORT_FILTERS` is only read by `saveExportFile` (single-file results), so both entries are unreachable until `.usdc` can be single-file (USDC-3).
- Export plumbing: `ExportFormat` ×3 (above); the native menu (`main/menu.ts:31-35`) sends `main:export` with a bare format → `main.ts:708-710` → `handleExport(format)`; `main.ts:141` `handleExport`, `:467-482` `renderExportPanel`.
- `src/renderer/viewer/loaders/fbx.ts` — imports three `FBXLoader` and calls `.parse(arrayBuffer, MODEL_ASSET_BASE)`: **our round-trip oracle for FBX-1..3** (parse our own output in tests). `FBXLoader` needs a DOM for textures (`window.URL.createObjectURL`, `TextureLoader` — `FBXLoader.js:144, 336`) and no test in the repo shims one; geometry/hierarchy parse fine in Node.
- `src/renderer/viewer/loaders/usd/` — vendored `USDCParser.js`/`USDComposer.js` (three r185 snapshot; PR #32704 merged into r183 + follow-ups; MIT) and `tests/usdCrate.test.ts`. The reader supports crate ≥ 0.4 (LZ4 + integer compression) *by code reading*; the only in-repo test is a synthetic **0.3.0 empty-root crate** (`usdCrate.test.ts:42-82`), and its LZ4 decoder is lenient — it silently stops on a bad offset instead of throwing (`USDCParser.js:139-171`). So the vendored reader is a **necessary, not sufficient** oracle; the strict one is OpenUSD via `usd-core` (USDC-1 gate).
- `src/renderer/viewer/export/objWriter.ts` + `tests/objWriter.test.ts` — house precedent: a first-party writer with string-level TDD + loader dogfood round-trip. FBX/USDC follow the same recipe at binary level. The `Ns` roughness heuristic is `objWriter.ts:191` (`(1 − roughness)·1000`) — app code, so the addons cannot import it, and its 0–1000 scale is OBJ-specific.
- fflate: `ModelExporter.ts:4` imports `strFromU8, unzipSync` from `three/addons/libs/fflate.module.js`; `zlibSync` (RFC 1950 — what `FBXLoader.js:3743` decodes with `unzlibSync`) and `deflateSync` (raw RFC 1951) are both in that module; no LZ4.
- three r170 ships **no FBXExporter and no USDC writer**; `USDZExporter` emits ASCII USDA inside a zip (that path stays for `usd`/`usdz`) and declares `metersPerUnit = 1` (`USDZExporter.js:211`).
- Texture plumbing: `collectTextureExports` (`exportUtils.ts:74-111`) collects **six** slots (map, emissive, normal, ao, metalness, roughness) — bump and alpha are read by `objWriter.ts:207,218` but never collected (silently absent despite the 0.3.3 changelog); files are named `texture_N.png`; there is **no compressed-texture handling anywhere in `src/`** (`isCompressedTexture` appears nowhere; a KTX2 `CompressedTexture` would reach `drawImage` in `textureToPngBytes` `:113-135`); the PNG is flipped iff `texture.flipY` (`:125-128`) while `objWriter.ts:94` writes `vt` as stored.
- Test/type conventions: pure functions, no Electron in unit tests, fixtures under `test-assets/fixtures/` (`textured-cube.glb`, `Flamingo.glb`, `Box.gltf`, `vertexcolors.3mf`, `RotationTest.fbx`...); `npm test` = `tsx --test tests/*.test.ts` (159 tests green at review time). **`npm run typecheck` = `tsc -p tsconfig.electron.json` covers only `src/main` + `src/preload`**; under the root `tsconfig.json` the renderer has 15 pre-existing errors in 9 files — so none of the new `src/renderer/viewer/**` code would be type-checked without EXP-0's `typecheck:addons`.
- **FBX reference fixture:** `test-assets/fixtures/RotationTest.fbx` is a real DCC-written binary 7400 file. Top-level node order: `FBXHeaderExtension, FileId, CreationTime, Creator, GlobalSettings, Documents, References, Definitions, Objects, Connections, Takes`. Footer (163 bytes there): 16-byte ID `fabcab09d0c8d466b176fb831cf7267e`, 7 zero bytes (4 + 3 padding so the version lands on a 16-byte-aligned file offset), `u32 7400`, 120 zero bytes, 16-byte magic `f85a8c6adef5d97eece90ce3758f290b`. `FBXLoader` only checks footer *length* (`endOfContent`, `FBXLoader.js:3482-3500`: 160 bytes + alignment) and never reads the ID/magic, so the loader gate alone cannot catch a wrong footer.

**Navigation landmarks:**
- `src/renderer/viewer/controls/` exists but is **empty** — OrbitControls is imported directly (`ViewerApp.ts:4`), instantiated `:124-131` (damping 0.08; `minDistance` 0.1 / `maxDistance` 200 are now only *startup defaults* — 0.3.3 CAM-1 **shipped** and replaces them per load in `fitCameraToModel` `:499-506` via `fit.ts` `computeCameraLimits`: near r/1000, far 4000r, min r/100, max 20r), `controls.update()` sits in the rAF loop (`:848-849`), `fitCameraToModel` `:490-521`, `autoRotate` toggle `:681-684`. NAV-1 introduces the controller seam exactly here.
- **OrbitControls (r170) facts that drive NAV-1:** `enabled` gates only the event handlers (`OrbitControls.js:1118, 1151, 1329, 1343, 1489`); `update()` (`:292-407`) *always* rebuilds `position = target + spherical(radius clamped to [minDistance, maxDistance])` and calls `lookAt(target)`; `autoRotate` and the damping remainder (`_sphericalDelta`, `_panOffset`) only advance inside `update()`; it registers its own `contextmenu` (preventDefault while enabled) and non-passive `wheel` listeners (`:195-199`).
- `src/renderer/index.html:86-110` — `#viewport-controls` already hosts square `.ctrl-btn` icon buttons (grid / rotate / fullscreen) with toggle-`active`-class wiring in `main.ts:331-347` — the Traverse toggle joins this cluster as a peer (the owner's "square on viewport button").
- `#viewport-toolbar` (`index.html:65-78`, select/pan/orbit/frame) is visual-only except Frame (`main.ts:317-328`); there is **no app-level `contextmenu` handler** (OrbitControls' own one applies while it is enabled; Electron shows no native context menu — no `context-menu` handler in `src/main`).
- **Existing global shortcuts** (`main.ts:640-692`, unconditional, no mouse-state or focus guard): `R` reset camera, `F` frame, `G` grid, **`W` wireframe**, **`A` axes**; `menu.ts:47` also binds bare `R` as the View → Reset Camera accelerator. The Help modal (`index.html:341-359`) documents them. WASD flight collides with `W`/`A` unless Traverse consumes those keys (NAV-1 step 3).
- `#status-settings` (`index.html:324`, tooltip "Settings") → `main.ts:803` `openAbout()` → the 0.3.3 modal, titled **"About AssetViewer"** (`index.html:373-401`): version grid, file-association checklist, footer [Close] [Apply selected]; also opened by Help → About (`menu.ts:67-73`). `.about-modal` already scrolls (`max-height: 80vh`, `app.css:872-875`). 0.3.3 has shipped, so this is the modal NAV-3 extends.
- `src/renderer/app/state/viewerState.ts` (not `src/renderer/state/`) — in-memory only; `updateGridVisible`-style setters are the pattern for `gamepadEnabled`, but **there is no persistence anywhere**: `localStorage` is unused in `src/`. It will work (`assetviewer://` is registered `standard` + `secure`, `protocol.ts:22-29`; portable mode redirects `sessionData`, `index.ts:25-28`) but NAV-3 introduces the app's first persisted setting. Navigation *mode* itself stays viewer-internal (`setNavigationMode`, like `setShadowType`).
- **Splats have no scene-graph bounds.** `loaders/splat.ts:70` returns an empty `Group` (payload in `userData.splatData`, 32-byte records, position = first 3 float32); `mountSplatRenderer` runs un-awaited (`ViewerApp.ts:219`) and parents the `DropInViewer` into `orientationPivot` (`:354`, rotated π about X `:347-352`), not into `this.model`. `fitCameraToModel()` (`:236`) therefore sees an empty box and returns at `:494` — **before** `computeCameraLimits` (`:499-506`) — so for splats `F`/Frame is a no-op and the 0.3.3 per-load camera limits never apply. Point clouds are fine (`Points` geometry bounds work). NAV-0 fixes this.

---

## Execution order

EXP-0 → EXP-1 → FBX-1 → FBX-2 → FBX-3 → FBX-4 → USDC-1 → USDC-2 → USDC-3 → QAX-1 → REL-10

FBX before USDC: FBX has the stronger external oracle (the three loader parses in-process, no wasm), so the risky container plumbing gets proven first and the pattern repeats. USDC-1 is the hardest single task in the release — schedule slack there. FBX-2/3 can parallelize after FBX-1 when using subagents. **External readers are consulted early, not only in QAX-1:** a headless Blender import smoke at the FBX-1 gate, Maya + Blender at the FBX-2 gate, `usd-core` at the USDC-1 gate (the risk section says footer/`Definitions` quirks only show against real readers).

NAV-0 → NAV-1 → NAV-2 → NAV-3 form a second track (mostly different files than the export track) and can run in parallel with it after EXP-0 — merge before QAX-1. Both tracks touch `main.ts`, `index.html`, `app.css` and the preload/menu plumbing, so coordinate those merges. **0.3.3 has shipped** — the dependency is satisfied; NAV-1 builds on its `fit.ts` camera-limit/fit work and the NAV-3 settings live in its (restructured) gear modal.

---

### EXP-0 — Addon scaffolding, shared contract, dependency cleanup

**Objective:** the two new folders exist with their public API frozen and machine-enforced import boundaries; `ExportFormat` has one definition; the new code is type-checked.

**Files:**
- Create: `src/renderer/viewer/export/fbx/FBXExporter.ts` (stub: `parseAsync` throws not-implemented), `src/renderer/viewer/export/fbx/types.ts`
- Create: `src/renderer/viewer/export/usdc/USDCExporter.ts` (stub), `src/renderer/viewer/export/usdc/types.ts`
- Create: `tests/addonBoundary.test.ts`
- Create: `src/renderer/viewer/export/format.ts` — the single `ExportFormat` type plus `ExportOptions { embedTextures?: boolean }`; imported (type-only) by `ModelExporter.ts`, `main/exportFile.ts`, `preload/index.ts`, `types.d.ts`
- Create: `src/main/exportFilters.ts` — the pure `EXPORT_FILTERS` table (no `electron` import); `exportFile.ts` imports it. Create: `tests/exportFormats.test.ts`
- Create: `tsconfig.addons.json` (extends `tsconfig.json`; strict; includes `export/fbx/**`, `export/usdc/**`, `controls/**`, `sceneBounds.ts`, `tests/helpers/**` and the new tests) + `package.json` script `typecheck:addons`

**Steps:**
1. Define the addon contract in each `types.ts`: `FBXExportOptions { embedTextures?: boolean; unitScale?: number; onWarning?: (msg: string) => void }`, `USDCExportOptions { metersPerUnit?: number; defaultPrimName?: string; onWarning?: (msg: string) => void }`. Both classes expose `parseAsync(object: THREE.Object3D, options?): Promise<ArrayBuffer>` mirroring the `USDZExporter` call shape. Texture resolution is injected (`resolveTexture: (tex) => { name, bytes } | undefined`) so the addon folders never import app code.
2. `tests/addonBoundary.test.ts`: scan `export/fbx/**` and `export/usdc/**` source for import statements; assert every import is `three`, `three/addons/**`, or a relative path that **resolves inside the addon root** (a `../../exportUtils` is the likeliest leak); fail on `instanceof` against three classes (regex over `Mesh|Material|Texture|Object3D|BufferGeometry|Group`) — use `isMesh`-style flags. Fails the moment app internals leak in — this is what keeps the folders liftable.
3. License header template in both entry files: MIT notice + provenance line ("implemented from public format documentation; validated against three.js FBXLoader, the vendored USDCParser (PR #32704) and OpenUSD") — written now so provenance never gets lost.
4. Collapse the duplicate `ExportFormat` (all three locations: `ModelExporter.ts`, `main/exportFile.ts`, `preload/index.ts` ×3); update any test referencing the old copies. `tests/exportFormats.test.ts` asserts the `EXPORT_FILTERS` keys equal the registry formats (the `fbx` → `.fbx` and `usdc` → `.usdc` assertions land with USDC-3). The existing `registrationMatrix` "dialog filters" test only checks extension uniqueness and does not cover export filters.
5. `typecheck:addons`: the gate for the new strict binary/navigation code (the 15 pre-existing renderer errors are out of scope — separate cleanup). It must be clean from the first commit and is added to the REL-10 gate.

**Tests:** boundary scan; `exportFormats.test.ts`; `npm run typecheck:addons` passes with stubs wired but unused.

---

### EXP-1 — Shared texture collection v2 (new — review D8, D13)

**Objective:** one texture-collection path that FBX, USDC and OBJ share, with every slot covered, stable names, honest handling of compressed textures, and a defined UV/texture orientation contract.

**Files:**
- Modify: `src/renderer/viewer/exportUtils.ts` — `collectTextureExports(root, folder?, onSkip?)`; split a pure planning step (`planTextureExports(root)` → `{ texture, material, slot, name }[]` + skipped) from the DOM re-encode (`textureToPngBytes`, injected so Node tests can fake it)
- Modify: `src/renderer/viewer/ModelExporter.ts` — `exportObjPackage` appends one notice line for skipped textures
- Create: `tests/textureCollect.test.ts`; Create: `test-assets/fixtures/uv-orientation-cube.glb` + its generator script (next to `gen_textured_glb.mjs`)

**Steps:**
1. Slots: the existing six plus `bumpMap`, `alphaMap`, `lightMap` (bump/alpha are already read by `objWriter.ts:207,218`; this makes the 0.3.3 changelog claim true).
2. Names: `<sanitizedMaterialName>_<slot>.png` (reuse `sanitizeName` — currently module-private at `objWriter.ts:23`, so export it or move it next to the collector), deterministic de-dup suffix, `texture_N` fallback for unnamed materials.
3. Compressed textures: `texture.isCompressedTexture` (or an `image` that is not a drawable source) is **skipped**, reported through `onSkip({ material, slot, reason })`, and surfaced by every exporter as one notice line ("N compressed texture(s) could not be transferred; use GLB/USDZ for lossless PBR"). Tests build `new THREE.CompressedTexture([], 4, 4)` in memory — no KTX2 file needed. This also fixes today's OBJ failure mode (a KTX2 map reaching `drawImage`).
4. **UV/texture orientation contract — decide from evidence, then document once.** three UVs are bottom-origin for `flipY = true` textures and top-origin (glTF) for `flipY = false`; FBX and USD `st` are bottom-origin. Starting hypothesis, to be confirmed by the fixture: export PNGs **unflipped** and have each writer emit `v' = 1 − v` for meshes whose textures have `flipY === false` (today the PNG is flipped iff `flipY` — `exportUtils.ts:125-128` — a rule that pairs with `uv = (u, 1 − v)` as in `USDZExporter.js:411`, whereas `objWriter.ts:94` writes `vt` as stored, so the OBJ path may already be inconsistent: settle it with the fixture before changing OBJ output). A mesh whose maps disagree on `flipY` is warned about, not guessed.
5. The fixture `uv-orientation-cube.glb` carries an **asymmetric** texture (one marked corner) — the existing 8×8 checkerboard is vertically self-similar and cannot reveal a flip. QAX-1's Blender scripts sample a pixel at a known UV to assert orientation.
6. One-line MTL comment: `# Units: 1 unit = 1 cm (Maya convention)` — documents Decision 4 (as amended) for OBJ consumers; the writer lives in `exportUtils`, which this task already touches.

**Tests:** `tests/textureCollect.test.ts` — slot coverage, naming/de-dup, compressed skip + `onSkip`, mixed-`flipY` warning (all with fake encoders; no canvas).

---

### FBX-1 — Binary FBX 7.4 container writer

**Objective:** the container layer emits a spec-conformant 7400 binary that three `FBXLoader` parses without error — a nested tree of named nodes with properties round-trips — and whose skeleton and footer match a real DCC-written file.

**Files:**
- Create: `src/renderer/viewer/export/fbx/container.ts` (pure), `src/renderer/viewer/export/fbx/properties.ts` (typed property writers)
- Create: `tests/fbxContainer.test.ts`; Create: `tests/helpers/fbxReader.ts` (test-only, ~60 lines: parses a binary FBX into a node tree — reused by FBX-2/3 and the golden checks)
- Create: `scripts/validateFbxBlender.py` (first, minimal version — extended in QAX-1)

**Format notes (implementation contract, from public docs and the repo fixture — not from GPL code):**
- Header: `Kaydara FBX Binary  \0`, `0x1A 0x00`, version u32 `7400`; 32-bit node records: `EndOffset, NumProperties, PropertyListLen, NameLen u8, name, props, nested list, 13-byte null record` for containers.
- Property writers: `C` bool, `I` i32, `D` f64, `L` i64, `S` string, `R` binary; arrays `f/d/l/i/b`: `ArrayLength u32, Encoding u32 (0 raw, 1 zlib), CompressedLength u32, payload`. **The compressed payload is an RFC 1950 zlib stream — `fflate.zlibSync`** (`FBXLoader.js:3743` decodes with `unzlibSync`; `deflateSync` emits raw DEFLATE and would be rejected). **Write raw (encoding 0) first**; add zlib once round-trip is green (compression is an optimization, not a requirement).
- Footer: layout and constants as recorded under *Landmark context → FBX reference fixture* (ID, 7 zero bytes incl. alignment pad, version, 120 zeros, magic). The constants are data read from the repo fixture, not copied from any exporter.

**Steps:**
1. TDD the property writers: known-byte assertions for each scalar type and raw array (endianness, header layout); a zlib array must decompress with `unzlibSync`.
2. TDD the record/tree writer: nested nodes, null-record termination, exact `EndOffset` arithmetic (the classic bug — test with deep nesting).
3. **Skeleton + footer golden test:** with `tests/helpers/fbxReader.ts`, assert our minimal file has the same top-level node names in the same order as `RotationTest.fbx` and a byte-identical footer layout (ID, magic, alignment/padding rule, version).
4. **Gate:** hand-build the minimal skeleton (`FBXHeaderExtension` … `Takes`, empty `Objects`/`Connections`), wrap in the public API, and assert (a) `new FBXLoader().parse(buffer, '')` returns a THREE group without throwing and (b) the **headless Blender import smoke** (`blender -b --python scripts/validateFbxBlender.py -- file.fbx`) succeeds. The three loader is the first oracle; a real DCC is the second, now rather than at QAX-1.

**Tests:** `tests/fbxContainer.test.ts` — byte-level property tests; container structure tests; skeleton/footer golden; the FBXLoader-parses-minimal-file gate.

---

### FBX-2 — FBX scene serializer (meshes, transforms, hierarchy)

**Objective:** `FBXExporter.parseAsync(scene)` produces a file whose re-import through `FBXLoader` reproduces geometry, world transforms, and node names of a test scene.

**Files:**
- Create: `src/renderer/viewer/export/fbx/sceneSerializer.ts` (`Objects`: `Geometry` + `Model` nodes; `Connections` OO for hierarchy)
- Modify: `src/renderer/viewer/export/fbx/FBXExporter.ts` — assemble the **full DCC skeleton** (header extension, file id, creation time, creator, `GlobalSettings`, `Documents`, `References`, `Definitions`, `Objects`, `Connections`, `Takes`), not the minimal subset
- Create: `tests/fbxScene.test.ts`; Create: `scripts/validateFbxMaya.py` (first version — extended in QAX-1)

**Steps:**
1. `Definitions` counts computed from the scene (GlobalSettings, Model Mesh, Geometry, Material, Texture, Video) — readers tolerate conservative counts; compute exactly anyway.
2. `GlobalSettings`: take the property set (axes, unit, time/frame-rate fields) from the fixture skeleton rather than a minimal subset; `UpAxis=1 (Y), UpAxisSign=1`, `UnitScaleFactor = 1.0` — **passthrough, per Decision 4 as amended 2026-10-09**: geometry numbers are written exactly as held (viewport-identical); FBX keeps the Maya rule *1 unit = 1 cm* (owner's explicit choice — glTF-sourced assets read ~100× small in DCCs and that is accepted, documented in-code). The `unitScale` option stays and defaults to passthrough. The exporter receives a baked clone (registry seam), so the file is honest Y-up like every other exporter.
3. Geometry per mesh: `Vertices` (f64 array), `PolygonVertexIndex` (i32, the last index of each polygon stored as `~idx`), optional `Edges` omitted. `LayerElementNormal` / `LayerElementUV` / `LayerElementColor` use **`ByVertice` + `Direct` for indexed geometry** — three's attributes are already one-per-vertex, so nothing is expanded (expanding to `ByPolygonVertex` would cost ≈1.4 GB of Float64 at the 12 M-triangle budget, `budgets.ts:35`; `FBXLoader` reads `ByVertice`, `FBXLoader.js:4107`) — and `ByPolygonVertex` + `Direct` only for non-indexed geometry; `LayerElementMaterial` as `ByPolygon` (or `AllSame` for a single material). **If Blender or Maya rejects `ByVertice` at the gate below, fall back to `ByPolygonVertex` and record why.** Vertex colors (`color` attribute) are exported as `LayerElementColor`, not dropped.
4. Model per mesh-node: `Lcl Translation/Rotation/Scale` decomposed from the node local matrix; assert world reconstruction in tests (the bake-clone world matrices must not be double-applied), plus `InheritType`, `Visibility`.
5. Hierarchy: root `Model (Null)` + `Connections OO` child-to-parent edges; names sanitized with the FBX `Name + 0x00 0x01 + Class` convention.
6. Dogfood: a two-node scene (parented, rotated, scaled cube) in-memory → `parseAsync` → `FBXLoader.parse` → assert child world position within epsilon, vertex positions match, normals present, node names survive. (Geometry/hierarchy parse in plain Node; textures arrive in FBX-3.)
7. **Gate:** the parented-cube file imports cleanly in **Blender (headless) and Maya 2023 (mayapy)** — geometry, hierarchy, normals/UVs bound — before FBX-3 starts.

**Tests:** `tests/fbxScene.test.ts` — round-trip asserts above; degenerate cases (empty geometry skipped with warning, indexed + non-indexed both, vertex colors).

---

### FBX-3 — FBX materials + textures

**Objective:** textured PBR materials survive export → re-import with diffuse/normal/emissive bindings; embed or reference.

**Files:**
- Create: `src/renderer/viewer/export/fbx/materials.ts` (`Material`/`Texture`/`Video` nodes + `Connections` OP edges)
- Modify: `src/renderer/viewer/export/fbx/FBXExporter.ts`
- Create: `tests/fbxMaterials.test.ts`; Create: `tests/helpers/domShim.ts` (stubs `window.URL.createObjectURL` and `TextureLoader.prototype.load` so `FBXLoader` can bind textures in Node)

**Steps:**
1. PBR-to-Phong mapping (FBX 7.4 classic surface): baseColor/map to `DiffuseColor`; normalMap to `NormalMap`; bumpMap to `Bump`; emissive/emissiveMap to `EmissiveColor`; metalness to a `SpecularColor` approximation; roughness to a `Shininess` heuristic **implemented inside the addon** (the boundary forbids importing the app's `Ns` code, and its 0–1000 scale is OBJ-specific — calibrate FBX `Shininess` against Maya/Blender in QAX-1); alpha to `Opacity`. Document the lossy-PBR note in-code.
2. Texture + Video node pairs per used map; `RelativeFilename` = `textures/<name>`; names and bytes come from EXP-1's `collectTextureExports` via the injected `resolveTexture`; UV orientation follows the EXP-1 contract.
3. Both texture modes, selected per export by the user (FBX-4 menu): `embedTextures: true` → `Video` node `Content` = `R` binary (single-file `.fbx`, GLB-like UX); `false` → reference-only Video nodes + `textures/` folder. Both paths are first-class — neither may regress.
4. Compressed textures (EXP-1 skip list) → map omitted + `onWarning` — the app layer surfaces warnings as the notice string (silent drops forbidden).
5. Dogfood: assert the **node graph** with `tests/helpers/fbxReader.ts` (Material/Texture/Video nodes and the OP edges), and bind through `FBXLoader` with `domShim` (`textured-cube.glb` → export → `FBXLoader.parse` → `material.map` present); KTX2 case via an in-memory `CompressedTexture`.

**Tests:** `tests/fbxMaterials.test.ts` — connection topology (OP edges to `DiffuseColor`/`NormalMap`/`EmissiveColor`), embedded vs referenced modes, compressed skip + warning.

---

### FBX-4 — FBX app integration + texture-mode menu

**Objective:** the export panel FBX button performs a real binary FBX export; the user picks embed-vs-package **per export** through a small left-click context menu on the button (and the same two choices in the native File → Export menu); the fallback and its notice are gone.

**Files:**
- Modify: `src/renderer/viewer/ModelExporter.ts` — `case 'fbx'` → `exportFbx(exportRoot, options)`; delete `exportFbxFallback`; thread an options param through `exportModel`
- Modify: `src/renderer/viewer/export/registry.ts` — FBX entry: real runner + `run(asset, orientation, options?)` additive signature; declare the menu (`modes` list on `ExporterDefinition` — additive, not a shape change: formats without `modes` keep plain one-click buttons); `warning()` for what will be dropped (mirror the STL lossy-warning mechanism)
- Modify: `src/renderer/main.ts` — `renderExportPanel()` (`:467-482`) builds the FBX button with the mode menu; `handleExport(format, options?)` (`:141`) gains the options param; the `onExport` subscriber (`:708-710`) forwards options
- Modify: `src/main/menu.ts` (`:31-35`), `src/preload/index.ts` (`onExport` carries an optional options object), `src/renderer/types.d.ts` — native-menu path
- Modify: `src/renderer/styles/app.css` — small anchored popover/menu styles (reuse existing modal/Aside patterns; no new framework)
- Modify: `tests/exporterRegistry.test.ts`; Create: `tests/fbxExportIntegration.test.ts`

**Steps:**
1. Wire `FBXExporter` into `ModelExporter`: `embedTextures: true` → single-file `data` path via `saveExportFile`; `false` → package path (`model.fbx` + `textures/` via `saveExportPackage`). Both modes are first-class — neither is a silent default; the menu requires an explicit choice every time.
2. **Texture-mode menu (owner decision 2026-10-09):** left-click on the FBX export button opens a small anchored popover with two entries — `Embedded textures (single .fbx)` and `Package folder (.fbx + textures/)` — clicking an entry runs the export with that mode. Closes on outside-click / Escape. Disabled-state gating and the `isExporting` guard behave exactly like the plain buttons (the menu simply does not open while disabled or exporting). **Render the popover on `document.body` with `position: fixed` and the modal z-index** — `.sidebar { overflow-y: auto }` and `.panel-body { overflow: hidden }` (`app.css:254-262, 302-312`) would clip an absolutely-positioned child. No persistence across sessions (YAGNI — the choice is two clicks; revisit only if the owner asks).
3. **Native menu path (review D4):** File → Export lists `FBX — embedded textures…` and `FBX — package folder…`; each sends `main:export` with `('fbx', { embedTextures })`, which `main.ts` forwards to `handleExport(format, options)`. Default chosen because it keeps "explicit choice every time" without a modal; the alternative (the menu item opens the panel popover) is a one-line swap if the owner prefers it. USD/USDC entries are unchanged.
4. **Warnings, never silent:** the registry `warning()` fires (confirm dialog after the menu choice, before the export runs, reusing the STL pattern) for `caps.hasAnimation || caps.hasCamerasOrLights`. Everything else the exporter drops — skinned meshes without clips, `InstancedMesh`, morph targets, `Line`/`Points` in mixed scenes, a second UV set, skipped compressed textures — is reported through `onWarning` and appended to the result `notice`. Vertex colors are exported (FBX-2), not warned.
5. Remove the OBJ-fallback notice; integration test asserts `exportModel(scene, 'fbx', { embedTextures: true })` returns `format: 'fbx'` with binary `data` (magic-byte check: Kaydara FBX Binary) that `FBXLoader` parses, and the package variant returns `package` with `model.fbx` primary + `textures/`.
6. Size guard: friendly error path (like the OBJ `RangeError`) although 32-bit offsets are practically unreachable from a renderer-held buffer.

**Tests:** integration (above) + registry sync (FBX present, `modes` declared, warning only for animated/camera/light scenes, notice carries skipped-texture and dropped-object lines). Manual: menu opens/closes correctly (and is not clipped by the sidebar); both modes produce files through the real save dialogs; File → Export → both FBX entries work.

---

### USDC-1 — USDC crate container writer

**Objective:** the crate layer emits a valid 0.7.0 crate that the **in-repo vendored `USDCParser`** parses **and that OpenUSD (`usd-core`) opens cleanly** — container round-trip before any USD schema exists.

**Files:**
- Create: `src/renderer/viewer/export/usdc/crate/` → `header.ts` (magic + version + TOC), `tokens.ts`, `paths.ts`, `fields.ts` (ValueRep encoding), `specs.ts`, `lz4.ts` (**stored** LZ4 block + TfFastCompression chunk wrapper), `intcodec.ts` (**stored** integer coding)
- Create: `tests/usdcCrateWriter.test.ts`
- Create: `scripts/validateUsdCore.py` (first version — extended in QAX-1)

**Format notes (implementation contract; the vendored `USDCParser.js` is the readable MIT in-tree spec for the decoder side):**
- `PXR-USDC` magic + version `{0,7,0}`; TOC section list `TOKENS, STRINGS, FIELDS, FIELDSETS, PATHS, SPECS` (+ `TOC`). **Array length fields are u64 at ≥ 0.7** (`USDCParser.js:1577-1583`).
- **Layout rule:** the reader switches layout at `minor < 4` (`USDCParser.js:607, 685, 751, 798`). A 0.7 file must therefore use the ≥0.4 layout for its structural sections — tokens as an LZ4 blob (u64 uncompressed size, u64 compressed size, data), fields as integer-coded token indices + LZ4'd reps, fieldsets integer-coded, paths as three integer-coded arrays (`pathIndices`, `elementTokenIndices`, `jumps`) — but **nothing requires real compression**.
- **Stored encoders (replace the planned ~150-line LZ4 compressor):** LZ4 = TfFastCompression single-chunk wrapper (`0x00`) followed by one *literal-only* LZ4 block (a valid block — the last LZ4 sequence carries no match; the vendored decoder accepts it, and OpenUSD's LZ4 decoder should too — **verified at the gate below, not assumed**). Integers = `commonValue 0`, every 2-bit code `3` (32-bit), values emitted as deltas from the previous value (the decoder accumulates `prevVal += delta`, `USDCParser.js:309`), total size `numInts·4 + ((numInts·2+7)>>3) + 4` (`:254`). Real compression stays an optional later optimisation (size tuning is a non-goal).
- Per-value compression is optional: the reader dispatches on the ValueRep `isCompressed` bit (`USDCParser.js:473, 1573-1610`), so arrays may be written uncompressed. Confirm OpenUSD agrees at the gate below.
- Tokens: deduped string table. Strings: i32 token indexes. Fields: `(tokenIndex, ValueRep)` pairs. Fieldsets: token-index runs + spec types. Paths: the `SdfPath` vector — the fiddly one.
- **Oracles, in order of strictness:** (1) the vendored parser — useful, but lenient (its LZ4 decoder silently stops on a bad offset, `:139-171`; the only in-repo test is a synthetic 0.3.0 empty-root crate), so it can accept output OpenUSD rejects; (2) **OpenUSD via `usd-core`** (`pip install usd-core` in a dev-only venv; Python 3.9–3.14): `pxr.Usd.Stage.Open` + `pxr.UsdUtils.ComplianceChecker`, flatten to `.usda` for diffs. The release gate is output that passes **both**.
- Staging: **build the final ≥0.4 layout from the first commit** — there is no uncompressed 0.3 stage (that layout uses a different, recursive paths encoder you would write only to discard). Stored encoders make that cheap.

**Steps:**
1. `lz4.ts` / `intcodec.ts`: stored encoders; unit-test against a ~30-line **test-only reference decoder** written from the format description (the vendored decoder's helpers are module-private), then via the full parser in step 2.
2. Token/string/field/fieldset/spec sections with byte-level assertions; then full TOC assembly.
3. Paths-section encoder last, TDD via the vendored parser decoding our output (prim + property path vectors, nested prims).
4. **Gate:** a minimal crate (one empty Xform prim at root) → loads through the `tests/usdCrate.test.ts` code path returning a stage with the prim, **and** `scripts/validateUsdCore.py` opens it with `pxr` and the compliance checker is clean. Record the OpenUSD verdict in the test output/changelog — no longer "if installed".

**Tests:** `tests/usdcCrateWriter.test.ts` — per-section byte tests + full-container round-trip through the vendored reader; a script-driven (skipped when the venv is absent) `usd-core` check.

---

### USDC-2 — USDC schema serializer

**Objective:** a THREE scene exports to a crate that re-imports (our loader path) with geometry, hierarchy, transforms, and `UsdPreviewSurface` materials — and that `usd-core` also reads.

**Files:**
- Create: `src/renderer/viewer/export/usdc/sceneSerializer.ts` (prim tree, Mesh/Xform specs, Material + Shader prims, layer metadata)
- Modify: `src/renderer/viewer/export/usdc/USDCExporter.ts`
- Create: `tests/usdcScene.test.ts`

**Steps:**
1. **ValueRep inventory first.** Before writing the serializer, list every value type the schema needs and confirm the vendored composer reads each: likely token, `token[]` (`xformOpOrder`), `matrix4d` (`xformOp:transform`), `Vec2f/Vec3f[]` (`st`, `normals`, `displayColor`), `Vec3f[]`/`double3[]` (`points`, `extent`), `int[]` (`faceVertexCounts`, `faceVertexIndices`), specifier/variability, asset paths (`inputs:file`), SdfPath list-ops (`material:binding`), connection paths (shader inputs), dictionaries (layer data). This is where the schedule risk really sits.
2. Stage metadata: `upAxis = Y`, `metersPerUnit = 1` (meters — consistent with the existing `usd`/`usdz` ASCII path and `USDZExporter.js:211`; Decision 4 as amended 2026-10-09), overridable via options; `defaultPrim`; no timeCodes (no animation).
3. Hierarchy: `Xform` prims with `xformOp:transform` + `xformOpOrder`; `Mesh` prims with `points` (f64), `faceVertexCounts`, `faceVertexIndices`, `normals` (faceVarying), `primvars:st` + interpolation, `primvars:displayColor` for vertex colors, `extent`.
4. Materials: `Material` + `Shader` (UsdPreviewSurface) per three material — `diffuseColor` (+ texture via `UsdUVTexture` → `file` asset path `textures/<name>`), `normal`, `emissive`, `opacity`, roughness/metalness mapping, `st` primvar wiring.
5. Textures: external `textures/` references (package shape); names/bytes via EXP-1 `resolveTexture`; `st` orientation per the EXP-1 contract.
6. Dogfood: the FBX-2 parented-cube scene + `textured-cube.glb` → export → load via the app `usd` loader path (mocked deps, `usdCrate.test.ts` pattern) → assert prim tree, mesh attribute equality, material bindings; then open the same files with `usd-core` and compare the flattened stage (prim tree, `metersPerUnit`, binding targets).

**Tests:** `tests/usdcScene.test.ts` — round-trip asserts above.

---

### USDC-3 — USDC app integration + filter fix

**Objective:** the export panel USDC writes a real crate; the "requires OpenUSD" notice is gone; the `exportFile.ts` filter bug is fixed *and reachable*.

**Files:**
- Modify: `src/renderer/viewer/ModelExporter.ts` — `case 'usdc'` → `exportUsdc(exportRoot)`: a **single-file** `data` result (`model.usdc`) when the scene has no external textures (untextured / vertex-colored — the common case), otherwise a package (`model.usdc` + `textures/`); `case 'usd'` stays on the ASCII path (positioned as the readable interop sibling)
- Modify: `src/main/exportFilters.ts` — `usdc: { name: 'USD Scene (Crate, binary)', extensions: ['usdc'] }` (single-file saves now reach this entry)
- Modify: `src/renderer/viewer/export/registry.ts` — USDC real runner + the same dropped-content warning/notice mechanism as FBX-4 step 4
- Modify: `tests/exporterRegistry.test.ts`, `tests/exportFormats.test.ts`; Create: `tests/usdcExportIntegration.test.ts`

**Steps:**
1. Integration: `exportModel(scene, 'usdc')` → untextured scene returns single-file `data` (magic-byte check `PXR-USDC`); textured scene returns a package with `model.usdc` primary; vendored-parser round-trip inside the test.
2. Filter fix: `exportFormats.test.ts` asserts `fbx` → `.fbx` and `usdc` → `.usdc` with the new label. (`registrationMatrix` does not cover export filters.)
3. Update the `usd` (ASCII) notice copy — no dead "requires OpenUSD" references.

**Tests:** integration + registry + export-filter table; the changelog captures the fixed filter.

---

### NAV-0 — Scene bounds provider (new — review D6; scope is Open question 7)

**Objective:** every asset kind, including Gaussian splats, reports world-space bounds, so `F`/Frame, the 0.3.3 per-load camera limits and Traverse's speed scaling work for the very assets that motivated Traverse.

**Files:**
- Create: `src/renderer/viewer/sceneBounds.ts` — pure: `splatBoundsFromRecords(buffer, stride = 32, …)` → `{ min, max }`
- Modify: `src/renderer/viewer/loaders/splat.ts` (and the PLY-splat path, which converts to the same 32-byte records via `plyToSplatRecords`) — compute bounds at parse time and carry them in `SplatData`
- Modify: `src/renderer/viewer/ViewerApp.ts` — `getSceneBounds(): THREE.Box3 | null` (union of `Box3.setFromObject(model)` and the splat bounds); `fitCameraToModel()` uses it, so the early return at `:494` no longer swallows splats
- Create: `tests/sceneBounds.test.ts`

**Steps:**
1. Scan positions (3 × float32 at record offset 0, stride 32) with a fixed-stride sample of ≤ 200 k splats; per-axis sort; take the 0.5th/99.5th percentile (3DGS captures carry floaters that would blow up a plain min/max); pad 5 %.
2. Transform the data-space box to world space with the **same π-about-X flip** `mountSplatRenderer` applies (`ViewerApp.ts:347-354`) composed with `orientationPivot.matrixWorld` (transform the 8 corners; call `orientationPivot.updateMatrixWorld(true)` first). Define the flip once as a shared constant so the mount and the bounds cannot drift.
3. `fitCameraToModel()` uses `getSceneBounds()`; per-load limits (`computeCameraLimits`) now apply to splats. The provider also feeds NAV-1's handoff fallback distance and NAV-2's base speed.

**Tests:** `tests/sceneBounds.test.ts` — floaters ignored by percentile clipping, stride handling, truncated final record, empty buffer → `null`, corner transform under the π flip. Manual with a real splat: `F` frames it; zoom-out limit scales with the scene.

---

### NAV-1 — Navigation mode seam + viewport Traverse toggle

**Objective:** a square `.ctrl-btn` on the viewport toggles Orbit ↔ Traverse; switching preserves the view (position + direction) losslessly; with Traverse off, orbit behavior is byte-identical to today.

**Files:**
- Create: `src/renderer/viewer/controls/NavigationController.ts` — the seam: `NavigationMode { name; enable(ctx); disable(ctx); update(dt) }`, a `NavigationManager` (owns the active mode; unit-testable with fakes) and `CameraHandoff` pure helpers
- Create: `src/renderer/viewer/controls/traverseController.ts` — minimal but working fly (RMB-look + WASD + E/Q); the full UE binding set lands in NAV-2
- Modify: `src/renderer/viewer/ViewerApp.ts` — mode state, `setNavigationMode(mode)`; **the rAF site `:848-849` becomes `navigation.update(dt)` and Orbit's `update` is the only caller of `controls.update()`**; handoff on switch; `fitCameraToModel`/`resetCamera` route through the active mode
- Modify: `src/renderer/index.html` — new `#ctrl-traverse` `.ctrl-btn` in `#viewport-controls` (icon consistent with the existing glyph set); Traverse section in the Help modal (`:341-359`)
- Modify: `src/renderer/main.ts` — wire the button (`active` class + `viewer.setNavigationMode(...)`), status-line text; `#ctrl-rotate` disabled while Traverse is active
- Modify: `src/renderer/styles/app.css` — active state styling (mirror `#ctrl-rotate`) and its disabled state
- Create: `tests/cameraHandoff.test.ts`, `tests/navigationManager.test.ts`

**Steps:**
1. TDD `CameraHandoff` (pure, plain numbers like `fit.ts`): `orbitToTraverse(position, target, up)` → `{ position, yaw, pitch }` with the view direction preserved; `traverseToOrbit(position, forward, limits, bounds?)` → orbit target at the **closest approach of the view ray to the bounds centre** (clamped to `[minDistance, maxDistance]` from the camera), falling back to `position + forward·d` (d = last orbit distance when finite, else the fit distance from the bounding sphere) — "last distance" alone can leave the pivot in empty space after flying away. Pitch clamps to ±89.9°.
2. **Arbitration (review D1).** `controls.enabled = false` alone does **not** release the camera: OrbitControls' `update()` ignores `enabled` and would keep re-seating the camera on the stale target (and clamping its distance to `[minDistance, maxDistance]`). So: `NavigationManager.update(dt)` calls `controls.update()` only while Orbit is active; on a switch it first flushes damping (`enableDamping = false; controls.update(); enableDamping = true`) so `_sphericalDelta/_panOffset` do not replay on return; `controls.enabled` is still toggled so handlers stop. `autoRotate` only advances inside `update()`, hence the disabled `#ctrl-rotate` in Traverse. Handoff runs on every switch. Mode is session-internal — no persistence (YAGNI).
3. Traverse minimal fly. **Pointer:** `pointerdown`/`pointermove`/`pointerup` on the canvas with `setPointerCapture`; `contextmenu` and a non-passive `wheel` are `preventDefault`ed **only while Traverse is active**. **Keyboard (review D2):** one capture-phase `window` keydown/keyup handler tracks movement keys by `KeyboardEvent.code` (`KeyW/A/S/D/E/Q` — layout-independent; Shift changes `e.key` case) and **consumes them** (`preventDefault` + `stopImmediatePropagation`) *only while a mouse button is held in Traverse* — UE's own rule (the same keys are tool hotkeys without a button) — so `W` (wireframe), `A` (axes), `R`/`F`/`G` and the View → Reset Camera accelerator (`menu.ts:47`) never fire mid-flight; with no button held keys pass through untouched. Keys are ignored while focus is in `input`/`select`/`textarea` (the sidebar is full of selects). All held keys/buttons are cleared on `blur`, `visibilitychange`, `pointercancel` and mode exit. (Optional hardening while here: the global handler at `main.ts:640` lacks the same focus guard.) The wheel binding lands in NAV-2.
4. Button: square in `#viewport-controls`, `active`-class toggle + status-line text (`Traverse (UE)` / `Orbit`); enabled with or without an asset (navigation works on the empty scene, consistent with orbit today).
5. Regression pins: with Traverse off, OrbitControls settings unchanged, `autoRotate` still works, grid/screenshot unaffected — and **in Traverse, a frame with no input leaves the camera pose unchanged** — these stay green through NAV-2/3.

**Tests:** `tests/cameraHandoff.test.ts` — pitch clamp, direction preservation, closest-approach pivot, distance fallback. `tests/navigationManager.test.ts` — with fake controls: Traverse never calls `controls.update()`; switching back reproduces the pre-switch pose; damping flushed. Manual: toggle flips modes with no view jump; orbit behaves exactly as before; `F` frames in both modes; **RMB+W/A do not toggle wireframe/axes**; alt-tab mid-flight leaves no stuck key.

---

### NAV-2 — Full UE-style traverse binding set

**Objective:** the fly camera matches the Unreal Editor viewport contract below — **verified against UE 5.8.2 engine source on 2026-10-09** (Open question 1 resolved; key chords identical in 5.6–5.8).

**Files:**
- Create: `src/renderer/viewer/controls/traverseMath.ts` (pure: move vectors, speed model, look deltas — plain numbers, no DOM)
- Modify: `src/renderer/viewer/controls/traverseController.ts` — full bindings
- Create: `tests/traverseMath.test.ts`

**Binding contract (UE 5.8.2, default preferences; paths under `…\UE_5.8\Engine\Source\Editor\UnrealEd\Private\`):**

| Input | Action | Source |
|---|---|---|
| RMB drag | Look: yaw += Δx · 0.2°, pitch += Δy · 0.2° (pitch ±90°), applied directly — **no smoothing** | `EditorViewportClient.cpp:5627-5637`, `Settings/SettingsClasses.cpp:985` |
| `W` `S` `A` `D` — **only while LMB, MMB or RMB is held, and no Alt/Ctrl/Shift/Cmd** | Forward / backward / strafe, view-relative (includes pitch) | `:2134-2146` (default `WASD_RMBOnly`, `Engine/Config/BaseEditorPerProjectUserSettings.ini:339`) |
| `E` / `Q` (same gating) | **World** up / down | `:7575-7576` |
| Wheel, a mouse button held | Fly speed **×1.1 / ×0.9**, clamped | `:4473-4490` |
| Wheel, no button | **Dolly** along the view direction | `:4444-4471` |
| LMB drag | **Planar** move along the heading (Δy) **+ yaw** (Δx) — not along pitch | `:5599-5607` |
| MMB drag; LMB+RMB drag | Pan (camera-relative; LMB+RMB pans with world-vertical) | `:5608-5626` |
| Alt + LMB / Alt + RMB / Alt + MMB | Orbit / dolly / pan about the focus point | `Experimental/EditorInteractiveToolsFramework/Private/ViewportInteractions/` (`ViewportOrbitInteraction.cpp:18-21`, `ViewportDollyInteraction.cpp:15-17`, `ViewportPanInteraction.cpp:22-23`) |
| `F` | Frame model (routes to the existing `fitCameraToModel`) | `EditorViewportCommands.cpp:205` |

> **Erratum (0.4.1, 2026-10-10):** every Δy in this table is in **UE's mouse-Y convention, which is up-positive** (`SceneViewport.cpp:931`: `MouseDelta.Y -= CursorDelta.Y`). Browser `movementY` is down-positive, so in our code `pitch += Δy` is `pitch −= dy`, LMB moves forward on drag **up**, pans move the camera **with** the mouse, Alt+LMB orbits the camera with the mouse (opposite yaw sense to look), Alt+RMB zooms in on drag right/down, and Alt+MMB pans camera-relative. 0.4.0 took the table literally and also never applied the pose to the camera — see `plannedUpdates/0.4.1/changelog.md`.

Notes: there is **no Shift boost in 5.7/5.8** (5.6 had ×2 behind the "experimental navigation" pref; removed in 5.7) and with Shift held UE's fly keys stop — an app-level boost is Open question 6. `E/C` in the previous draft was wrong: `C`/`Z` are FOV zoom and `R`/`F` camera-local vertical, all deferred (non-goals). 5.8 adds a second implementation of navigation (the interactive-tools `ViewportInteractions` path, used with the new gizmo); its defaults match the above.

**Motion model (starting values, one `TRAVERSE_CONFIG`):**
- Translation is a damped velocity, as in UE (`CameraController.cpp:238-253`): `v += wish · terminal · D · dt`, then `v −= v · min(0.75, D · dt)` with `D = 10 /s` → ≈ 0.1 s ease-in/out, steady state = `terminal`. `terminal = speedMultiplier · baseSpeed`, `speedMultiplier` starts at 1 and moves ×1.1/×0.9 per wheel notch (clamped), **`baseSpeed` is scene-relative** — `boundsRadius / 2` per second as a starting point (NAV-0 provides the radius; tune in the feel pass). UE's own speeds are cm-based; our scenes have no unit.
- Mouse-look: 0.2°/px, no smoothing (UE `bUsePhysicsBasedRotation = false`). Clamp `dt` against frame spikes.

**Steps:**
1. `traverseMath.ts` TDD: `moveVector(keys, yaw, pitch)` (W/S/A/D view-relative, E/Q world-vertical), `stepVelocity(v, wish, terminal, dt)` (damped model), `applySpeed(multiplier, wheelDelta)` (×1.1/×0.9, clamped), `lookDelta(dx, dy, sensitivity)` with pitch clamp, `planarMove(dy, yaw)` + yaw for LMB, `pan(...)`, `dollyStep(...)`.
2. Controller wiring: the keyboard handling from NAV-1 step 3 gains the full gating (any of LMB/MMB/RMB held, no modifiers); window-blur clears all held input (alt-tab must not leave movement stuck); one pointer state machine for RMB look / LMB move+yaw / MMB & LMB+RMB pan / Alt-orbit-dolly-pan about a focus point (`traverseToOrbit` pivot rule). **Transient pointer lock** while a look/drag button is held (`requestPointerLock({ unadjustedMovement: true })` where supported, fallback `setPointerCapture`; released on button-up, Escape, blur) — without it `movementX/Y` stalls at the screen edge, whereas UE uses an unbounded cursor.
3. `F`: already a global shortcut (`main.ts:660-663`); in Traverse with an asset loaded it triggers `fitCameraToModel()` through the active mode (same as the toolbar Frame tool) — make sure it fires once, not twice.
4. Feel pass: tune `baseSpeed`, damping and sensitivity; all constants in one `TRAVERSE_CONFIG` object.
5. Speed HUD: brief on-screen speed hint on wheel change (reuse `#viewport-info` or status line — matches UE's on-screen speed display); no modal.

**Tests:** `tests/traverseMath.test.ts` — pure-math asserts (move vectors under yaw/pitch, damped velocity converges to `terminal` and stays stable under a `dt` spike, wheel steps monotonic + clamped, planar move ignores pitch, pitch clamp). Controller glue stays thin. Manual matrix: every row of the binding table + alt-tab stick-check + `F` in both modes + `W`/`A` non-collision.

---

### NAV-3 — Opt-in gamepad navigation + settings window

**Objective:** with the setting off, the app never touches the Gamepad API (phantom-HID safety, owner's explicit requirement); with it on, a connected pad auto-switches to Traverse and drives the fly camera.

**Files:**
- Create: `src/renderer/viewer/controls/gamepadController.ts` (polling + mapping; mapping functions pure and testable)
- Modify: `src/renderer/viewer/ViewerApp.ts` — poll in the existing rAF loop (the `navigation.update(dt)` site from NAV-1) **only when enabled**
- Create: `src/renderer/app/state/settingsStore.ts` — tiny versioned `localStorage` wrapper (`assetviewer.settings.v1`, try/catch, defaults) — the app's first persisted setting
- Modify: `src/renderer/app/state/viewerState.ts` (corrected path) — in-memory `gamepadEnabled` + `updateGamepadEnabled` following the existing setter pattern; `main.ts` hydrates it from the store at startup and writes through on change
- Modify: `src/renderer/main.ts`, `src/renderer/index.html`, `src/renderer/styles/app.css` — restructure the 0.3.3 gear modal (`openAbout` → `openSettings(section?)`; `#about-overlay` markup) into **Settings** with sections **Navigation / File associations / About**; the association **Apply** button moves inside its section; the Navigation toggle applies immediately with a live status line. Gear opens at the top; Help → About (`main:show-about`) opens the same modal scrolled to About.
- Create: `tests/gamepadMapping.test.ts`, `tests/settingsStore.test.ts` (pure, injected storage)

**Steps:**
1. **Opt-in gate is structural:** no `gamepadconnected` listener and no `navigator.getGamepads()` polling exist until the setting is on (the code path is unreachable when off — pinned by test). Toggling on registers listeners **and polls `getGamepads()` once** (the event may never fire for a pad Chromium already activated); toggling off detaches and, if the pad was driving, hands back to orbit with the standard handoff.
2. Mapping (W3C Standard Gamepad indices) — **UE-derived proposal, owner pass pending (Open question 2).** UE's own editor-viewport gamepad scheme (`EditorViewportClient.cpp:1839-1932`) is: left stick move, right stick look, **triggers for vertical (LT down / RT up, analog)**, D-pad ↑/↓ move-speed, D-pad ←/→ look-speed, LB/RB FOV. Ours:

   | Control | Index | Action |
   |---|---|---|
   | Left stick | `axes[0]`, `axes[1]` (web up = −1; invert Y) | Fly: strafe / forward-back, view-relative; magnitude scales speed |
   | Right stick | `axes[2]`, `axes[3]` | Look (Invert-Y setting in Settings) |
   | RT / LT | `buttons[7].value` / `buttons[6].value` | World up / down (analog) |
   | D-pad ↑ ↓ | `buttons[12]`, `[13]` | Fly-speed multiplier (same ×1.1/×0.9 step as the wheel) |
   | D-pad ← → | `buttons[14]`, `[15]` | Look sensitivity |
   | A | `buttons[0]` | Frame model (app addition — UE has none) |
   | LB / RB | `buttons[4]`, `[5]` | FOV — unbound until the app exposes FOV |

   Radial deadzone 0.2 with rescale (UE's value; better than UE's per-axis); linear after the rescale — add a response curve only if it feels better, the damped velocity already eases. Stick magnitude scales fly speed.
3. **Auto-switch (owner requirement):** while enabled, a pad is *activated* by a button press or an axis beyond 0.5 held ≥ 100 ms (not "first non-zero input" — noisy axes qualify) → `setNavigationMode('traverse')` + one status toast (`Gamepad connected — Traverse navigation`). Disconnect → keep Traverse (keyboard still works), no mode thrash.
4. Polling hygiene: `navigator.getGamepads()` returns `null` slots and stale entries — filter both (`connected === true`); accept only `mapping === 'standard'` (`Gamepad.mapping` is `"standard"` or the empty string `""`, **never `null`**; non-standard pads are exactly the phantom population) with a one-time notice for the rest; deadzone applied in the pure mapping functions; sample at rAF. Chromium withholds a pad from the page until the user first presses a button or moves it (MDN/W3C text), which already filters inert phantom devices but not noisy ones.
5. Settings UI: "Navigation" section — toggle + one-line explainer ("Some accessories (dongles, tablets, headsets) identify as gamepads. Navigation stays off until you enable it here.") + live status line (connected device name via `Gamepad.id`) + Invert-Y.

**Tests:** `tests/gamepadMapping.test.ts` — radial deadzone (not per-axis), mapping table, `mapping !== 'standard'` rejection, null/stale-slot filter, activation rule. `tests/settingsStore.test.ts` — defaults, versioning, throwing storage. Manual: setting **off** → plug a pad, confirm zero navigation input and no listeners attached (DevTools); setting **on** → auto-switch toast, fly/look/vertical/speed, disconnect + reconnect, setting persists across restart (installed and portable); **phantom-device drill** — a non-pad HID device that enumerates as a gamepad must produce no input.

---

### QAX-1 — Round-trip & DCC validation matrix

**Objective:** automated in-process round-trips for everything; a headless DCC/OpenUSD matrix recorded in the changelog Verification section (house pattern from OBJ-3 / Rhino certification). The first versions of the external checks already ran at the FBX-1/FBX-2/USDC-1 gates; QAX-1 runs the full matrix on the finished exporters.

**Prerequisites (this machine, checked 2026-10-09):** Maya 2023 `mayapy` ✅; Blender **4.4 and 4.5** ✅ — **Blender 5.x is not installed** (needed for Decision 5's 5.x leg); `usdcat`/`pxr` ❌ → `py -3.12 -m venv .venv-usd` then `pip install usd-core`. All dev-only, never bundled.

**Files:**
- Create: `tests/exportRoundTrip.test.ts` — matrix: {plain cube, parented hierarchy, textured-cube.glb, uv-orientation-cube.glb, multi-material scene, vertex-colored mesh, point-cloud PLY source} x {fbx, usdc}: export → import through the app real loader path → structural asserts.
- Extend: `scripts/validateFbxMaya.py` — **headless** mayapy (Maya 2023): load the FBX plugin, import the file, assert node/shader/texture counts, report the imported unit/scale, exit non-zero on failure.
- Extend: `scripts/validateFbxBlender.py`, create `scripts/validateUsdBlender.py` — headless Blender checks (`blender -b <file> --python <script>`), parameterized to run on **both 4.x and 5.x** installs (version-tolerant API usage, assert + exit code); pixel-sample at a marked UV for the orientation check.
- Extend: `scripts/validateUsdCore.py` — `pxr`: open, `ComplianceChecker`, flatten to `.usda`, assert declared `metersPerUnit`/`upAxis`/prim tree/binding targets.
- Create: `plannedUpdates/0.4.0/changelog.md` (does not exist yet) — seeded Verification tables.

**Manual/headless matrix (owner decision 2026-10-09: Maya 2023, Blender 4.x + 5.x, headless-checked; attach results to changelog):**

| Artifact | Checker | Check |
|---|---|---|
| `model.fbx` | **Maya 2023** via mayapy (headless) | imports clean; geometry, hierarchy, shaders + textures bind; **observed unit/scale recorded** (Decision 4 as amended: numbers must arrive unchanged; Maya interprets 1 unit = 1 cm) |
| `model.fbx` | **Blender 4.x** (headless; 4.4/4.5 here) | same; asymmetric-UV pixel sample correct |
| `model.fbx` | **Blender 5.x** (headless; install first) | same |
| `model.usdc` | **`usd-core`** (`pxr`, automated) | stage opens; compliance clean; flattened stage matches expected prims/units/bindings |
| `model.usdc` | **Blender 4.x / 5.x** USD importer (headless) | geometry + materials; asymmetric-UV pixel sample correct |
| `model.usdc` | usdview (manual, if installed) | visual check |
| Both | Re-import in AssetViewer | all exported files reload correctly (dogfood) |
| Vertex-colored mesh | export panel + both DCCs | colors survive (or the dropped-content notice appears) |
| Animated/splat/point-cloud source | export panel | FBX/USDC buttons disabled or warned — never silent |

---

### REL-10 — Release

1. `package.json` → 0.4.0.
2. Roadmap note in `plannedUpdates/3d-viewer-format-support-roadmap.md` (the Phase 2.75 / 2.8 sections drafted with this plan — mark shipped; reconcile with any open-question outcomes).
3. Full gate: `npm test`, `npm run typecheck`, **`npm run typecheck:addons`**, `npm run build:portable`, `npm run build:nsis`.
4. Smoke the release exe: FBX + USDC export through the real save dialogs (both FBX texture modes, plus File → Export entries; single-file and package USDC); re-open exports by double-click; Traverse toggle + fly keys + gamepad auto-switch (setting on) + confirm zero gamepad input with the setting off; Frame on a splat.
5. Finalize `plannedUpdates/0.4.0/changelog.md` Verification with the QAX-1 results.

---

## Extraction path (after 0.4.0 — owner decision, not this release)

Because of the EXP-0 import boundary, either artifact is a mechanical copy. Evidence gathered in the 2026-10-09 review:
- **Standalone npm package first** (`@assetviewer/fbx-exporter`, `@assetviewer/usdc-writer`): `three` as a **peerDependency** (a second bundled copy breaks `instanceof`; the addons already avoid it), `fflate` as a dependency, JS + `.d.ts` output. three.js has no written exporter/addon policy (its CONTRIBUTING covers examples only), and maintainers have historically preferred that addon authors publish their own packages. `three-stdlib` mirrors upstream; it is not an upstreaming route.
- **Upstream three.js PR — USDC writer only, later.** USD is moving upstream now (the USDC loader, PR #32704, was authored by the maintainer and merged for r183; r185 added `USDZExporter` animation/MIME work), so a USDC writer (a binary mode for `USDZExporter`, or a `USDCExporter`) has a plausible path. An FBX exporter does not: maintainers have said there are no plans for one (glTF preferred). Open an upstream discussion before writing a PR.

---

## Decisions (owner, 2026-10-09)

1. **Version 0.4.0** confirmed — 0.3.3 has since shipped (status corrected by the 2026-10-09 review); Phase 3 streaming items remain unbundled candidates.
2. **FBX binary 7400** confirmed — no ASCII FBX path.
3. **FBX textures: build both modes; the user chooses per export** via a small left-click context menu on the FBX export button (embedded single-file vs `model.fbx + textures/` package). Spec: FBX-4 step 2 (the native menu mirrors the two choices — FBX-4 step 3).
4. **Units (amended 2026-10-09 — resolves Open question 5):** geometry numbers are **always passthrough** (viewport-identical; our exporters never scale). The declared unit follows each format's ecosystem convention: **meter-declared formats** — GLB (meters by spec) and USD/USDC/USDZ (`metersPerUnit = 1`, matching `USDZExporter.js:211` and the existing ASCII path) — and **cm-convention formats** — FBX (`UnitScaleFactor = 1.0`) and OBJ (unitless; documented via an MTL comment) — which follow the Maya rule *1 unit = 1 cm*, kept deliberately by the owner. So a 1.0-unit asset reads as 1 cm in Maya/Blender/OBJ consumers and 1 m in glTF/USD consumers; rescaling is the user's business downstream, and QAX-1 records the observed Maya conversion rather than asserting real-size equality across the two families.
5. **Validation DCCs: Maya 2023 + Blender 4.x and 5.x, checked headless** (mayapy / `blender -b`) — scripts under `scripts/`, dev-only, results recorded in the changelog. (Blender 5.x and `usd-core` still need installing — QAX-1 prerequisites.)
6. **`usd` (ASCII) export stays** — users will evaluate both USD paths over time; no deprecation.
7. **Traverse navigation is in 0.4.0** — a recurring 3DGS-era user request for large scenes; square viewport toggle button; the fly camera mimics the Unreal Editor viewport scheme **exactly** (UE default bindings, now verified against UE 5.8.2 engine source — NAV-2).
8. **Gamepad navigation is opt-in via the settings window** — when enabled, a connected pad auto-switches to Traverse. The opt-in exists so systems with phantom HID devices (dongles, tablets, headsets that enumerate as gamepads) can never have their viewport hijacked.

**Deferred decisions:** addon extraction (upstream PR vs standalone npm package) — see Extraction path; revisit after 0.4.0 ships.

## Open questions

1. **UE 5.8 binding verification — resolved by the 2026-10-09 review.** NAV-2's table is taken from UE 5.8.2 engine source and the owner's 5.8 config (no navigation overrides). Answers: **E up / Q down** (`C`/`Z` are FOV); **no Shift boost**; wheel speed step **×1.1 / ×0.9**; plain wheel dollies; LMB drag is planar move + yaw. An in-editor eyeball before NAV-2 is called done is optional.
2. **Gamepad mapping** — NAV-3 now proposes UE's own editor scheme (triggers for vertical, D-pad speed/look) plus `A` = frame; still needs an owner pass. Default: as tabled in NAV-3.
3. **Settings placement** — Default: the same modal, restructured as **Settings** (Navigation / File associations / About) — one window, instant-apply Navigation toggle, association Apply inside its section. Pending owner call.
4. **Auto-enable Traverse for large assets** — Default: always start in Orbit (predictable; LMB changes meaning in Traverse), plus a non-modal hint when a splat/point cloud loads; revisit only after NAV-0 lands. Pending owner call.
5. **Units declaration — resolved by the owner (2026-10-09), amending Decision 4.** Meters are declared in the USD family (`metersPerUnit = 1`, consistent with the ASCII path and `USDZExporter.js:211`); **FBX and OBJ keep the Maya rule *1 unit = 1 cm*** (`UnitScaleFactor = 1.0`; OBJ documented via an MTL comment) — the owner is aware glTF-sourced assets read ~100× small in cm-convention DCCs and accepts that deliberately (rescaling is the user's business). FBX-2 step 2 and USDC-2 step 2 implement this; QAX-1 records the observed Maya conversion instead of asserting real-size equality.
6. **Shift boost** — UE 5.8.2 has none (and UE's fly keys stop while Shift is held). Default: **no boost in 0.4.0** (stay UE-exact). If wanted as a documented, non-UE extension: Shift (and left-stick click on a pad) = ×N while flying, N tuned in the feel pass.
7. **NAV-0 in 0.4.0?** Default: yes — Traverse speed scaling, `F` and the 0.3.3 camera limits all need bounds, splats are the motivating asset, and it also fixes splat framing in Orbit. If deferred: splats keep today's behaviour (no Frame, startup limits) and NAV-2 uses a fixed fallback base speed for them.

## Risks & tradeoffs

- **FBX is semi-proprietary and publicly underspecified.** The container is well documented by the community, but corner cases (footer bytes, `Definitions` quirks, name mangling) surface only against real readers. Mitigation: the FBX-1 gate makes the three loader the first oracle and a real DCC (headless Blender, then Maya at FBX-2) the second — scene complexity is never stacked on an unproven container; the repo's `RotationTest.fbx` is the structural and footer golden; QAX-1 runs the full matrix before release.
- **License hygiene is existential for the addon story.** The Blender exporter (GPL) and Autodesk SDK docs must not leak in as code. Rule: write from format documentation and MIT sources only (three `FBXLoader`, the vendored `USDCParser`, data read from the repo fixture); the boundary test + header provenance keep this auditable.
- **USDC paths and ValueRep encodings are the fiddliest parts** of the release. Mitigated by building the final layout from day one, the in-repo MIT parser as a byte-level cross-check, and `usd-core` as the strict oracle; the ValueRep inventory (USDC-2 step 1) is where the schedule risk really sits.
- **Compression risk is designed out, not tested in.** Stored (literal-only) LZ4 and 32-bit integer coding are valid by construction, so there is no compressor to get wrong. (The previous plan's claim that a wrong compressor "fails loudly" does not hold for the vendored reader — its decoder silently stops on a bad offset — which is why `usd-core` is the gate.)
- **PBR-to-Phong lossiness in FBX** (metallic/roughness approximated): documented in-code and via the registry warning pattern; GLB/USDZ/USDC remain the lossless PBR paths. This is a format limitation, not an implementation gap.
- **Scope gravity toward animation/skinning** — the single biggest schedule risk for FBX. Hard non-goal; the warning notice is the honest boundary.
- **2 GB practical ceiling** for FBX 7.4 32-bit offsets — unreachable from a renderer-held `Uint8Array` in practice; guarded with a friendly error regardless. Memory is the nearer limit: `ByVertice` mapping (FBX-2 step 3) avoids a ≈5× expansion at the 12 M-triangle budget.
- **Texture orientation is an interop, not correctness, risk** — an export can "bind" in every DCC and still be vertically mirrored. EXP-1's asymmetric-UV fixture + QAX-1 pixel sampling are the mitigations. (Units were resolved 2026-10-09: meter-declared USD/GLB vs cm-convention FBX/OBJ is now a deliberate, documented divergence — the owner accepted the ~100× read in cm-convention DCCs, and QAX-1 records the observed Maya conversion instead of asserting real-size equality.)
- **The typecheck gate is blind to the renderer.** `npm run typecheck` checks only `src/main` + `src/preload`; EXP-0's `typecheck:addons` closes the gap for the new code (the 15 pre-existing renderer errors are a separate cleanup).
- **Input arbitration is the riskiest part of NAV.** OrbitControls owns the canvas today and its `update()` ignores `enabled`; a botched handoff breaks zoom/rotate for every asset type, and unguarded WASD fires the live wireframe/axes shortcuts. Mitigation: NAV-1 proves the seam with a minimal fly (Orbit-only `controls.update()`, damping flush, key consumption gated on mouse state) before NAV-2 stacks the full binding set; the NAV-1 regression pins (orbit identical when off, `autoRotate`, grid/screenshot, no pose change in an idle Traverse frame) stay green throughout.
- **Splats have no bounds today** — Traverse speed scaling, `F` and the camera limits all need them; NAV-0 (Open question 7) is the fix, and without it splats degrade to a documented fixed-speed fallback.
- **"Exactly UE 5.8" is a moving target** — and the drift is already real: UE 5.6 had a Shift ×2 boost and stepped speed scales, both gone in 5.7. Bindings are verified against 5.8.2 source; the keymap lives in one table (NAV-2), so retargeting is a data change, not a refactor.
- **Stuck-key edge cases** (alt-tab mid-WASD, focus loss mid-RMB): window-blur clears all held input; without this the camera drifts forever. Pinned in NAV-1 step 3 / NAV-2 step 2.
- **Phantom gamepads** (2.4GHz dongles, tablets, some headsets enumerate as HID pads): structurally mitigated — the Gamepad API is never touched before the settings opt-in; only `mapping === 'standard'` pads are accepted; auto-switch needs a button press or sustained axis input; NAV-3's manual drill verifies with a real phantom device.

---

## Revision history

- **2026-10-09 (initial):** plan drafted; owner decisions 1–8 locked.
- **2026-10-09 (review pass — see [`plan-review.md`](plan-review.md)):** landmarks re-verified post-0.3.3 (stale/wrong ones fixed: `viewerState.ts` path, "0.3.3 in flight", the non-existent "0.3.2 compressed-texture handling", `ExportFormat` ×3, `index.html` range, CAM-1 note, `registrationMatrix` claim); **EXP-0** extended (`typecheck:addons`, preload/`exportFilters.ts`, stricter boundary test); **EXP-1** added (texture collection v2 + orientation contract); **FBX-1** zlib not deflate + golden skeleton/footer + early Blender smoke; **FBX-2** `ByVertice`, vertex colors, full skeleton, DCC gate; **FBX-3** DOM-shim test strategy, addon-local shininess; **FBX-4** native-menu path, fixed popover, dropped-content warnings; **USDC-1** stored encoders, no 0.3 stage, `usd-core` gate, honest oracle notes; **USDC-2** ValueRep inventory, `displayColor`; **USDC-3** single-file `.usdc`, reachable filter; **NAV-0** added (scene bounds); **NAV-1** Orbit-only `controls.update()`, key-consumption gating, closest-approach pivot; **NAV-2** table replaced with the UE 5.8.2 contract + motion model, transient pointer lock; **NAV-3** UE-derived gamepad mapping, `mapping === 'standard'`, settings store + restructured Settings modal; **QAX-1/REL-10** prerequisites, early-gate scripts, extra gate; Extraction path, Open questions 1–7 and Risks updated. **Decisions:** substance unchanged — 1, 3, 4, 5 and 7 carry status annotations only (shipped 0.3.3, native-menu mirror, units re-confirmation flag, tooling prerequisites, UE verification done); 2, 6 and 8 are untouched; the numbers in Decision 4 are exactly as locked. Pre-edit copies of this file and the roadmap were saved outside the repo (session scratchpad) because the tree is not under version control.
- **2026-10-09 (units resolved — Decision 4 amended):** Open question 5 answered by the owner — **meters declared in the USD family** (`metersPerUnit = 1`, matching the ASCII path and `USDZExporter`), **FBX/OBJ keep the Maya rule 1 unit = 1 cm** (`UnitScaleFactor = 1.0`; OBJ documented via an MTL comment) — the ~100× read of glTF-sourced assets in cm-convention DCCs is accepted deliberately. FBX-2/USDC-2 re-confirmation flags removed; EXP-1 gains the MTL units comment (step 6); QAX-1 Maya row reworded to record observed conversion, not assert equality; risks updated. Same day, the last QAX-1 tooling prerequisite was closed: Blender 5.2.2 LTS confirmed installed, and `.venv-usd` (Python 3.12, `usd-core` 0.26.8) created. Remaining open questions (2, 3, 4, 6, 7) all have safe defaults and do not block EXP-0/FBX-1/USDC-1/NAV-0..1.
