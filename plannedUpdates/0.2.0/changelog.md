# AssetViewer 0.2.0 — Compatibility Upgrade

Completes the 0.2.0 plan (`plannedUpdates/0.2.0/plan.md`): representation-aware asset handling, 5 new import formats, 2 new export formats, complete glTF decoder support, capability-gated export UX, and a packaged release verified end-to-end.

## New import formats

- **STL** (ASCII + binary) — `STLLoader`; polycount stats, triangulated view.
- **PLY** (ASCII + binary) — header classification into **mesh / point-cloud / splat-detect** (`plyClassify.ts`):
  - meshes → `PLYLoader`; point clouds → `THREE.Points` with vertex colors;
  - Gaussian-splat PLY (opacity property present) is detected and rejected with a friendly message (splat pipeline lands in 0.3.0).
- **3MF** — `3MFLoader`, incl. vertex-color files.
- **DAE (Collada)** — `ColladaLoader`, best-effort (polygon-parse fixtures verified).
- **3DS** — `TDSLoader`, best-effort; textures resolved via `model://` sidecar serving.

## Export formats (new)

- **STL** — ASCII writer with correct triangle winding; lossy-confirm prompt when textures/vertex colors/animation/cameras/lights would be dropped.
- **PLY** — mesh via `PLYExporter`; **point clouds get a dedicated ASCII PLY writer** (`export/ply.ts`) with vertex colors, since three's exporter ignores `THREE.Points`. PLY warns when textures/animation are lost.

## Asset representation + capability-gated export UX

- `AssetKind` / `AssetCapabilities` / `LoadedAsset` model (`assetModel.ts`); loader + exporter **registries** replace hard-coded extension if/else chains.
- Export panel is registry-driven: **visible-but-disabled** buttons (dashed outline + per-format tooltip reason) for incompatible representations; point clouds may only export to PLY.
- Lossy exports (STL/PLY) surface an inline hint **plus** a styled confirm modal ("Export as STL?").
- Export progress overlay: viewport goes B&W, "Preparing export" popup with looping progress bar; flood-clicks locked via `isExporting` guard.

## glTF decoder completeness

- `buildGltfLoader(manager, renderer?)` wires **Draco + Meshopt + KTX2/BasisU**:
  - Meshopt decoder is fully self-contained (wasm embedded);
  - KTX2 transcoder shipped at `public/basis/` (`basis_transcoder.{js,wasm}`), wired only when a renderer is available (GPU feature detection).
- **Latent bug fixed:** CSP blocked all WebAssembly compilation (`script-src 'self'` rejected `wasm-unsafe-eval`) — would have broken Draco/KTX2 too. CSP now `script-src 'self' 'wasm-unsafe-eval'` (wasm only, no arbitrary eval).
- New devDependency `meshoptimizer` for fixture encoding (test round-trip + M7 corpus).

## Point-cloud viewer essentials (M3)

- Point-size slider, vertex-color rendering, 5M-point hard cap with a clear message; streaming deferred to 0.3.0.

## QA findings fixed this cycle

- **OBJ blob-path console noise:** in-memory (blob) loads no longer attempt an MTL sidecar fetch (guaranteed 404 with a null model root). Disk-path MTL loading unchanged. Regression tests added (`tests/objLoader.test.ts`).
- **Stale status bar on failed loads:** a failed load left the previous model's format label in the status bar; both error paths now reset loaded-file state ("No model loaded").

## Fixture QA corpus (M7)

`test-assets/fixtures/` — 15 fixtures across 12 formats for regression QA:

| Format | Fixtures |
|---|---|
| GLB | `meshopt-cube.glb` (compressed, generated), `Flamingo.glb` |
| GLTF | `Box.gltf` + `Box0.bin` (Khronos) |
| OBJ | `cube.obj` (handcrafted), `tree.obj` (three.js) |
| STL | `cube.stl` (handcrafted) |
| PLY | `cube.ply` (mesh), `points.ply` (300-pt point cloud w/ colors) |
| 3MF | `cube_gears.3mf`, `vertexcolors.3mf` |
| DAE | `polygons.dae`, `polygons_concave.dae` |
| 3DS | `portalgun.3ds` + `color.jpg`/`normal.jpg` sidecars |
| FBX | `RotationTest.fbx` |

Runtime QA against the packaged EXE: 12/14 fixtures load with **zero console errors**; the remaining 2 are documented in-memory-drop artifacts (multi-file sidecars can't resolve from a blob URL — proven working via `model://` sidecar serving: `Box0.bin` 200/648 B, `color.jpg` 200/138 KB).

## Verification

- `npm test` — **41/41** (node:test + tsx): registry matrix, PLY round-trips + classification, STL round-trip, meshopt encode→decode, gltf wiring, OBJ sidecar behavior.
- `npm run typecheck` (main+preload) — clean; full `tsc` clean except pre-existing renderer type debt (duplicate `electronAPI` declarations; Vite bundles without typechecking).
- `npm run build` — 3 bundle groups; `dist/basis/` + `dist/draco/` ship in the package.
- `npm run build:portable` — **`release/AssetViewer 0.2.0.exe`** (84.8 MB, unsigned; SmartScreen caveat).
- CDP runtime checks against the packaged EXE: protocol serves basis wasm (200, `\0asm`) + env HDRs (`#?RA`), Meshopt GLB decodes live (24 verts / 12 tris), export gating + confirm/cancel flows, fixture corpus.

## Known limitations (documented, not regressions)

- Blob-drop (in-memory) loads can't resolve sidecar files (MTL/textures/bin) — real drag-drop from Explorer provides disk paths and sidecars resolve via `model://`.
- DAE fixtures are vendor polygon-parse tests (vertex definitions, no faces) — clean load, 0 rendered tris.
- Exports to USD/USDC/USDZ are writer-based; no native USD loader. 3DS/DAE are best-effort imports.
- 5M-point cap enforced on point clouds; splat PLY rejected until the 0.3.0 pipeline.
