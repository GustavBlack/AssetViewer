# AssetViewer 0.2.0 — Compatibility Upgrade Implementation Plan

> **For Hermes:** execute this plan milestone-by-milestone (subagent-driven-development or direct execution per milestone), verifying with `npm run typecheck`, `node --test`, and the packaged-app CDP runtime checks described in M7.

**Goal:** Make AssetViewer representation-aware and dramatically broaden format compatibility — 5 new import formats, 2 new export formats, complete glTF decoder support (Draco ✓ / Meshopt / KTX2-BasisU), and a capability-gated export UX — on top of an asset-representation architecture that future phases (splats, point clouds, CAD/BIM) slot into.

**Architecture:** Introduce an asset-representation model (`AssetKind` / `AssetCapabilities` / `LoadedAsset`), refactor the hard-coded `loadModel()` extension if/else into a **loader registry**, and replace the hard-coded export switch with an **exporter registry** (`accepts` / `warning` / `run`) that drives the export panel (disabled states + lossy warnings). PLY files are classified by header sniffing into mesh / point-cloud / (detected-but-unsupported) splat.

**Tech Stack:** Three.js 0.170 addons (STLLoader/Exporter, PLYLoader/Exporter, 3MFLoader, ColladaLoader, TDSLoader, KTX2Loader, MeshoptDecoder), Vite public/ for WASM assets, Electron custom protocols (already fixed in 0.1.2), Node's built-in `node:test` for unit tests, CDP-driven runtime QA.

---

## Scope decision (what 0.2.0 is)

From the roadmap (`3d-viewer-format-support-roadmap.md`), 0.2.0 delivers **Phase 1 + the foundation**:

| Roadmap phase | 0.2.0 status |
|---|---|
| Asset representation model (design rule) | ✅ IN — foundation of the release |
| Capability-gated export registry | ✅ IN — foundation of the release |
| PLY header classification (mesh / points / splat-detect) | ✅ IN |
| STL import/export | ✅ IN |
| Standard PLY import/export (incl. point-cloud kind) | ✅ IN |
| 3MF import | ✅ IN |
| DAE (Collada) import, best-effort | ✅ IN |
| 3DS import, best-effort | ✅ IN |
| glTF completeness: Draco (done) + Meshopt + KTX2/BasisU | ✅ IN |
| Rhino 3DM (WASM), Gaussian splats, LAS/LAZ/E57 streaming, STEP/IGES/IFC, DXF/VRML/VTK/OFF/AMF | ⏭️ **0.3.0+** — distinct rendering/infra tiers; bundling them would jeopardize a shippable release |

**Versioning:** `package.json` → `0.2.0`. New artifacts `AssetViewer 0.2.0.exe` (portable + NSIS). `appId` unchanged.

---

## Current context (verified facts)

- Loaders/exporters already installed with `three@0.170` (no new npm deps):
  `examples/jsm/loaders/{STLLoader,PLYLoader,3MFLoader,ColladaLoader,TDSLoader,KTX2Loader}.js`,
  `examples/jsm/exporters/{STLExporter,PLYExporter}.js`, `examples/jsm/libs/meshopt_decoder.module.js`,
  `examples/jsm/libs/basis/{basis_transcoder.js,basis_transcoder.wasm}`, `examples/jsm/libs/fflate.module.js`.
- `src/main/fileOpen.ts` — `SUPPORTED_MODEL_EXTENSIONS` (8 exts) + dialog filters need the 5 new exts.
- `src/renderer/main.ts` — renderer `SUPPORTED_EXTENSIONS` list + drag-drop allowlist need the new exts.
- `src/renderer/viewer/ViewerApp.ts` (~870 lines) — `loadModel()` has an extension if/else (glb/gltf/fbx/obj/usd-*); `computeStats()` is mesh-only. This is the file to refactor; extract loaders into `viewer/loaders/`.
- `src/renderer/viewer/ModelExporter.ts` — export switch (glb/obj/fbx/usd/usdc/usdz) → becomes exporter registry.
- `public/` currently ships only `draco/` + `env/`. Need `public/basis/` (+ verify meshopt needs no wasm).
- Custom protocols (`assetviewer://`, `model://`) were fixed in 0.1.2 via `protocol.handle` + `net.fetch` — WASM/binary serving already works.
- **Known tech debt to fix first:** duplicate `Window.electronAPI` global declarations in `main.ts` and `ViewerApp.ts` (~25 pre-existing renderer type errors). Must be resolved before adding 5 loaders.

---

## Milestones

### M0 — Housekeeping (do first, small)

**Objective:** Clean type debt so the growing renderer stays type-safe; add a test runner.

**Files:**
- Create: `src/renderer/types.d.ts` — single source of truth for `Window.electronAPI` (mirror `src/preload/index.ts` API).
- Modify: `src/renderer/main.ts`, `src/renderer/viewer/ViewerApp.ts` — delete local `declare global` blocks.
- Modify: `package.json` — add `"test": "node --test tests/"`; bump version to `0.2.0`.

**Steps:**
1. Create `types.d.ts` with the full preload API interface; `/// <reference>` or include via tsconfig (`include` already covers `src/**/*.d.ts`).
2. Remove both duplicate `declare global` blocks.
3. Run `npx tsc --noEmit -p tsconfig.json` — expect **0 errors** in `src/renderer/**` (was ~25).
4. Create `tests/` with a placeholder `node --test` file to validate the runner.

**Verify:** `npm test` (0 tests, runner works); `npx tsc --noEmit -p tsconfig.json` clean.

---

### M1 — Asset representation foundation

**Objective:** Introduce the roadmap's representation-aware model and refactor loading into a registry.

**Files:**
- Create: `src/renderer/app/assets/assetModel.ts` — `AssetKind`, `AssetCapabilities`, `LoadedAsset`, `buildCapabilities()` helper (mirrors roadmap types; `sourceFormat`, `hasFaces/hasVertexColors/hasMaterials/hasTextures/hasUVs/hasNormals/hasAnimation/hasCamerasOrLights`, `isGaussianSplat`, `isTessellatedFromCad`).
- Create: `src/renderer/viewer/loaders/loaderRegistry.ts` — `LoaderDefinition { id, extensions, kind, accepts?: (buf, ext) => boolean, load: (buf, ctx) => Promise<THREE.Object3D> }` + `registerLoader()` + `resolveLoader(ext, buffer?)`.
- Modify: `src/renderer/viewer/ViewerApp.ts` — `loadModel()` consults the registry instead of the if/else; `attachModel()` stores the `LoadedAsset` (capabilities + kind) alongside the scene graph.
- Modify: `src/renderer/viewer/ViewerApp.ts` `computeStats()` — kind-aware: mesh → verts/tris; point-cloud → point count; keep existing HUD wiring.
- Modify: `src/renderer/main.ts` — expose asset kind to the status bar (`kind badge`: MESH / SCENE / POINT CLOUD / CAD / SPLAT).

**Steps:**
1. TDD: `tests/assetModel.test.mjs` — `buildCapabilities` from geometry/material introspection (has faces, colors, materials, animation clips…).
2. Implement registry; port the existing glb/gltf/fbx/obj/usd loaders into it **unchanged behavior** (this is the refactor risk; verify no regression).
3. Kind-aware stats; badge in `updateStatusBar`.

**Verify:** `npm test` green; `npm run typecheck` green; packaged-app smoke: GLB still loads with identical stats (CDP check).

---

### M2 — PLY header classifier (pure logic, TDD)

**Objective:** Decide mesh vs point-cloud vs splat from the PLY ASCII header before choosing a loader.

**Files:**
- Create: `src/renderer/viewer/loaders/plyClassify.ts` — `classifyPly(buffer: ArrayBuffer): 'splat' | 'mesh' | 'point-cloud' | 'unknown'`; read first 64 KB as text; look for `element vertex` + `element face` → mesh; vertex-only → point-cloud; header contains `scale_0`/`rot_0`/`opacity`/`f_dc_0` (etc.) → splat.
- Create: `tests/plyClassify.test.mjs` — fixtures: mesh header, vertex-only header, splat header (from roadmap property list), truncated header.

**Steps:**
1. Write tests first (headers as strings → `TextEncoder` buffers).
2. Implement classifier; handle binary PLY (header is still ASCII — safe).
3. In loader registry: `.ply` resolves via `classifyPly` — splat → **friendly unsupported error** ("3D Gaussian splat PLY requires the 0.3.0 splat pipeline — use a standard mesh/point-cloud PLY"), never route through `PLYLoader`.

**Verify:** `npm test` — all classifier cases green.

---

### M3 — Format milestones (each: loader + tests + smoke)

#### M3a: STL import + export
- **Files:** `viewer/loaders/stl.ts` (STLLoader → BufferGeometry → Mesh with default material); exporter entry in new registry (M4) `exporters/stl.ts` (STLExporter, ASCII default, binary option).
- **Pitfalls:** ASCII vs binary auto-detect is built into STLLoader; STL has no UVs/materials — assign a neutral Standard material; export must carry the **geometry-only warning**.
- **Tests:** `tests/stl.test.mjs` — generate ASCII+binary STL in Node (pure writers in the test), load via STLLoader in Node (works — no DOM), assert vertex counts; export → re-import round-trip.

#### M3b: PLY import + export (mesh & point-cloud)
- **Files:** `viewer/loaders/ply.ts` — use M2 classifier; mesh → Mesh; point-cloud → `THREE.Points` with `PointsMaterial` (vertex colors when present). `exporters/ply.ts` (PLYExporter; verify r170 API — callback vs async — at implementation time).
- **Pitfalls:** face-less PLY must land in point-cloud mode (kind-aware stats/HUD); splat PLY rejected in M2; large clouds → hard cap (e.g. warn + decimate beyond ~5M points) with octree streaming deferred to 0.3.0. **Point-cloud UI stays essentials-only (owner decision):** point size slider, vertex-color mode, cap warning — no classification/elevation/crop until 0.3.0.
- **Tests:** `tests/ply.test.mjs` — round-trip mesh PLY and vertex-only PLY; assert kind classification drives the right object type.

#### M3c: 3MF import
- **Files:** `viewer/loaders/three3mf.ts` — `ThreeMFLoader.parse(arrayBuffer)` (zip via bundled fflate).
- **Pitfalls:** 3MF is print-oriented; export stays GLB-first (roadmap). Verify materials/colors path in r170.
- **Tests:** fixture-based load test (small `.3mf` — vendor a minimal public fixture from three.js examples/models or generate with a tiny zipped `.model` XML in the test).

#### M3d: DAE (Collada) import, best-effort
- **Files:** `viewer/loaders/collada.ts` — read bytes via IPC, `ColladaLoader.parse(text, MODEL_ASSET_BASE)`; textures resolve via `model://`.
- **Pitfalls:** legacy scenes may not reproduce exactly — status message "best-effort import; re-export to GLB recommended"; handle missing texture refs gracefully (loadingManager onError pattern already in place).

#### M3e: 3DS import, best-effort
- **Files:** `viewer/loaders/tds.ts` — `TDSLoader.parse(arrayBuffer, MODEL_ASSET_BASE)`.
- **Pitfalls:** no fidelity guarantees for complex files; textures via `model://`; note `.3ds` ≠ `.max`.

**M3 integration:** extend `fileOpen.ts` `SUPPORTED_MODEL_EXTENSIONS`, renderer `SUPPORTED_EXTENSIONS`, drag-drop allowlist, and `electron-builder.yml` `fileAssociations` (add `stl, ply, 3mf, dae, 3ds`). Add dialog filter rows per format.

**Verify each:** `npm run typecheck`; `node --test`; CDP smoke per format (drop fixture → status Ready + correct stats + no console errors).

---

### M4 — Exporter registry + capability-gated export UX

**Objective:** Roadmap's export registry pattern — exports appear only when meaningful; incompatible ones visible-but-disabled with a reason; lossy exports warn.

**Files:**
- Create: `src/renderer/viewer/export/registry.ts` — `ExporterDefinition { accepts(capabilities), warning?(capabilities), run(asset) }` + `EXPORTERS` map (port existing glb/obj/fbx/usd/usdc/usdz; add `stl`, `ply`).
- Modify: `src/renderer/viewer/ModelExporter.ts` — thin facade over the registry (keep `exportFormatLabel`).
- Modify: `src/renderer/index.html` + `main.ts` — export panel renders from the registry: enabled buttons, disabled buttons with `title` tooltip reason (e.g. "STL unavailable: Gaussian splats do not contain triangle surfaces"), lossy warning flow (inline hint + confirm before run).
- Modify: `styles/app.css` — disabled-with-reason styling (dashed border, muted, info icon).

**Behavior spec (from roadmap + owner decisions):**
- GLB/OBJ/PLY/STL/USDZ: `accepts` = `!isGaussianSplat && hasFaces` (splat assets get only copy-original + screenshot in 0.3.0).
- STL warning: "STL retains surface geometry only; materials, textures, vertex colors, cameras, and animation will be discarded."
- CAD warning (Phase R hook): tessellation notice.
- Point-cloud: no mesh exports (OBJ/STL/GLB disabled) — only screenshot + point-cloud PLY.
- **Lossy confirm flow (owner decision: hint + confirm):** when `warning()` returns text, show the inline hint in the export panel AND an explicit confirm dialog before the export runs. The existing "Preparing export" overlay then takes over as usual.

**Verify:** unit tests on `accepts`/`warning` per capability matrix (roadmap table as test cases); CDP check that a point-cloud PLY shows mesh exports disabled with the right tooltip.

---

### M5 — glTF decoder completeness (Draco ✓ + Meshopt + KTX2/BasisU)

**Files:**
- Modify: `src/renderer/viewer/ViewerApp.ts` `createGLTFLoader()`:
  - `loader.setMeshoptDecoder(MeshoptDecoder)` (`three/addons/libs/meshopt_decoder.module.js` — JS only, no wasm asset needed).
  - `const ktx2 = new KTX2Loader(); ktx2.setTranscoderPath('/basis/'); ktx2.detectSupport(renderer); loader.setKTX2Loader(ktx2)`.
- Create: `public/basis/basis_transcoder.js` + `basis_transcoder.wasm` (copy from `node_modules/three/examples/jsm/libs/basis/`).
- **Pitfalls:** transcoder path must resolve through `assetviewer://` in the packaged app (protocol.handle + net.fetch already serve wasm — the 0.1.2 fix makes this work; verify in packaged EXE, not just dev); `detectSupport` needs a WebGL context — call after renderer creation (it is).

**Verify:** CDP: load a Draco-compressed GLB (fixture) → renders; load a Meshopt GLB fixture → renders; KTX2 texture fixture → renders without console errors. If a fixture is unavailable, at minimum assert loader wiring (`setMeshoptDecoder`/`setKTX2Loader` called — expose via test hook or console log in dev).

---

### M6 — Packaging & platform integration

- `public/` final layout: `draco/`, `basis/`, `env/` (all flow into `dist/` via Vite; electron-builder `files: dist/**/*` already covers them).
- `electron-builder.yml` — extend `fileAssociations` (stl, ply, 3mf, dae, 3ds).
- Icon/asset pass if any new UI icons (kind badge, warning glyph) are needed — inline SVG, no new binaries.
- Version bump already done in M0.

**Verify:** `npm run build:portable` → `release/AssetViewer 0.2.0.exe`; launch packaged EXE, confirm: app shell loads, env HDRs load (regression), a STL/PLY/3MF/DAE/3DS fixture loads, KTX2/meshopt assets resolve.

---

### M7 — Fixtures, QA & release gates

**Fixture corpus** (`tests/fixtures/`):
- STL: ASCII + binary, small/medium.
- PLY: mesh (with/without colors), vertex-only points, splat-header sample (negative test).
- 3MF: minimal single-object; multi-material if obtainable.
- DAE: minimal scene (vendor from three.js examples/models — MIT); texture-less variant.
- 3DS: tiny legacy file (vendor from three.js examples/models).
- glTF: Draco GLB, Meshopt GLB, KTX2-textured GLB (vendor from glTF-Sample-Assets).
- Corrupt/truncated variants per format (roadmap testing strategy).

**QA gates (every release):**
1. `npm run typecheck` — exit 0 (main+preload) and clean renderer via base tsconfig.
2. `npm test` — unit suites green (assetModel, plyClassify, registry accepts/warning, stl/ply round-trips).
3. `npm run build:portable` — exit 0 → `AssetViewer 0.2.0.exe`.
4. **Runtime CDP suite** (established pattern): launch packaged EXE, for each format: drop fixture → assert status Ready + kind badge + correct stats + zero console errors; assert export panel gating (e.g., point-cloud disables mesh exports with reason tooltip).
5. Regression: environment lighting still loads (the 0.1.2 fix), export overlay/lock still works.

**Docs:** `plannedUpdates/0.2.0/changelog.md` — formats, architecture changes, known limitations (3DS/DAE best-effort, splat PLY deferred, point-cloud caps).

---

## Risks & mitigations

| Risk | Mitigation |
|---|---|
| DAE/3DS fidelity varies by file | "Best-effort import" labeling + GLB re-export recommendation |
| KTX2/Basis transcoder wasm in asar/protocol | Serve via `public/basis/` + verify in packaged EXE (0.1.2 protocol fix already handles wasm) |
| Splat PLY misread as mesh | M2 header classifier + explicit unsupported message |
| Large PLY clouds blow memory | Hard point cap + decimation warning; octree streaming deferred to 0.3.0 |
| Loader refactor regresses existing formats | M1 ports existing loaders byte-for-byte behavior; M7 regression gate on GLB/FBX/OBJ/USD |
| Renderer type debt blocks new code | M0 resolves declarations first |

## Decisions (resolved by product owner)

1. **Rhino 3DM** → **OUT of 0.2.0, dedicated Phase R (see below).** It solves a large pipeline-compatibility problem and will be used daily, so it gets its own implementation phase with the heaviest testing/certification bar — not a rushed milestone inside 0.2.0. 0.2.0 ships without it.
2. **Point-cloud UX depth** → **Essentials only in 0.2.0** (point size, vertex-color mode, cap warning). Classification / elevation / crop / intensity controls ship in 0.3.0 with the LAS/LAZ streaming work.
3. **Lossy-export UX** → **Hint + confirm.** When an exporter's `warning()` returns text, show the inline hint AND an explicit confirm dialog before the export runs (see M4).

---

## Phase R — Rhino 3DM (`.3dm`) certification plan (post-0.2.0)

Rhino 3DM is a **daily-use, pipeline-critical** format. It is deliberately excluded from 0.2.0 so it can receive a dedicated, certification-heavy phase. This section is the standing plan for when that phase starts (0.3.0 timeframe).

**Approach:**
- `Rhino3dmLoader` (`three/addons/loaders/3DMLoader.js`) + `rhino3dm.js` WASM. Verify `node_modules/three/examples/jsm/libs/rhino3dm/` ships the required `.js`/`.wasm` at phase start; package into `public/rhino3dm/` and serve via `assetviewer://` (`loader.setLibraryPath('assetviewer://libs/rhino3dm/')`) — the 0.1.2 protocol fix already serves WASM.
- **Import surface:** meshes, BReps/extrusions, curves, points/point clouds, basic materials, block instances, lights. Classify as `kind: 'cad'`, set `isTessellatedFromCad: true` in capabilities.
- **Export policy:** GLB (recommended), OBJ, PLY, STL, USDZ — all with the CAD warning: *"This export tessellates Rhino surfaces into triangles. Original editable NURBS/BRep data will not be preserved."* No native 3DM round-trip.
- **CAD UI:** tessellation-quality preset (Draft/Balanced/Fine), units display, block-instance hierarchy visibility.

**Certification bar (why this phase is separate):**
1. **Fixture corpus, certified:** ≥ 20 real `.3dm` files spanning meshes, BReps, extrusions, curves, point clouds, blocks, materials, textured surfaces, units (mm/inch/m), large assemblies — sourced from the user's actual pipeline files where possible (daily-use reality), plus public-domain samples.
2. **Fidelity checks:** visual golden-image comparisons + vertex/triangle counts vs reference export from Rhino itself; tolerance/deflection controls behave as documented.
3. **WASM packaging matrix:** dev server, portable EXE, NSIS install, paths with spaces/Unicode, asar+protocol resolution.
4. **Regression gates:** every 0.2.0 QA gate (typecheck, unit tests, CDP suite) plus the Rhino-specific suite; any 0.2.x change must re-run the Rhino certification suite before release.
5. **Performance:** large-assembly load time, memory, interaction FPS at each tessellation preset.
6. **Daily-use reliability:** repeated load/close cycles, concurrent file opens, no leaks (disposal path), crash recovery.
7. **Docs:** certified-format status, known limitations (e.g., unsupported Rhino features → graceful degradation), troubleshooting guide.

**Exit criteria for Phase R:** all certification gates green across the full matrix, signed off with a `RHINO-CERTIFICATION.md` report in `plannedUpdates/`.
