# AssetViewer 0.3.0 — Splats, CAD/BIM, Lidar & the Format-Intelligence Layer

> **For Hermes:** execute this plan milestone-by-milestone (subagent-driven-development or direct
> execution per milestone), verifying with `npm run typecheck`, `npm test`, and the packaged-app
> CDP runtime checks described in M8. Follow the safety-layer contracts in "The Format Gate"
> section exactly — every loader in this release must pass through it.

**Goal:** Take the viewer beyond mesh files safely: Gaussian splats, lidar (LAS/LAZ), Rhino 3DM
(Phase R), STEP/IGES/IFC, and the niche mesh formats — all behind a **format-intelligence layer**
that knows, before any parser runs, what a file claims to be, what it really is, what resources it
may consume, and exactly what the UI may offer the user.

**Architecture:** A new `formatRegistry` becomes the single source of truth for every format the
app supports: extensions, expected asset kind, magic-byte sniff, and resource budget. The loader
registry keeps doing dispatch, but from now on nothing reaches a parser without passing the gate:
`extension -> sniff -> budget -> loader -> capabilities -> export gating`. A structured
`LoadError` taxonomy replaces ad-hoc thrown strings so the status bar, dialogs, and export panel
always speak the same language.

**Tech Stack:** Three.js 0.170 addons (3DMLoader, VRMLLoader, VTKLoader, AMFLoader — already
installed; `rhino3dm.wasm` already in `node_modules/three/examples/jsm/libs/rhino3dm/`),
`@mkkellogg/gaussian-splats-3d` 0.4.7 (MIT, peer `three >=0.160`), `@loaders.gl/las` +
`@loaders.gl/core` 4.4.5 (MIT, laz-perf wasm), `web-ifc` 0.0.77 (MPL-2.0), `occt-import-js`
0.0.23 (LGPL-2.1, 7.3 MB wasm), `dxf-parser` 1.1.2 (MIT), Vite dynamic imports for lazy WASM,
Node `node:test` via tsx, CDP runtime QA.

---

## Scope decision (what 0.3.0 is)

| Item | 0.3.0 status |
|---|---|
| Format-intelligence & safety layer (registry + sniff + budgets + LoadError) | IN — foundation |
| Gaussian splats: `.splat` + Gaussian PLY rendering | IN |
| LAS/LAZ import + full point-cloud UX (classification/elevation/crop/intensity) | IN |
| Rhino 3DM `.3dm` — Phase R implementation + certification suite | IN |
| STEP/IGES (occt-import-js), IFC (web-ifc) | IN |
| DXF, VRML, VTK, AMF, OFF (best-effort) | IN |
| E57 | OUT — deferred to 0.4.0, where we write our own parser (owner decision, 2026-08-31) |
| Out-of-core octree streaming (LAS/splat) | OUT — worker-based parse + budgeted caps now; streaming parked for 0.4.0 |
| Native 3DM/IFC/STEP export | OUT — exports remain GLB/OBJ/PLY/STL/FBX/USD* with capability gating |

**Versioning:** `package.json` to `0.3.0`. Artifact `AssetViewer 0.3.0.exe` (portable + NSIS).

---

## The Format Gate (safety & format-intelligence layer) — design contract

This is the load-bearing section of the release. Every new loader plugs into it, and the existing
nine are migrated onto it. It lives in `src/renderer/app/formats/`.

### 1. `formatRegistry.ts` — single source of truth

```ts
export type FormatCategory = 'mesh' | 'scene' | 'cad' | 'point-cloud' | 'splat'

export interface FormatDescriptor {
  id: string                       // 'gltf', 'las', 'rhino-3dm', ...
  label: string                    // 'glTF Binary' — dialog filters, badges
  extensions: string[]             // ['glb']
  category: FormatCategory         // expected AssetKind
  sniff?: (bytes: Uint8Array) => boolean   // magic-byte/structure check
  budget: ResourceBudget           // per-format limits (see §3)
  lazyWasm?: { libraryPath: string; approxBytes: number }  // availability UX
  notes?: string                   // 'best-effort', LAS version limits, etc.
}
```

- `FORMATS: FormatDescriptor[]` describes every supported format; helpers derive:
  `supportedExtensions()` (replaces the three separate hand-maintained lists in
  `src/main/fileOpen.ts`, the renderer `SUPPORTED_EXTENSIONS`, and the drag-drop allowlist),
  `dialogFilters()`, `descriptorFor(ext)`.
- `electron-builder.yml` `fileAssociations` cannot derive at runtime — M7 keeps it in sync and a
  comment ties it to `supportedExtensions()`.
- The loader registry (`loaderRegistry.ts`) keeps its `LoaderDefinition`s, but `load()` is only
  reached *after* the gate (§5). Loader registration asserts its format id exists in
  `formatRegistry` — fail fast at startup, not on a user's file.

### 2. `sniff.ts` — extension is a hint, content is the verdict

`sniffFile(ext, bytes): { ok: true } | { ok: false; reason: string }`. Magic table (first bytes,
case-insensitive where text): GLB `glTF`; glTF `{`; FBX `Kaydara FBX Binary` or text `; FBX`;
PLY `ply`; STL `solid ` (degenerate-binary fallback: headerless binary STL without `solid`);
3MF/AMF zip `PK\x03\x04` (3MF: `3D/3dmodel.model` entry; AMF: `<amf`); DAE XML containing
`<COLLADA`; 3DS `0x4d4d` chunk; LAS `LASF`; STEP `ISO-10303`; IFC `ISO-10303-21`; IGES
`S      1`; DXF text `0`+`SECTION`; VRML `#VRML`; VTK `# vtk`; OFF `OFF`/`COFF`. `.splat` has no
magic (headerless binary) — extension + size-multiple check only; the parser re-validates.

Policy: mismatch throws `LoadError('sniff-mismatch', ...)` with a "renamed or corrupt file"
message that names the real detected type when known. All sniffs are pure byte functions, fully
unit-testable without Electron.

### 3. `budgets.ts` — decide limits before parsing, not after OOM

```ts
export interface ResourceBudget {
  maxFileBytes?: number        // over -> confirm dialog ("large file" tier)
  warnFileBytes?: number       // over -> status note
  maxPoints?: number           // point-cloud/splat formats
  maxTriangles?: number        // mesh/cad formats (post-load check)
}
```

Defaults per category (tuned in M1, overridable per descriptor): file-bytes warn 256 MB / hard
1024 MB; points 8 M (replaces the hardcoded 5 M in `ply.ts`); splats 10 M; triangles 12 M.
Budgets are checked **pre-parse** from headers wherever a format exposes counts (LAS header,
splat size heuristic, PLY `element vertex N`) and **post-load** for parsers that don't. The 5 M
hardcode and its error string are deleted; the gate owns limits from now on.

### 4. `loadErrors.ts` — one error language

```ts
export type LoadErrorCode =
  | 'unsupported-format' | 'sniff-mismatch' | 'too-large' | 'too-many-points'
  | 'too-many-triangles' | 'decode-failed' | 'sidecar-missing' | 'engine-unavailable'
  | 'feature-unsupported'
export class LoadError extends Error {
  constructor(
    readonly code: LoadErrorCode,
    readonly userMessage: string,
    readonly detail?: string
  )
}
```

Every loader throws `LoadError` (wrapping third-party parse failures as `decode-failed` with the
original error as `detail`). `ViewerApp.loadModel()`'s catch maps `code` to status-bar message +
icon; unknown non-LoadError throws still surface, tagged `decode-failed`. The friendly
"splat PLY requires the 0.3.0 splat pipeline" string in `ply.ts` becomes obsolete — splat PLY
routes to the real pipeline (M3).

### 5. Gate flow (replaces the current direct `resolveLoader(ext).load()` path)

```
pick file -> ext in formatRegistry? --no--> unsupported-format
         -> read first 64 KB -> sniff --mismatch--> sniff-mismatch
         -> budget.check(file size, header counts) --over--> too-large / too-many-*
         -> resolveLoader(ext).load()   (lazy-WASM failure surfaces as engine-unavailable)
         -> buildCapabilities()
         -> post-load budget re-check (triangles/points from real geometry)
         -> export panel gating via the existing capability registry (unchanged pattern)
```

---

## Milestones

### M0 — Format Gate foundation (pure logic, TDD, no Electron needed)

**Objective:** Build the safety layer as pure modules with full unit coverage before touching any
loader.

**Files:**
- Create: `src/renderer/app/formats/formatRegistry.ts` — descriptors for all current formats
  (glb/gltf/fbx/obj/usd*/stl/ply/3mf/dae/3ds) + placeholders for the 0.3.0 set.
- Create: `src/renderer/app/formats/sniff.ts`, `budgets.ts`, `loadErrors.ts`.
- Test: `tests/formatRegistry.test.ts`, `tests/sniff.test.ts`, `tests/budgets.test.ts`.

**Steps:**
1. Write `tests/loadErrors.test.ts`: construct `LoadError`, verify `code`/`userMessage`/`detail`
   and `instanceof Error`. Implement `loadErrors.ts`.
2. Write `tests/budgets.test.ts` first: header-count check passes/blocks; file-size tiers;
   per-category defaults (8M points / 10M splats / 12M tris); confirm vs warn tiers.
3. Implement `budgets.ts`: `checkBudget(budget, {fileBytes, headerPoints, headerTriangles})`
   returns `{ ok: true } | { tier: 'warn' | 'confirm' | 'block', code, message }`.
4. Write `tests/sniff.test.ts` first: one positive + one negative per magic string
   (table-driven; synthetic bytes — `TextEncoder` for text magics, literal byte arrays for
   binary). Implement `sniff.ts`.
5. Write `tests/formatRegistry.test.ts`: extensions unique across the registry; every category
   maps to a real `AssetKind`; `supportedExtensions()` includes all 13 current extensions
   (asserted against the literal list from `fileOpen.ts` today). Implement `formatRegistry.ts`.

**Verify:** `npm test`; `npm run typecheck`; dev-build CDP smoke green.

### M1 — Gate integration (migrate the existing 9 loaders)

**Objective:** Route every load through the gate; delete the duplicated extension lists; existing
fixtures load exactly as before.

**Files:**
- Create: `src/renderer/viewer/loaders/pipeline.ts` — `runLoadPipeline()`: the §5 gate flow as a
  pure, mockable orchestrator.
- Modify: `src/renderer/viewer/loaders/loaderRegistry.ts` — `registerLoader()` validates the
  format id against `formatRegistry` (throws at startup on mismatch).
- Modify: `src/renderer/viewer/ViewerApp.ts` — `loadModel()` calls the pipeline; catch maps
  `LoadError.code` to status UI.
- Modify: `src/main/fileOpen.ts` — `SUPPORTED_MODEL_EXTENSIONS` + dialog filters derive from
  `formatRegistry` (the module is pure — importable from main).
- Modify: `src/renderer/main.ts` — renderer `SUPPORTED_EXTENSIONS` + drag-drop allowlist derive
  from the same registry.
- Modify: all nine loaders in `src/renderer/viewer/loaders/` — throw `LoadError` with codes
  instead of bare strings (mechanical); `ply.ts` deletes its private `MAX_POINTS` (gate owns it).
- Test: `tests/loaderGate.test.ts` — unsupported ext -> `unsupported-format`; sniff mismatch ->
  `sniff-mismatch`; oversize -> `too-large`; happy-path GLB fixture passes through.

**Steps:**
1. TDD `runLoadPipeline()` with mocked deps (pure orchestration, no DOM).
2. Wire `ViewerApp.loadModel()` to the pipeline; keep the progress overlay behavior.
3. Derive the three extension lists; assert equality with the old literals in tests so nothing
   silently drops.
4. Migrate loader errors to `LoadError` (mechanical sweep); wrap third-party parse calls in
   `try/catch -> decode-failed`.
5. CDP smoke on dev build: GLB + STL + PLY fixtures load with identical stats to 0.2.0
   (regression baseline); a text file renamed to `.stl` produces a sniff-mismatch status message.

**Verify:** `npm test`; `npm run typecheck`; dev-build CDP smoke green.

### M2 — Gaussian splats (`.splat` + Gaussian PLY)

**Objective:** Render 3DGS assets in the viewer; `.splat` becomes a first-class extension; the
PLY splat-rejection path routes to the real renderer.

**Files:**
- Install: `@mkkellogg/gaussian-splats-3d@^0.4.7` (verify postinstall script needs an
  `allowScripts` entry in package.json, per the project's npm 12 pattern).
- Create: `src/renderer/viewer/loaders/splat.ts` — `splatLoader` (`extensions: ['splat']`) and a
  shared `loadSplatPipeline()` used by both `.splat` and Gaussian PLY.
- Modify: `src/renderer/viewer/loaders/ply.ts` — `classification === 'splat'` now delegates to
  the splat pipeline instead of throwing.
- Modify: `src/renderer/viewer/ViewerApp.ts` — integrate the splat renderer with our camera /
  renderer (library DropInViewer or SplatMesh mounted into our scene; dispose path registered).
- Modify: `src/main/fileOpen.ts` filters + `electron-builder.yml` associations (`.splat`).
- Test: `tests/splat.test.ts` — `.splat` header math (32 bytes/splat), budget pre-check from
  file size, PLY-with-splat-props routing (synthetic headers).

**Steps:**
1. TDD: splat count = `(fileBytes - headerBytes) / 32`; budget block message names splat count.
2. Implement `splat.ts`; register in `loaders/index.ts`; descriptor `category: 'splat'`.
3. Integrate rendering: splat assets render through the library's viewer path; our orbit
   controls, env lighting toggle, and screenshot flow keep working; verify dispose/reload cycles
   leave no GPU memory leak (10 load/unload rounds, CDP check).
4. PLY splat reroute: `ply.ts` returns the splat pipeline result with `kind: 'gaussian-splat'`.
5. Export gating is already correct from 0.2.0 (`export/registry.ts` blocks mesh exports for
   splats) — verify copy-original + screenshot work for splat kind; update the PLY exporter
   reason string (it still says "0.3.0 splat pipeline").

**Verify:** `npm test`; CDP: `.splat` fixture renders, Gaussian PLY renders, SPLAT badge shows;
export panel shows mesh exports disabled with tooltips.

### M3 — Rhino 3DM (`.3dm`) — Phase R implementation

**Objective:** Import Rhino files with `kind: 'cad'`, packaged rhino3dm WASM, and the CAD UI
(tessellation presets, units, block-instance hierarchy visibility).

**Files:**
- Create: `public/rhino3dm/` — copy `rhino3dm.js` + `rhino3dm.wasm` from
  `node_modules/three/examples/jsm/libs/rhino3dm/` (Vite ships `public/` verbatim; the 0.1.2
  protocol fix serves WASM in the packaged app).
- Create: `src/renderer/viewer/loaders/rhino3dm.ts` — `rhino3dmLoader`
  (`extensions: ['3dm']`, `kind: 'cad'`); `loader.setLibraryPath('/rhino3dm/')`.
- Modify: `src/main/fileOpen.ts` filters + `electron-builder.yml` associations (`.3dm`).
- Modify: `src/renderer/viewer/ViewerApp.ts` — CAD surface: units readout, tessellation preset
  selector (Draft/Balanced/Fine -> loader parameters), block-instance tree visibility toggle.
- Modify: `src/renderer/viewer/export/registry.ts` — CAD warning hook: when
  `isTessellatedFromCad`, mesh exports show "This export tessellates Rhino surfaces into
  triangles. Original editable NURBS/BRep data will not be preserved."
- Test: `tests/rhino3dm.test.ts` — loader registration, capability mapping (`kind: 'cad'`,
  `isTessellatedFromCad: true`), warning-string contract.

**Steps:**
1. Copy WASM assets; verify dev server serves `/rhino3dm/rhino3dm.wasm` (200 + `\0asm` magic).
2. Implement the loader: meshes, BReps/extrusions (tessellated), curves, points/clouds, basic
   materials, block instances, lights; map to `kind: 'cad'`.
3. CAD UI: preset selector drives re-load (tessellation density is a load-time parameter);
   units display from document properties.
4. Export-policy wiring (warning hook) + exporter-registry unit test.
5. Smoke: minimal `.3dm` fixture loads with CAD badge, stats, no console errors (full
   certification corpus lands in M8).

**Verify:** `npm test`; CDP smoke with a minimal `.3dm` fixture in dev + packaged build.

### M4 — LAS/LAZ lidar + full point-cloud UX

**Objective:** Load lidar files through the worker-based parser; ship the full point-cloud
controls promised in the 0.2.0 decisions; replace the 5M hardcode with budget-driven caps.

**Files:**
- Install: `@loaders.gl/core@^4.4.5`, `@loaders.gl/las@^4.4.5` (MIT; laz-perf wasm; worker).
- Create: `src/renderer/viewer/loaders/las.ts` — `lasLoader` (`extensions: ['las', 'laz']`,
  `kind: 'point-cloud'`); parse in a worker; expose classification/elevation/intensity arrays.
- Modify: `src/renderer/viewer/ViewerApp.ts` — point-cloud control panel: classification filter
  chips, elevation color ramp, intensity contrast, crop (box select -> filter, non-destructive,
  reset) — alongside the existing point-size slider.
- Modify: `src/renderer/viewer/export/ply.ts` — **owner decision:** export respects active
  filters (the user exports what they see); status note states the exported point count.
- Modify: `src/main/fileOpen.ts` filters + `electron-builder.yml` associations (`las`, `laz`).
- Test: `tests/las.test.ts` — header version read (v1.3 ok, v1.4 -> `feature-unsupported` with
  graceful message), point-count budget pre-check from header, synthetic LAS point round-trip.

**Steps:**
1. TDD the LAS header reader (pure): version, point count, scale/offset.
2. Implement the loader with `@loaders.gl/las` (worker-backed parse); map classification/
   elevation/intensity into geometry attributes.
3. Point-cloud control panel UI + wiring; cap messages come from the gate (M1), not the loader.
4. CDP: public-domain LAS fixture loads, filters work, stats update, zero console errors.

**Verify:** `npm test`; CDP smoke LAS + LAZ fixtures (dev + packaged).

### M5 — STEP/IGES + IFC (CAD/BIM tier)

**Objective:** Tessellated import of engineering formats through lazy-loaded WASM engines, always
off the main thread where the library allows.

**Files:**
- Install: `occt-import-js@^0.0.23` (LGPL-2.1 — license note in docs), `web-ifc@^0.0.77`
  (MPL-2.0).
- Create: `public/occt/` + `public/webifc/` — copy `occt-import-js.{js,wasm}` and the web-ifc
  wasm from their dist folders.
- Create: `src/renderer/viewer/loaders/step.ts` — `stepLoader` (`extensions: ['step', 'stp']`,
  `kind: 'cad'`) and `igesLoader` (`extensions: ['iges', 'igs']`).
- Create: `src/renderer/viewer/loaders/ifc.ts` — `ifcLoader` (`extensions: ['ifc']`,
  `kind: 'cad'`).
- Modify: `ViewerApp.ts` — CAD warning hook applies (M3); tessellation presets map to occt
  `linearDeflection`/`angularDeflection` parameters; IFC stats show element-count summary.
- Modify: `src/main/fileOpen.ts` filters + `electron-builder.yml` associations.
- Test: `tests/step.test.ts` (synthetic minimal STEP text fixture), `tests/ifc.test.ts`
  (capability mapping; wasm-dependent parse is dev-smoke only).

**Steps:**
1. Copy WASM assets; verify protocol serving in dev + packaged (200 + `\0asm`).
2. Implement `step.ts`: `ReadStepFile`/`ReadIgesFile` result (three-compatible JSON meshes) to
   `THREE.Group`; per-mesh colors; deflection presets wired to the CAD UI (M3).
3. Implement `ifc.ts`: web-ifc parse -> geometry; `kind: 'cad'`; element stats in HUD.
4. Lazy-import both engines (`await import()` inside `load()`), so startup bundle stays clean and
   the 7.3 MB occt wasm is fetched only when a STEP/IGES file is opened.
5. CDP smoke: minimal STEP + IFC fixtures (dev + packaged); engine-unavailable path renders the
   friendly gate error if wasm fails.

**Verify:** `npm test`; CDP smoke STEP/IGES/IFC (dev + packaged).

### M6 — Niche mesh formats (DXF, VRML, VTK, AMF, OFF) — best-effort

**Objective:** Broaden mesh-format coverage cheaply using three's own addons plus two small
parsers; all flagged best-effort in the registry `notes`.

**Files:**
- Create: `src/renderer/viewer/loaders/dxf.ts` — `dxf-parser` (MIT) -> `THREE.LineSegments` +
  points; keep `kind: 'mesh'` with `hasFaces: false` so the capability gate (not the kind)
  disables mesh exports (DXF is line data; screenshot/copy stay available).
- Create: `src/renderer/viewer/loaders/off.ts` — small custom ASCII OFF/COFF parser (~80 lines:
  header, vertex count, face count, indices) -> `THREE.Mesh`.
- Create: `src/renderer/viewer/loaders/vrml.ts`, `vtk.ts`, `amf.ts` — wrap VRMLLoader (text +
  `#VRML` sniff), VTKLoader (binary-safe), AMFLoader (zip -> `<amf` sniff) from three addons.
- Modify: `src/main/fileOpen.ts` filters + `electron-builder.yml` associations (`dxf`, `wrl`,
  `vrml`, `vtk`, `amf`, `off`).
- Test: `tests/nicheFormats.test.ts` — synthetic OFF round-trip (parser is ours), DXF entity
  mapping, VRML/VTK/AMF registration + capability mapping (parse smoke where fixtures allow).

**Steps:**
1. TDD the OFF parser (pure): cube ASCII OFF -> 8 verts / 12 tris; COFF variant; malformed
   header -> `decode-failed`.
2. Implement DXF mapping (LINE, LWPOLYLINE, ARC, CIRCLE, POINT, 3DFACE -> geometry).
3. Wrap the three three-addon loaders; register all five; update descriptors + associations.
4. CDP smoke: one fixture per format (vendor from three's examples/models where licensed).

**Verify:** `npm test`; CDP smoke five fixtures (dev + packaged).

### M7 — Packaging, registration completeness, and file-association matrix

**Objective:** The packaged EXE knows about every new format: dialog filters, drag-drop, file
associations, WASM payload.

**Files:**
- Modify: `electron-builder.yml` — extend `fileAssociations`: `3dm, splat, las, laz, step, stp,
  iges, igs, ifc, dxf, wrl, vrml, vtk, amf, off` (final list from `formatRegistry`).
- Modify: `package.json` — version `0.3.0`; new deps pinned from M2/M4/M5/M6.
- Modify: `public/` — final layout `rhino3dm/`, `occt/`, `webifc/`, plus `draco/`, `basis/`,
  `env/` from 0.2.0; confirm Vite copies all into `dist/`.
- Test: `tests/registrationMatrix.test.ts` — cross-assert `formatRegistry` vs `fileOpen.ts`
  filters vs `electron-builder.yml` (parse the YAML in the test) vs `loaderRegistry` — the four
  surfaces must agree, extension-for-extension.

**Steps:**
1. Registration-matrix test first (it will fail — new formats missing from yml).
2. Update yml + package.json; re-run until green.
3. `npm run build:portable` -> `release/AssetViewer 0.3.0.exe`; verify wasm payload sizes
   (expect +8-10 MB: occt 7.3 MB dominates).

**Verify:** `npm run typecheck`; registration matrix green; packaged EXE builds.

### M8 — Fixtures, QA gates, Phase R certification, release

**Objective:** Prove the release: per-format CDP runtime suite, the Rhino certification bar, and
the versioned artifacts.

**Fixture corpus** (`test-assets/fixtures/`, extending the 0.2.0 corpus):
- `.splat` synthetic (generated in test from N splats) + Gaussian PLY (synthetic header).
- LAS (public-domain, small) + LAZ (same cloud compressed).
- `.3dm`: **certification corpus >= 20 real files** from your pipeline — meshes, BReps,
  extrusions, curves, clouds, blocks, materials, textured surfaces, mm/inch/m units, large
  assemblies — plus public-domain samples.
- STEP/IGES: minimal public fixtures (NIST/CAD-recommendation sets).
- IFC: one small public BIM model.
- DXF/VRML/VTK/AMF/OFF: one synthetic or vendored fixture each.
- Corrupt/truncated variant per new format (gate must reject with the right LoadError, never
  crash — the 0.2.0 corrupt-fixture pattern).

**QA gates (every release):**
1. `npm run typecheck` — main+preload exit 0.
2. `npm test` — all suites green (format gate, sniff, budgets, splat math, LAS header, OFF,
   registration matrix).
3. `npm run build:portable` — exit 0 -> `AssetViewer 0.3.0.exe`.
4. **Runtime CDP suite:** launch packaged EXE; per format: open fixture -> status Ready + kind
   badge + correct stats + zero console errors; export gating correct per capabilities; gate
   error paths show friendly messages (renamed file, oversize, v1.4 LAS).
5. Regression: 0.2.0 fixture corpus still loads with identical stats; env lighting works;
   export overlay/lock works.

**Phase R certification gates (`.3dm` only):**
1. Fidelity: golden-image comparison + vertex/triangle counts vs Rhino reference exports per
   fixture; tolerance/deflection presets behave as documented.
2. WASM packaging matrix: dev server, portable EXE, NSIS install, paths with spaces/Unicode,
   asar + protocol resolution.
3. Performance: load time, memory, interaction FPS at each tessellation preset on the largest
   assembly fixture.
4. Daily-use reliability: repeated load/close cycles, concurrent file opens, no leaks (dispose
   path), crash recovery.
5. Docs: certified-format status, known limitations, troubleshooting; signed off as
   `plannedUpdates/0.3.0/RHINO-CERTIFICATION.md`.

**Docs:** `plannedUpdates/0.3.0/changelog.md` — new formats, the Format Gate, licenses of the new
dependencies (MIT/MPL-2.0/LGPL-2.1), known limitations. **Per owner decision: the LAS/LAZ v1.3
limitation must appear in known limitations** (v1.4 files fail gracefully).

---

## Risks & mitigations

| Risk | Mitigation |
|---|---|
| Splat renderer fights our scene (camera, env, screenshots) | M2 integration spike first; library supports mounting into an existing scene; dispose path + 10-cycle CDP leak check |
| occt-import-js is LGPL-2.1 | It's a dynamically loaded wasm asset, unmodified; license file ships in `public/occt/`; noted in changelog — acceptable for a desktop app, flag to owner if redistribution terms change |
| occt 7.3 MB wasm bloats package | Lazy-loaded from `public/occt/`; only fetched when a STEP/IGES file opens; M7 documents payload delta |
| web-ifc/occt wasm fails to init in packaged app | `engine-unavailable` LoadError with friendly UX; the 0.2.0 protocol fix is proven for wasm serving; packaged-EXE smoke is a mandatory gate |
| LAS v1.4 files rejected | Documented in registry `notes` + graceful `feature-unsupported` message; revisit in 0.4.0 |
| `.splat` has no magic bytes | Extension + size-multiple sniff + parser re-validation; sniff table documents the gap |
| Big point clouds/splats OOM the renderer | Gate budgets block or confirm *before* parse (header-derived counts); post-load re-check catches liars |
| Loader migration regresses 0.2.0 formats | M1 asserts derived extension lists equal the old literals; full 0.2.0 fixture corpus re-run in M8 gate 5 |
| rhino3dm version drift with three r170 | WASM copied from the pinned three 0.170 package itself — they ship as a matched pair |

## Decisions (resolved by product owner, 2026-08-31)

1. **E57 → 0.4.0, own parser.** Deferred from this release. When it lands, we write our own
   parser based on existing open-source implementations so the library stays under our control,
   rather than depending on an unmaintained external one.
2. **LAS v1.4 rejection accepted.** `@loaders.gl/las` supports LAS/LAZ up to v1.3; v1.4 files
   fail gracefully with a `feature-unsupported` message. **This limitation MUST be documented in
   the 0.3.0 changelog** (known limitations) and in the LAS descriptor's `notes` field (M4).
3. **Filtered-cloud export respects filters.** PLY export of a point cloud includes exactly what
   the user sees (active classification/elevation/crop filters), with a status note stating the
   exported point count. Rationale: AssetViewer is fundamentally a viewer — the user expects to
   export what they see.
