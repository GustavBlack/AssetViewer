# AssetViewer 0.4.0

> **Status: SHIPPED (2026-10-10)** — plan in `plannedUpdates/0.4.0/plan.md`
> (decisions locked 2026-10-09; units resolved the same day — Decision 4 as amended).
> Native FBX/USDC export as addon-style modules + traverse navigation.

## Goal

Replace the FBX and USDC export fallbacks with real first-party native writers
(binary FBX 7.4, USDC crate 0.7) written as liftable three.js-addon-style modules,
and add UE-style traverse navigation (square viewport toggle) with opt-in gamepad
support. No new npm runtime dependencies.

## Changes

### EXP-0 — Addon scaffolding, shared contract, dependency cleanup (2026-10-09)

- `src/renderer/viewer/export/fbx/` + `export/usdc/` created with frozen public API
  (`parseAsync(object, options) → ArrayBuffer` stubs that reject until implemented),
  MIT + provenance license headers, and typed option contracts
  (`FBXExportOptions` / `USDCExportOptions` with injected `resolveTexture`).
- `src/renderer/viewer/export/format.ts` — the single `ExportFormat` definition plus
  `ExportOptions`. Former definition sites (`ModelExporter.ts`, `main/exportFile.ts`,
  `preload/index.ts` ×3 inline, `types.d.ts`) now import/re-export it; no behavior change.
- `src/main/exportFilters.ts` — pure `EXPORT_FILTERS` table (no `electron` import),
  structurally compatible with `Electron.FileFilter`; `exportFile.ts` consumes it.
- `tests/addonBoundary.test.ts` — machine-enforced addon import boundary (only
  `three`, `three/addons/**`, intra-addon relatives) + `instanceof`-against-three ban
  + entry-point/API-shape gates.
- `tests/exportFormats.test.ts` — filters ↔ exporter-registry lockstep, filter
  well-formedness, and the pinned `usdc → .usd` bug (flips in USDC-3).
- `tsconfig.addons.json` + `npm run typecheck:addons` — strict gate over the new
  addon/navigation code and its tests (the 14 remaining pre-existing renderer
  errors stay out of scope per plan).
- **Deviation (recorded):** `objWriter.ts:138` typing fix (`span.materialIndex` is
  `number | undefined` per @types/three; index guarded before use — behavior
  identical). Forced by the addons gate via the legitimate
  `exportFormats.test → registry → ModelExporter → exportUtils → objWriter` import
  chain; reduces pre-existing renderer errors 15 → 14.
- EXP-1 note: the extensions-uniqueness test carries a documented allowance for the
  `usd`/`usdc` duplicate until USDC-3 — delete it there.

### EXP-1 — Shared texture collection v2 (2026-10-09)

- `exportUtils.ts` — new pure `planTextureExports(root)` → `{ items, skipped, mixedFlipY }`:
  **all nine slots** collected (map/emissive/normal/ao/metalness/roughness + new
  bump/alpha/lightMap — bump and alpha were read by the OBJ writer but never collected),
  stable `<Material>_<slot>.png` names (`sanitizeName` now exported from `objWriter.ts`,
  shared with the collector), deterministic `_2/_3` de-dup suffixes, `texture_N.png`
  fallback for unnamed materials.
- Compressed textures (`isCompressedTexture`) and image-less textures are **skipped and
  reported** through `onSkip` — this also fixes today's failure mode where a KTX2 map
  would reach `drawImage`. `collectTextureExports(root, folder?, onSkip?, encode?,
  onWarning?)` keeps its Map return shape; the DOM re-encode is injectable so Node
  tests run encoder-free.
- **UV/texture orientation contract decided and documented once** (EXP-1 step 4):
  PNGs are written **unflipped** (the old flip-iff-flipY canvas transform is gone — it
  shipped with no matching vt rule and mirrored OBJ textures in *both* flipY cases);
  OBJ `vt` now emits `v' = 1 − v` for `flipY === false` (glTF-style) textures and
  as-is for `flipY === true`. Authority within a material is the base color map;
  disagreement warns via `onWarning`, never guesses. FBX/USDC writers inherit the
  same rule at FBX-3/USDC-2.
- `objWriter.ts` — MTL opens with `# Units: 1 unit = 1 cm (Maya convention)`
  (Decision 4 as amended); MTL now tracks **referenced** textures and
  `buildObjPackage` writes only those — lightMap (no OBJ keyword) and
  metalness-at-zero maps can no longer become orphan sidecars (keeps the 0.3.3
  no-orphan invariant structural).
- `ModelExporter.exportObjPackage` — skipped/warned textures surface as the export
  notice ("N compressed texture(s) could not be transferred; use GLB/USDZ for
  lossless PBR", no-image count, flipY disagreements). Silent drops remain forbidden.
- New fixture `test-assets/fixtures/uv-orientation-cube.glb` + generator
  `gen_uv_orientation_glb.mjs` (64×64 vertically asymmetric PNG — magenta tell at the
  image top-left, quadrant colors elsewhere; the old 8×8 checkerboard was
  vertically self-similar and could not reveal a flip). QAX-1's Blender/Maya scripts
  sample the corner through the exported vt to prove orientation end-to-end.
- 12 new tests in `tests/textureCollect.test.ts` (slot coverage, naming/de-dup,
  skips, encoder injection, both vt rules, mixed-flipY warning, MTL comment, orphan
  pruning, fixture smoke).

### FBX-1 — Binary FBX 7.4 container writer (2026-10-10)

- `src/renderer/viewer/export/fbx/properties.ts` — typed property writers
  (`bool/i32/f64/i64/str/blob` + `f32/f64/i64/i32/boolArray`), byte-level verified;
  array encoding 0 (raw) with `zlibArrayPayload` staged for post-round-trip compression.
- `src/renderer/viewer/export/fbx/container.ts` — `buildBinaryFbx`: 27-byte header
  (`Kaydara FBX Binary  \0` + `1A 00` + version 7400), 32-bit node records with exact
  `EndOffset` arithmetic, 13-byte null records, and the footer (16-byte ID
  `fabcab09 d0c8d466 b176fb83 1cf7267e`, 4 zeros + align pad so the version u32 lands on a
  16-byte offset, version, 120 zeros, magic `f85a8c6a def5d97e ece90ce3 758f290b`) —
  constants read from `test-assets/fixtures/RotationTest.fbx`, not copied from any exporter.
- `tests/helpers/fbxReader.ts` — test-only binary parser (node tree + footer fields).
- `tests/fbxContainer.test.ts` — byte-level property tests, header/footer-vs-fixture goldens,
  deep-nesting EndOffset test, 50-level round-trip, and the FBXLoader-parses-minimal-file gate.
- `scripts/validateFbxBlender.py` — headless Blender import smoke (exit-code contract).

### FBX-2 — FBX scene serializer (2026-10-10)

- `src/renderer/viewer/export/fbx/sceneSerializer.ts` — `Objects` (`Geometry` + `Model`
  nodes), OO `Connections` hierarchy, `Definitions` counts, full `GlobalSettings`
  (Y-up, `UnitScaleFactor = 1.0` per Decision 4, time span), `Documents`, `Takes`.
- Loader-contract discoveries (all verified, recorded in-code):
  - **Connection ids are `L` (i64)** — Blender's importer filters on
    `props_type[1:3] == b'LL'` and silently drops i32 connection ids.
  - **`RotationOrder = 0` + `'ZYX'`-decomposed euler angles** — FBX's `eEulerXYZ` names an
    *extrinsic* XYZ sequence, i.e. the intrinsic ZYX triple, so order 0 with a `'ZYX'`
    quaternion decomposition is what three's `getEulerOrder` **and** the DCCs expect
    (Blender's exporter writes the same combination: "we always use 'XYZ' order").
    *Corrected 2026-10-10:* the original `RotationOrder = 5` + `'XYZ'` angles round-tripped
    through three's loader but mis-rotated every DCC — see the interop fixes below.
  - three's `parseConnections` dereferences `Connections.connections` unguarded — a
    `Connections` node with zero `C` children throws; the writer always emits ≥1.
- Geometry: `Vertices` (f64) + `PolygonVertexIndex` (last-of-polygon `~idx`),
  `LayerElementNormal/UV/Color` as `ByVertice` + `Direct` (three's one-per-vertex attributes
  map 1:1), `LayerElementMaterial` `AllSame`/`ByPolygon` from groups, `Layer` binding element.
- `FBXExporter.parseAsync` assembles the full DCC skeleton — the OBJ fallback's job is gone.
- **DCC interop fixes (2026-10-10)** — the files this task produced did not actually import:
  - **Fixed file stamp (the Maya blocker).** The FBX SDK validates the header `FileId`, the
    `CreationTime` string and the footer's 16-byte id as ONE timestamp-derived stamp and,
    when they disagree, silently reads an **empty scene**: Maya 2023 imported **0 meshes**
    (only its default cameras, no warning in `maya2023imp.log`) for every file we wrote,
    while the byte-identical file carrying the fixed stamp imported the full hierarchy.
    Bisected by swapping only the 16 `FileId` bytes (`cmp -l` shows those bytes are the sole
    difference): any other value — including a genuine Maya-written pair — fails, and a
    `CreationTime` 1 ms off still imports while 1 s off does not (second granularity).
    The three constants are now the ones Blender's FBX IO writes (`_FILE_ID` / `_TIME_ID` /
    `_FOOT_ID`); its encoder documents the same SDK behaviour — "fbx has very strict CRC
    rules, all based on file timestamp … until we figure these out, write files at a fixed
    time. (workaround!)". `skeletonNodes` lost its `creationTime` option so the triple cannot
    drift apart again, and `FBX_FILE_ID` / `FBX_CREATION_TIME` / `FBX_FOOT_ID` are exported
    and asserted by a test.
  - **Nested meshes were dropped.** The walk returned at the first mesh, so a mesh parented
    under another mesh (three allows it) never reached `Objects` — Blender imported only the
    outer mesh. The walk now always descends, and a vertex-less mesh is emitted as an empty
    Null node (warning unchanged) so its children keep their world transforms. `FBXExporter`'s
    material-pairing walk had the same early return (it silently skipped every OP edge once
    the counts diverged) and now mirrors `serializeScene` exactly. A bare `Mesh` as the scene
    root also exports its geometry instead of an empty scene.
  - `Layer` `TypedIndex` is the index among layer elements **of the same type** (0 for each),
    not a running index across types — the fixture writes 0/0, and a strict reader
    (`GetLayerElementByType`) would look for a second UV/material layer.
  - The synthetic scene root is no longer named `RootNode`: every DCC owns a scene-root node
    by that name, so Maya clash-renamed ours to `RootNode_ncl1_1`.
  - **Round 2 (post-QAX-1, same day):** the QAX-1 matrix found three more DCC-visible defects in
    this path — the EXP-1 UV-orientation rule (F-1), the material→model edge having to be **OO**
    because the FBX SDK assigns no shader to an OP edge (F-2), and the never-silent notice for
    dropped `Points`/`Line`/`Camera`/`Light`/`Sprite` objects (F-3). All three are fixed in
    `export/fbx/**`; root causes, fixes and verbatim DCC output are recorded under
    *QAX-1 — Round-trip & DCC validation matrix* below.
- Gates (re-run 2026-10-10 on the files above):
  - `FBXLoader.parse` round-trips names/transforms/geometry/normals/UVs/vertex-colors —
    13 tests in `tests/fbxScene.test.ts` (10 original + 3 for these fixes: nested-mesh
    survival, bare-Mesh root, the fixed stamp).
  - `.scratch-verify/parented.fbx` (root Group → Parent Mesh → Child Mesh), Blender 5.2.2 LTS
    headless (`blender -b --python scripts/validateFbxBlender.py -- <file>`):
    `OK: mesh 'Child' verts=24 uvs=True normals=True` **and**
    `OK: mesh 'Parent' verts=24 uvs=True normals=True`.
  - Same file, Maya 2023 (`mayapy scripts/validateFbxMaya.py <file>`):
    `OK: 2 mesh(es), 8 transform(s), linear unit=cm` with
    `|Scene|group_1000001|Parent|Child` + `|Scene|group_1000001|Parent`, and world transforms
    matching the source exactly — Parent `(1.0000, 2.0000, 3.0000)`, Child
    `(1.4042, 2.2795, 2.9076)` under the parent's rotation.
  - `.scratch-verify/single.fbx`: 1 mesh in both DCCs (Blender
    `OK: mesh 'mesh_1000002' verts=24 uvs=True normals=True`; Maya
    `OK: 1 mesh(es), 7 transform(s), linear unit=cm`).
  - `npx tsx --test tests/fbxScene.test.ts tests/fbxContainer.test.ts tests/fbxMaterials.test.ts
    tests/fbxExportIntegration.test.ts tests/addonBoundary.test.ts` → **36/36 pass**;
    `npm run typecheck:addons` → 0 errors.
  - **Correction to the FBX-2 gate claim originally recorded here:** it read "the parented-cube
    file imports clean in **Blender 5.2.2 LTS** (`OK: mesh 'Child' …`) and **Maya 2023
    mayapy** (fixture control: 1 mesh, unit=cm recorded)". The Blender line was measured on the
    **single-cube** file, the Maya "1 mesh" was the `RotationTest.fbx` **fixture control** (not
    our output), and the `Child` mesh in the Blender line could not have come from the parented
    file at all — that walk dropped it. Observed truth for the parented file at that time:
    Blender imported 1 mesh (`Parent` only), Maya imported 0 meshes. The release-wide totals
    table under "Recovery pass" is the FBX-1..NAV-1 snapshot and still counts 10 FBX-2 tests.

### FBX-3 — FBX materials + textures (2026-10-10)

- `src/renderer/viewer/export/fbx/materials.ts` — `Material`/`Texture`/`Video` nodes +
  OP edges (`video→texture 'Op'`, `texture→material` by slot). PBR→Phong mapping:
  baseColor/map→`DiffuseColor`, normalMap→`NormalMap`, emissive/emissiveMap→`EmissiveColor`,
  bumpMap→`Bump`, metalness folded into `SpecularColor`, roughness→`Shininess`
  (`roughnessToShininess`: rough 0→100 mirror, rough 1→5 matte; QAX-1 calibrates),
  opacity→`Opacity`. Lossy-PBR note documented in-code.
- Both texture modes first-class: `embedTextures: true` → `Video.Content` = `R` binary
  (single-file, GLB-like); `false` → referenced `textures/<name>` + package sidecars.
- Compressed/unresolvable textures: skipped with `onWarning` — never silent.
- `tests/helpers/domShim.ts` — Node-side `document`/`URL.createObjectURL`/`Blob`/
  canvas fakes so `FBXLoader` binds textures in tests.
- 8 round-trip tests: Phong params, Shininess ordering, embedded Content bytes,
  package mode, compressed skip, OP relationships (`DiffuseColor`/`NormalMap`/`EmissiveColor`),
  multi-material.

### FBX-4 — FBX app integration + texture-mode menu (2026-10-10)

- `ModelExporter.ts` — `exportFbx` replaces `exportFbxFallback` (the "FBX export is not
  available in-engine" notice is gone); `exportModel` gained an additive `options` param.
  Embedded mode returns single-file `data`; package mode returns `model.fbx` + `textures/`.
- `export/registry.ts` — `ExporterMode` + `modes` on `ExporterDefinition` (additive; formats
  without `modes` keep one-click buttons); FBX declares `Embedded textures (single .fbx)` /
  `Package folder (.fbx + textures/)`; `warning()` fires only for animation/cameras/lights.
- `main.ts` — left-click on the FBX export button opens the anchored mode popover
  (`openExportModeMenu`, rendered on `document.body` with `position: fixed` + modal z-index
  so the sidebar's overflow cannot clip it; closes on outside-click/Escape);
  `handleExport(format, options?)` threads the choice through.
- Native menu: File → Export now lists `FBX — embedded textures…` and `FBX — package folder…`;
  `onExport(format, options?)` carries the choice through preload → renderer.


### NAV-0 — Scene bounds provider (2026-10-10)

- `src/renderer/viewer/sceneBounds.ts` — pure `splatBoundsFromRecords(buffer, stride, opts)`
  → `{ min, max }`: fixed-stride scan of the first 3 float32 per record with per-axis
  **0.5th/99.5th percentile** clipping (3DGS captures carry floaters that would blow up a
  plain min/max) + 5% pad; `plySplatBounds` for the PLY-splat path. The π-about-X mount flip
  is defined once as `SPLAT_FLIP_ANGLE`/`SPLAT_FLIP_MATRIX` (composed with
  `orientationPivot.matrixWorld` by `transformBoxCorners`), so the mount and the bounds
  cannot drift.
- `loaders/splat.ts` / `loaders/ply.ts` — bounds computed at parse time and carried on
  `SplatData` (`undefined` for pre-NAV-0 callers).
- `ViewerApp.getSceneBounds()` — union of `Box3.setFromObject(model)` and the transformed
  splat bounds; `fitCameraToModel()` now uses it, so the empty splat placeholder `Group` no
  longer swallows framing (the old early return) and the 0.3.3 per-load camera limits apply
  to splats.
- 21 tests in `tests/sceneBounds.test.ts` (percentile floater rejection, stride/tail/empty
  handling, corner transform under the flip, pad).

### NAV-1 — Navigation mode seam + viewport Traverse toggle (2026-10-10)

- `controls/NavigationController.ts` — pure + structural (no THREE, no DOM): the
  `NavigationMode { name; enable; disable; update(dt) }` seam, `NavigationManager` (owns the
  active mode), and the `CameraHandoff` helpers `orbitToTraverse` / `traverseForward` /
  `traverseToOrbit` (pivot at the closest approach of the view ray to the bounds centre,
  clamped; fallback last-distance → bounds radius → 1; pitch clamp ±89.9°).
- **Arbitration (review D1):** only the active mode advances; Orbit is the sole caller of
  `controls.update()`; damping is flushed (`enableDamping=false; update(); enableDamping=true`)
  on every switch so `_sphericalDelta`/`_panOffset` do not replay on return; `controls.enabled`
  is toggled so the OrbitControls handlers stop. `NavContext.bounds` accepts `null` (the
  ViewerApp's "no bounds" sentinel).
- `controls/traverseController.ts` — minimal fly (RMB-look + `W/A/S/D/E/Q`) with UE's own
  rule: movement keys are tracked by `KeyboardEvent.code` and **consumed only while a mouse
  button is held**, so `W` (wireframe), `A` (axes), `R`/`F`/`G` never fire mid-flight and
  pass through untouched otherwise; pointer capture, wheel/`contextmenu` `preventDefault`
  while active, blur/`visibilitychange` clear all held input. The full UE 5.8.2 binding set
  (wheel dolly/speed, LMB planar, MMB pan, Alt-chords, transient pointer lock) is NAV-2.
- `ViewerApp.ts` — the rAF site now calls `navigation.update(delta)` (was
  `controls.update()`); `setNavigationMode`/`getNavigationMode`; `refreshNavBounds()` publishes
  the scene bounding sphere to the seam on load/clear.
- `index.html` — `#ctrl-traverse` `.ctrl-btn` in `#viewport-controls`, a `#nav-mode-status`
  line, and a Traverse section in the Help modal. `main.ts` — toggle wiring (`active` class +
  status text) and `#ctrl-rotate` disabled while Traverse owns the camera. `app.css` — reuses
  the existing `.ctrl-btn.active` / `.ctrl-btn:disabled` styles.
- 23 tests: `tests/cameraHandoff.test.ts` (16) + `tests/navigationManager.test.ts` (7) —
  pitch clamp, direction preservation, closest-approach pivot, distance fallback; Traverse
  never calls `controls.update()`, a switch reproduces the pre-switch pose, damping flushed,
  an idle Traverse frame leaves the pose unchanged.

### Recovery pass (2026-10-10)

Post-crash audit (no VCS in this tree): NAV-0/NAV-1 had landed but were unlogged, and four
type errors remained in the files the NAV work touched. Fixed: `main.ts:353,517` typed
`getElementById(...)` as `HTMLButtonElement` before `.disabled`; `NavContext.bounds` widened to
`NavBounds | null` so the ViewerApp's `null` sentinel type-checks. Root `tsc` back to the 14
pre-existing errors (renderer-only; neither `typecheck` nor `typecheck:addons` covers it).
Crash debris removed: `.nav1_line313.txt`, `.scratch/usdref/` (a `404: Not Found` fetch).

| Gate | Result (2026-10-10) |
|---|---|
| `npx tsx --test tests/*.test.ts` | **251/251 pass** (159 pre-existing + 6 EXP-0 + 12 EXP-1 + 8 FBX-1 + 10 FBX-2 + 8 FBX-3 + 4 FBX-4 + 21 NAV-0 + 23 NAV-1) |
| `npm run typecheck` (electron) | 0 errors |
| `npm run typecheck:addons` | 0 errors |
| Root `tsc -p tsconfig.json --noEmit` | 14 pre-existing errors (renderer only; not part of the gate — EXP-0's `typecheck:addons` covers the new code) |
| `npm run build` (vite: renderer + main + preload) | clean, all bundles emitted |

### USDC-1 — USDC crate container writer (2026-10-10)

- `src/renderer/viewer/export/usdc/crate/` — the 0.7.0 container writer, split as
  `byteio.ts` (growable little-endian writer), `lz4.ts` (**stored** LZ4: one literal-only
  block behind TfFastCompression's single-chunk `0x00`), `intcodec.ts` (**stored** integer
  coding: `commonValue 0`, every 2-bit code `3`, deltas from the previous value, buffer
  `numInts·4 + ((numInts·2+7)>>3) + 4`), `tokens.ts` (deduped table, seeded with OpenUSD's
  `;-)` sentinel + empty token), `strings.ts`, `fields.ts` (ValueRep: type byte at bits 48-55,
  inlined bit 62, absolute file offset in the low 48 bits), `fieldsets.ts`, `specs.ts`,
  `paths.ts` (port of OpenUSD's `_BuildCompressedPathDataRecursive` — jumps `-2/-1/0/>0`,
  property token indices negated), `header.ts` (88-byte bootstrap, magic + `{0,7,0}`,
  u64 TOC offset at byte 16; TOC = u64 count + `16-byte name + u64 start + u64 size`),
  `assembler.ts` (values area between bootstrap and sections, TOC last, bootstrap patched),
  `minimal.ts` (`buildMinimalCrate` + `sanitizePrimName`).
- `src/renderer/viewer/export/usdc/USDCExporter.ts` — `parseAsync(object, options)` now
  returns a crate holding one empty `Xform` `/Root` with `defaultPrim`; `metersPerUnit`
  from the option (default 1) and `upAxis = "Y"` are **authored**, not left to USD's
  fallbacks (see the gate note below).
- `scripts/validateUsdCore.py` (emits through `npx tsx`) + `scripts/emitUsdcCrate.ts`
  (CLI wrapper over `USDCExporter.parseAsync`).
- `tests/usdcCrateWriter.test.ts` — 15 tests: test-only reference decoders (LZ4 block +
  TfFastCompression framing, integer coding), bootstrap/TOC bytes, ValueRep bit layout,
  section framing, and full-container round-trips through the vendored `USDCParser` and the
  `usdLoader`/`USDComposer` path.
- Format facts verified against OpenUSD's own output, not assumed: the PATHS table triple
  (`pathIndices`/`elementTokenIndices`/`jumps`) is asserted equal to the arrays decoded from
  a crate OpenUSD wrote for the same prim+property tree (`[0,1,5,6,2,3,4]` / `[-1,5,0,0,0,-2,-2]`);
  the pre-section value area (`primChildren` at 88, the `metersPerUnit` double at 100) matches
  OpenUSD's own layout; array sizes are u64 at ≥ 0.7 and the pre-section value offsets are
  absolute file offsets.
- **Gate — OpenUSD 26.8 (`usd-core`) verdict, verbatim:**
  `crate: %TEMP%\usdc-validate-*\crate.usdc (757 bytes)` ·
  `defaultPrim: '/Root'` · `metersPerUnit: 1.0` · `upAxis: Y` ·
  `prims: /Root Xform Sdf.SpecifierDef` · flattened `.usda` → `def Xform "Root" { }` ·
  `validation suite: UsdValidation (28 registered validators)` ·
  **`OK: crate opens, compliance is clean, flattened stage shows /Root`** (exit 0).
  Same clean verdict for `--meters-per-unit 0.01` and `--prim "My Asset"` (→ `/My_Asset`).
- **Deviations recorded:** (1) `pxr.UsdUtils.ComplianceChecker` is **absent** from usd-core
  0.26.8 — the script prefers it when present and otherwise runs its successor suite
  (`UsdValidation.ValidationRegistry` + `ValidationContext`, selected by name), which is what
  produced the verdict above; (2) version 0.7.0 draws USD's *deprecation warning* (assets
  below 0.8.0), which is a notice, not a failure; (3) `usdGeomValidators:StageMetadataChecker`
  errors when `metersPerUnit`/`upAxis` are un-authored — OpenUSD's own minimal export fails
  that check, so the writer authors both.
- Gates: `npx tsx --test tests/usdcCrateWriter.test.ts tests/usdCrate.test.ts tests/addonBoundary.test.ts`
  → **22/22 pass**; `npm run typecheck:addons` → 0 errors.

### USDC-2 — USDC schema serializer (2026-10-10)

- **ValueRep inventory first, from a crate OpenUSD itself wrote** (`.scratch-verify`
  probes now removed; method recorded here): `upAxis`/`defaultPrim`/`typeName`/`info:id`/
  `interpolation` = Token scalar **inlined**; `metersPerUnit` = Double scalar inlined;
  `specifier` = Specifier inlined; `variability` = Variability inlined; **`inputs:file` =
  AssetPath scalar inlined (a token index)**; `inputs:roughness`-style floats = Float scalar
  inlined (float32 bits); `color3f` = Vec3f scalar at a file offset (12 raw floats);
  `matrix4d` = 16 row-major f64; `primChildren`/`properties` = TokenVector **scalar** (the
  array bit is *not* set for container types) at a file offset with `u64 count + u32 indices`;
  `points`/`normals`/`extent`/`displayColor` = Vec3f **ARRAY** bit + `u64 count + raw floats`;
  `faceVertex*` = Int array bit + `u64 count + i32`; `primvars:st` = Vec2f array;
  `targetPaths`/`connectionPaths` = PathListOp scalar = `u8 flags (0x03 = make-explicit +
  explicit items) + u64 count + u32 path indices` (13 bytes for one target);
  `apiSchemas` = TokenListOp scalar = `u8 0x20 (prepend) + u64 count + u32 token indices`;
  `uniform string inputs:varname` = **String** inlined, an index into the STRINGS table
  (which holds token indices) — a `token` here trips `usdShadeValidators:ShaderSdrCompliance`.
- `crate/fields.ts` — `FieldType` completed (Float/String/Matrix4d/Vec2f/Vec3f/TokenListOp/
  PathListOp/Variability), the ValueRep **array bit (bit 63)** added, and the new value kinds
  (`float`, `string`, `assetPath`, `vec3f`, `matrix4d`, `intArray`, `floatArray`,
  `vec2fArray`, `vec3fArray`, `pathListOp`, `tokenListOp`); array payloads carry their
  `u64 count`, `planFields` takes a `PlanContext` (`StringTable` + path-index lookup).
- `crate/strings.ts` — `StringTable` (deduped token indices) feeding the STRINGS section;
  `crate/specs.ts` — `SpecType.Attribute = 1`, `Relationship = 8`; `crate/layer.ts` (new) —
  generic `LayerBuilder`: `addPrim` / `addAttribute` / `addRelationship` / `addApiSchema` /
  `addStageMetadata`, computing `primChildren`, `properties` and `apiSchemas` itself and
  emitting fields in OpenUSD's own order. `crate/minimal.ts` is now the degenerate case of
  the same builder (byte-identical output; the USDC-1 tests still pass unmodified).
- `src/renderer/viewer/export/usdc/sceneSerializer.ts` (new) — THREE scene → prim tree:
  `Xform` prims with `xformOp:transform` (identity omitted) + uniform `xformOpOrder`;
  `Mesh` prims with `points` / `faceVertexCounts` / `faceVertexIndices` / `extent` (computed)
  / `normals` / `primvars:st` / `primvars:displayColor` (+ `displayOpacity` for RGBA colors);
  `/Root/Looks/<Material>` with a `UsdPreviewSurface` shader, `UsdUVTexture` + `UsdPrimvarReader_float2`,
  `wrapS/T`, the `outputs:surface` terminal and `MaterialBindingAPI` bindings; multi-material
  meshes partition faces into `GeomSubset`s (`subsetFamily:materialBind:familyType = "partition"`).
- **Interpolation (deviation from the plan's parenthetical):** `normals`/`primvars:st`/
  `displayColor` are authored `vertex`, not `faceVarying` — three's attributes are
  one-per-vertex and `vertex` is the USD-valid per-point mapping, whereas faceVarying would
  expand every attribute to one value per face corner (up to 3× data at the 12M-tri budget)
  for identical shading. Same reasoning the plan explicitly blessed for FBX-2's `ByVertice`.
- **UV orientation (EXP-1 contract):** PNGs ship unflipped and `st` carries `v' = 1 − v`
  when the mesh's flipY authority is `false` (glTF/top-origin); a material whose own maps
  disagree is warned about, and `bumpMap`/`lightMap` (no UsdPreviewSurface input) are reported
  as dropped rather than mis-wired. Points/Lines/cameras/lights and empty meshes are reported
  through `onWarning` — never silent.
- `tests/usdcScene.test.ts` (8 tests) — FBX-2's parented/rotated/scaled cube + vertex colors,
  `textured-cube.glb`, a multi-material panel: full spec-path inventory, transforms, mesh
  attributes, the shader graph, `st` flipping, warning coverage; re-import through the app's
  `usdLoader`/`USDComposer` path (names survive, geometry arrives expanded per corner);
  plus two OpenUSD-oracle tests (flattened prim tree, `metersPerUnit`, binding targets,
  `inputs:varname == "st"`, and the repo's compliance script).
- **Deviation recorded:** the vendored `USDCParser` indexes the STRINGS section from the
  section start (count word included), so it decodes a `String` value one entry early (it
  returns `''` for `inputs:varname`); OpenUSD reads `'st'` correctly, so the value is asserted
  through the oracle. `loaders/usd/*` is vendored and was not touched.
- **Gate — OpenUSD 26.8 verdict, verbatim:**
  `scene check: 3 Mesh prim(s)` · `/Scene/Parent/Cube points=24 faces=12 indices=36 normals=vertex`
  · `/Scene/Panel -> 2 partitioned GeomSubset binding(s)` · `scene check: 4 prim(s) with a
  resolved material binding` · `validation suite: UsdValidation (28 registered validators)` ·
  **`OK: crate opens, compliance is clean, flattened stage shows /Scene`** (exit 0).
- `scripts/emitUsdcCrate.ts --scene` now exports a smoke scene (+ its `textures/` sidecar,
  the package layout) and `scripts/validateUsdCore.py --scene` validates it, asserting mesh
  attribute consistency, `vertex` st interpolation, resolvable material bindings and a
  `UsdPreviewSurface` source per bound material; `--crate` no longer applies the emitter's
  `/Root` name expectation (that is a property of the emitter, not of a crate).

### USDC-3 — USDC app integration + filter fix (2026-10-10)

- `ModelExporter.ts` — `case 'usdc'` → `exportUsdc()`: a real crate; the layer references
  textures externally, so a scene that actually resolves one becomes a package
  (`model.usdc` + `textures/`) and everything else — untextured or vertex-colored, the
  common case — is a **single-file `model.usdc`** result on the `saveExportFile` path.
  `exportUsdPackage` (ASCII) lost its `usdc` branch: the dead "USDC export requires OpenUSD"
  notice is gone, and `case 'usd'` stays the readable ASCII sibling.
- `src/main/exportFilters.ts` — `usdc: { name: 'USD Scene (Crate, binary)', extensions: ['usdc'] }`
  (the single-file path now reaches it; extensions are unique across the table again).
- `export/registry.ts` — USDC runs the real exporter through the same warning mechanism as
  FBX-4 (`droppedContentWarning(label)` shared by both: animation / cameras+lights); other
  drops (compressed or image-less textures, unsupported texture slots, non-mesh objects)
  arrive through the exporter's `onWarning` and land in the result `notice`.
- Tests: `tests/usdcExportIntegration.test.ts` (9 — single-file vs package, `PXR-USDC` magic,
  PNG sidecar, vendored-parser round-trip, honest notices for bump maps / compressed textures
  / lights); `tests/exporterRegistry.test.ts` (+USDC registry assertions);
  `tests/exportFormats.test.ts` — the pinned `usd`-duplicate allowance and the
  "pinned to the documented bug" test are **deleted**, replaced by
  `fbx → ['fbx']` and `usdc → { name: 'USD Scene (Crate, binary)', extensions: ['usdc'] }`.
- `tests/helpers/domShim.ts` — the fake image element now invokes its `load` listeners with
  the element as `this` (three's `ImageLoader` calls `onLoad(this)`), so loader-borne
  textures really bind in Node.
- Gates: `npx tsx --test tests/usdcScene.test.ts tests/usdcExportIntegration.test.ts tests/usdcCrateWriter.test.ts tests/usdCrate.test.ts tests/exporterRegistry.test.ts tests/exportFormats.test.ts tests/addonBoundary.test.ts`
  → **49/49 pass**; `npm run typecheck:addons` → 0 errors; `npm run typecheck` (electron) →
  0 errors; `npm run build` → clean; `scripts/validateUsdCore.py --scene` → compliance clean.

### QAX-1 — Round-trip & DCC validation matrix (2026-10-10)

- `tests/exportRoundTrip.test.ts` (**new**, 15 tests) — the 7 source scenes × {fbx, usdc}
  matrix: plain cube, parented hierarchy, `textured-cube.glb`, `uv-orientation-cube.glb`,
  multi-material, vertex-colored, and the point-cloud PLY fixture (`points.ply` through the
  app's own `ply` loader). Every cell exports through `exportModel` and re-imports through the
  app's **real** loader path — `loaders/fbx.ts` (three's `FBXLoader`) and `loaders/usd.ts` (the
  vendored `USDCParser`/`USDComposer` for crates) — then asserts the format magic, surviving
  node names, imported mesh names + vertex counts (both importers expand to polygon-vertex
  soup), normals, world transforms, material names / `material:binding` targets / GeomSubset
  partitions, UV and vertex-color attributes, and the honest notices. `domShim` supplies the
  DOM `FBXLoader` needs to bind embedded textures in Node.
- `scripts/emitQaxFixtures.ts` (**new**) — emits the matrix artifacts the headless DCC scripts
  consume (`<out>/<id>/model.fbx` with embedded `Video.Content`, `<out>/<id>/model.usdc` +
  `textures/<name>.png`). It reads the GLB fixtures' JSON+BIN chunks directly instead of through
  `GLTFLoader`: Node has no image pipeline and the DCC pixel check needs the fixtures' **real**
  PNG bytes next to the layer.
- `scripts/qaxPixel.py` (**new**) — shared DCC-side helpers: `--`-argument parsing, a
  pure-Python PNG reader (mayapy ships no third-party modules) and the **geometry-anchored**
  orientation check. UV values alone cannot prove orientation (the unit square maps onto itself
  under a V flip), so the check anchors on geometry: the fixture's +X face carries source UVs
  (0,0),(1,0),(1,1),(0,1), so after a correct export its four corners must sample the marked
  quadrants. The script reads each loop's *own* UV off the imported mesh and samples the
  DCC-loaded texture at it, so a forgotten V flip reports the exact mirror diagnosis instead of
  passing tautologically. Triangles are handled (the +X quad arrives triangulated in every DCC).
- `scripts/validateFbxBlender.py` (**extended**) — mesh/material/texture counts, observed unit
  and per-mesh size, `--expect-meshes/-materials/-textures/-unit` assertions, and
  `--pixel-sample`; version-tolerant across Blender 4.4 / 4.5 / 5.2 (verified on all three);
  non-zero exit on any failed expectation.
- `scripts/validateFbxMaya.py` (**extended**) — the same for Maya 2023 `mayapy`: mesh/transform
  counts, **assigned** shader + file-texture counts, observed linear unit, world bounding-box
  size, `--pixel-sample`, and `--expect-*` assertions with a non-zero exit.
- `scripts/validateUsdBlender.py` (**new**) — Blender headless USD import: mesh/material/image
  counts, Principled shader check, and the same geometry-anchored pixel sample for the USD side.
- `scripts/validateUsdCore.py` (**extended**) — `--crate`/`--scene` keep their behaviour and
  gained explicit `metersPerUnit`/`upAxis` assertions; **new `--matrix DIR`** walks every
  `<id>/model.usdc` and asserts the prim tree (defaultPrim resolves to an `Xform`, every prim
  lives under it, Mesh point/face/index topology, `st` interpolation), units + up axis,
  resolvable material bindings with a `UsdPreviewSurface` source, texture references that
  resolve next to the layer, and runs OpenUSD's validation suite per artifact.

**Findings — fixed 2026-10-10** (the exporters were frozen while QAX-1 measured them; the three
defects below were then repaired in `export/fbx/**` and the whole matrix re-run — see the
tables and verbatim evidence underneath):

- **F-1 · The FBX writer ignored the EXP-1 UV orientation contract** — **fixed.** OBJ and USDC
  apply `v' = 1 - v` for a top-origin (`flipY === false`) texture; FBX wrote `st` as stored, so
  every glTF-sourced asset was **vertically mirrored** in Maya 2023 and Blender 4.4/4.5/5.2 and
  in three's own reload (the pixel sample failed with
  `the +X face's (x max, y min, z min) corner samples the blue quadrant instead of the magenta mark`).
  *Fix:* `fbx/materials.ts` gains `meshFlipY(material, onWarning)` — the same authority value
  `objWriter` calls `auth.flipY` and USDC's `meshFlipsV` returns: the first texture across the
  mesh's FBX-exportable slots (base color first, `PBR_TO_PHONG_SLOTS` order) decides; a material
  whose own maps disagree is warned about, never guessed; no exportable texture → three-native
  bottom origin. `sceneSerializer.uvLayer` writes `v' = 1 - v` when it is `false`.
- **F-2 · Maya 2023 imported no material and no texture from our FBX** — **fixed.** The
  structural diff recorded here was the root cause: DCC writers connect a material to its model
  with an **OO** connection, and the FBX SDK resolves material assignment through it, so our
  `OP <materialId> <meshModelId> ''` edge was ignored — which is also why the embedded
  `Video.Content` was never extracted (no material → no file texture to hang it on).
  *Fix:* `FBXExporter` emits `OO <materialId> <modelId>` through the shared `oo()` helper, one
  edge per material in material-array order — exactly the order the `LayerElementMaterial`
  `ByPolygon` indices address (three's loader pairs them the same way). OP stays for property
  edges only (texture→material, video→texture). Maya now reports assigned shaders and file
  textures for every artifact.
- **F-3 · The FBX writer was silent about a dropped `Points` object** — **fixed.** The walk now
  warns for `Points`/`Line`/`Camera`/`Light`/`Sprite` children **and** for a bare unsupported
  scene root, with the same wording USDC uses:
  `Object '<name>' (<type>) was not exported: FBX export covers meshes, materials and hierarchy
  (the node is kept as an empty transform).` The node still reaches `Objects` as an empty Null
  so its transform — and its children's world transforms — survive; only the geometry is gone.
  The registry's `accepts(caps)` gate still keeps the export panel honest *before* an export runs.

## Verification

### QAX-1 — automated in-process round-trips

`npx tsx --test tests/exportRoundTrip.test.ts` → **15/15 pass** (7 sources × {fbx, usdc}, plus
the never-silent check). Per cell, asserted through the app's real import path:

| Source | fbx | usdc | Asserted facts |
|---|---|---|---|
| plain cube (2³) | PASS | PASS | node `Cube`; 36 expanded verts; normals; world (0,0,0); FBX material `Plain` / USDC binding → `/Root/Looks/Plain` |
| parented hierarchy | PASS | PASS | nodes `Parent` + `Cube`; child world (0.5, 2.5, 2.5) = T·Ry(π/2)·S2; USDC parent `xformOp:transform` present |
| `textured-cube.glb` | PASS | PASS | node `TexturedCube`; UVs; FBX embedded `Video.Content` binds `material.map` + material `Checker`; USDC `inputs:file = textures/Checker_base.png`, binding → `/Looks/Checker` |
| `uv-orientation-cube.glb` | PASS | PASS | USDC `primvars:st` = the flipped set `{(0,0),(0,1),(1,0),(1,1)}` with `vertex` interpolation; FBX writes `v' = 1 - v`, and the check anchors on geometry: the +X face's `(x max, y min, z min)` corner must arrive at `uv (0, 1)` (the magenta quadrant) |
| multi-material panel | PASS | PASS | FBX material slots `['Slate','Copper']`; USDC `GeomSubset` partition with both `material:binding` targets |
| vertex-colored cube | PASS | PASS | FBX imports a `color` attribute; USDC authors `primvars:displayColor` (72 floats) |
| point-cloud PLY (`points.ply`) | PASS | PASS | no geometry invented by either writer; both notices name the dropped `Points` (`… (Points) was not exported: …`) |

### QAX-1 — headless DCC / OpenUSD matrix

Artifacts: `npx tsx scripts/emitQaxFixtures.ts --out .scratch-verify/qax` (plain, parented,
multi-material, vertex-colored, textured, uv-orientation → `model.fbx` (embedded) +
`model.usdc` + `textures/`).

| Artifact | Checker | Verdict | Observed |
|---|---|---|---|
| `model.fbx` (plain, parented, vertex-colored) | Maya 2023 `mayapy` | **PASS** (exit 0) | 1 mesh, `unit=cm`, `SHADERS assigned=1` (`Plain` / `Steel` / `Paint`), world size 2/2/2 (2 units = 2 cm, numbers unchanged) |
| `model.fbx` (multi-material) | Maya 2023 | **PASS** (exit 0) | 1 mesh with **2** assigned shaders `['Slate', 'Copper']` (was 0 — F-2) |
| `model.fbx` (textured) | Maya 2023 | **PASS** (exit 0) | 1 mesh, `SHADERS assigned=1 ['Checker']`, **1** file texture (was 0 shaders / 0 textures — F-2) |
| `model.fbx` (uv-orientation) | Maya 2023 | **PASS** (exit 0) | `SHADERS assigned=1 ['Orientation']` + 1 file texture (F-2) **and** the pixel sample passes: all four +X corners on their marked quadrants (was vertically mirrored — F-1) |
| `model.fbx` (all six) | Blender 4.4 / 4.5 / 5.2.2 | **PASS** (exit 0) | e.g. 1 mesh / 1 material / 1 texture, `linear_unit=m`, object scaled ×0.01 (cm→m), texture extracted to `model.fbm/` |
| `model.fbx` (uv-orientation, `--pixel-sample`) | Blender 4.4 / 4.5 / 5.2.2 | **PASS** (exit 0) | `uv(0,1)` at the `(x max, y min, z min)` corner → magenta; all four corners on their marked quadrants (was **vertically mirrored** on all three versions — F-1) |
| `model.usdc` (all six) | **OpenUSD 26.8** (`usd-core`, `--matrix`) | **PASS** (exit 0) | each artifact: `metersPerUnit: 1.0 upAxis: Y`, 1 Mesh, 1 resolved material binding with a `UsdPreviewSurface` source, 0 validator errors, texture references resolve next to the layer |
| `model.usdc` (all six) | Blender 4.4 / 4.5 / 5.2.2 | **PASS** (exit 0) | 1 mesh + material slots (2 for the multi-material panel), materials import as Principled, geometry unscaled (meters) |
| `model.usdc` (uv-orientation, `--pixel-sample`) | Blender 4.4 / 4.5 / 5.2.2 | **PASS** (exit 0) | `uv(0,1)` at the `(x max, y min, z min)` corner → magenta; all four corners on their marked quadrants |
| vertex-colored `model.fbx` / `model.usdc` | Maya + Blender | PASS / PASS | colors are authored (`LayerElementColor` / `primvars:displayColor`); Maya reports the geometry **and** its shader (`SHADERS assigned=1 ['Paint']` — F-2 fixed) |
| point-cloud source | export panel / `exportModel` | registry-gated | FBX + USDC have no `Points` primitive; **both** warn and name the object (F-3 fixed); the registry still disables both buttons for point clouds before an export runs |
| exported files | AssetViewer reload | PASS | the in-process matrix re-imports every cell through the app's loader path |

Verbatim evidence (`scripts/validateUsdCore.py --matrix .scratch-verify/qax`, exit 0):

```
--- matrix artifact uv-orientation (…\.scratch-verify\qax\uv-orientation\model.usdc)
  uv-orientation metersPerUnit: 1.0 upAxis: Y
  uv-orientation /Scene/UVProbe -> /Scene/Looks/Orientation (surface UsdShade.Shader(Usd.Prim(</Scene/Looks/Orientation/Shader>)))
  uv-orientation meshes=1 resolved material binding(s)=1
  uv-orientation texture reference textures/Orientation_base.png -> resolved (…\.scratch-verify\qax\uv-orientation\textures\Orientation_base.png)
  uv-orientation validation suite: UsdValidation (28 registered validators) (0 error(s), 0 warning(s))
OK: every matrix artifact opens, declares Y-up meters, and binds resolvable materials
```

Verbatim (`Blender 5.2.2 -b --python scripts/validateFbxBlender.py -- …/uv-orientation/model.fbx --expect-meshes 1 --expect-materials 1 --expect-textures 1 --expect-unit m --pixel-sample`, **exit 0** after the F-1 fix; the same command exits 0 on Blender 4.4 and 4.5, and all six FBX artifacts exit 0 on all three versions):

```
IMPORT object(s)=2 mesh(es)=1 material(s)=1 texture(s)=1
UNIT system=METRIC scale_length=1.0 linear_unit=m
MESH 'UVProbe' verts=24 uvsets=1 normals=True material_slots=1 size=(0.0200,0.0200,0.0200)
TEXTURE 'Orientation_base' size=64x64 source=FILE filepath='…\uv-orientation\model.fbm\Orientation_base.png'
  corner(+1,-1,-1) uv(0.0000,1.0000) rgb(1.000,0.000,1.000) magenta
  corner(+1,-1,+1) uv(0.0000,0.0000) rgb(0.000,0.000,0.784) blue
  corner(+1,+1,-1) uv(1.0000,1.0000) rgb(0.000,0.784,0.000) green
  corner(+1,+1,+1) uv(1.0000,0.0000) rgb(1.000,1.000,0.000) yellow
PIXEL-SAMPLE OK: the +X face's corners land on their marked quadrants
OK: FBX imported; expectations met
```

(Before the fix this run exited 1 with
`FAIL: PIXEL-SAMPLE FAIL: texture is VERTICALLY MIRRORED - the +X face's (x max, y min, z min) corner samples the blue quadrant instead of the magenta mark`
and the corners swapped: `corner(+1,-1,-1) uv(0.0000,0.0000) … blue`.)

Verbatim (`Blender 5.2.2 -b --python scripts/validateUsdBlender.py -- …/uv-orientation/model.usdc --pixel-sample --expect-meshes 1 --expect-materials 1 --expect-textures 1`, **exit 0**):

```
IMPORT object(s)=1 mesh(es)=1 material(s)=1 texture(s)=1
UNIT system=METRIC scale_length=1.0
MESH 'UVProbe' verts=24 uvsets=1 normals=True material_slots=1 size=(2.0000,2.0000,2.0000)
TEXTURE 'Orientation_base.png' size=64x64 source=FILE filepath='…\uv-orientation\textures\Orientation_base.png'
MATERIAL 'Orientation' nodes=True shader=Principled
  corner(+1,-1,-1) uv(0.0000,1.0000) rgb(1.000,0.000,1.000) magenta
  corner(+1,-1,+1) uv(0.0000,0.0000) rgb(0.000,0.000,0.784) blue
  corner(+1,+1,-1) uv(1.0000,1.0000) rgb(0.000,0.784,0.000) green
  corner(+1,+1,+1) uv(1.0000,0.0000) rgb(1.000,1.000,0.000) yellow
PIXEL-SAMPLE OK: the +X face's corners land on their marked quadrants
OK: USD imported; expectations met
```

Verbatim (`mayapy scripts/validateFbxMaya.py …/textured/model.fbx --expect-meshes 1
--expect-materials 1 --expect-textures 1 --expect-unit cm`, **exit 0** after the F-2 fix; before
it the same run exited 1 with `SHADERS assigned=0 []`, `materials=[]` and
`FAIL: expected 1 material(s), assigned 0` / `FAIL: expected 1 texture(s), assigned 0`):

```
IMPORT mesh(es)=1 transform(s)=6 linear unit=cm
MESH |Scene|TexturedCube|TexturedCubeShape verts=24 uvsets=1 materials=['Checker'] size=(2.0000,2.0000,2.0000)
SHADERS assigned=1 ['Checker']
TEXTURE TextureFBXASC0355000001 file='Checker_base.png'
OK: FBX imported; expectations met
```

Verbatim (`mayapy scripts/validateFbxMaya.py …/uv-orientation/model.fbx --expect-meshes 1
--expect-materials 1 --expect-textures 1 --expect-unit cm --pixel-sample --texture
…/textures/Orientation_base.png`, **exit 0** after the F-1/F-2 fixes):

```
IMPORT mesh(es)=1 transform(s)=6 linear unit=cm
MESH |Scene|UVProbe|UVProbeShape verts=24 uvsets=1 materials=['Orientation'] size=(2.0000,2.0000,2.0000)
SHADERS assigned=1 ['Orientation']
TEXTURE TextureFBXASC0355000001 file='Orientation_base.png'
PIXEL-SAMPLE image=…/uv-orientation/textures/Orientation_base.png (64x64)
PIXEL-SAMPLE OK: the +X face's corners land on their marked quadrants
OK: FBX imported; expectations met
```

Maya's `--texture` fallback is used because headless `mayapy` never extracts the embedded
`Video.Content`, so the `file` node points at the relative `Orientation_base.png` while the
sidecar sits in `textures/`; the file it samples is byte-identical to what the FBX carries.
Without `--pixel-sample`, the textured cell needs no `--texture`. Maya prints an unrelated
`MASH/scripts/userSetup.py IndentationError` at `maya.standalone.initialize()` before any of our
output — pre-existing environment noise, not from these scripts.

Units, as observed (Decision 4 as amended): FBX declares `UnitScaleFactor = 1.0` (1 unit = 1 cm)
and geometry numbers arrive unchanged in Maya (`size=(2.0000,2.0000,2.0000)` for a 2-unit cube,
`linear unit=cm`), while Blender converts the same file ×0.01 into metres (`size=(0.0200,…)`,
`linear_unit=m`). USDC declares `metersPerUnit = 1` / `upAxis = Y` and arrives unscaled in both
Blender and OpenUSD.

### QAX-1 — gates

| Gate | Result |
|---|---|
| `npx tsx --test tests/exportRoundTrip.test.ts` | **15/15 pass** |
| `npm run typecheck:addons` | 0 errors |
| `npm run typecheck` (electron) | 0 errors |
| simulated `typecheck:addons` including the new test (`tsconfig.addons.json` + `tests/exportRoundTrip.test.ts`, temporary config removed) | 0 errors |
| `npx tsx --test tests/fbxScene.test.ts tests/fbxContainer.test.ts tests/fbxMaterials.test.ts tests/fbxExportIntegration.test.ts tests/exportRoundTrip.test.ts tests/addonBoundary.test.ts` | **54/54 pass** (re-run after the F-1/F-2/F-3 fixes: 36 FBX + 15 matrix + 3 new unit tests — the UV authority, the flipY-disagreement warning, the never-silent drop) |
| `npx tsx scripts/emitQaxFixtures.ts --out .scratch-verify/qax` + the 12 DCC cells above | **all exit 0** (re-run after the fixes; `blender 4.4/4.5/5.2` × 6 artifacts, `mayapy` × 6 artifacts) |
| `scripts/validateUsdCore.py --crate …/plain/model.usdc` · `--scene` · `--matrix .scratch-verify/qax` | **exit 0** · **exit 0** · **exit 0** |

### REL-10 — release (2026-10-10)

- `package.json` → **0.4.0**.
- Roadmap Phase 2.75 / 2.8 marked **shipped 0.4.0**; open questions reconciled (no Shift
  boost — stay UE-exact; gamepad mapping as tabled; one Settings window; NAV-0 shipped).
- Crash/probe scratch removed (`.scratch-verify/`, the `.scratch-*` OpenUSD references); the
  DCC matrix regenerates with `npx tsx scripts/emitQaxFixtures.ts --out <dir>`.

| Gate | Result (2026-10-10) |
|---|---|
| `npx tsx --test tests/*.test.ts` | **360/360 pass** |
| `npm run typecheck` (electron) | 0 errors |
| `npm run typecheck:addons` | 0 errors |
| Root `tsc -p tsconfig.json --noEmit` | 14 pre-existing errors (renderer only; not part of the gate — `typecheck:addons` covers the new code) |
| `npm run build` (vite: renderer + main + preload) | clean, all bundles emitted |
| Blender 4.4 / 4.5 / 5.2.2 + Maya 2023 headless (6 FBX + 6 USDC artifacts) | all exit 0, incl. the geometry-anchored UV pixel sample in both DCCs |
| OpenUSD 26.8 `validateUsdCore.py --crate` / `--scene` / `--matrix` | exit 0 / 0 / 0 |
| Renderer UI smoke (headless Chromium, stubbed `electronAPI`) | Traverse toggle flips the status line + disables auto-rotate; Settings modal opens; gamepad toggle persists `assetviewer.settings.v1`; 0 page errors |
