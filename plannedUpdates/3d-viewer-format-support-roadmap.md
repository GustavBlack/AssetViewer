# 3D Viewer Format Support Roadmap

Master roadmap for AssetViewer format support. Restored 2026-08-31 (original file was lost);
reconstructed from plannedUpdates/0.2.0/plan.md, the 0.2.0 changelog, and owner decisions.
Keep this file in sync with each release's plannedUpdates/<version>/plan.md.

AssetViewer treats every file by its **underlying asset representation** — mesh, scene, CAD/BIM,
point cloud, Gaussian splat — not by filename extension. Each roadmap phase layers new
representations on top of the same registries (loader registry, exporter registry, and — new in
0.3.0 — the format-intelligence/safety layer that gates every load).

## Phase 0 — glTF baseline (shipped 0.1.0–0.1.2)

- GLB / glTF import with Draco decoder; FBX, OBJ (+MTL sidecars), USD variants import.
- Export: GLB, OBJ, FBX, USD, USDC, USDZ (writer-based).
- Electron custom protocols (`assetviewer://`, `model://`) fixed in 0.1.2 via
  `protocol.handle` + `net.fetch` — WASM/binary serving works in the packaged app.

## Phase 1 — Representation model + broad mesh formats (shipped 0.2.0)

| Item | Status in 0.2.0 |
|---|---|
| Asset representation model (`AssetKind` / `AssetCapabilities` / `LoadedAsset`) | IN — foundation |
| Loader registry + capability-gated exporter registry | IN — foundation |
| PLY header classification (mesh / point-cloud / splat-detect) | IN |
| STL import/export | IN |
| Standard PLY import/export (mesh + point-cloud kinds) | IN |
| 3MF import | IN |
| DAE (Collada) import, best-effort | IN |
| 3DS import, best-effort | IN |
| glTF decoder completeness: Draco / Meshopt / KTX2-BasisU | IN |
| Point-cloud viewer essentials (point size, vertex colors, 5M hard cap) | IN |

Deferred from 0.2.0 (owner decision): Rhino 3DM to a dedicated certification phase (Phase R);
Gaussian splats, LAS/LAZ/E57, STEP/IGES/IFC, niche formats to 0.3.0+.

## Phase 2 — Splats, CAD/BIM, lidar (shipped 0.3.0)

**Theme: the viewer stops being "a mesh viewer that tolerates other data" and becomes a
representation-aware loader with a safety layer in front of every format.**

| Item | Approach |
|---|---|
| Format-intelligence & safety layer | `formatRegistry` (single source of truth), magic-byte sniffing, structured `LoadError` taxonomy, per-format size/memory budgets, availability checks — every load passes the same gate |
| Gaussian splats (`.splat`, Gaussian PLY) | `@mkkellogg/gaussian-splats-3d` (MIT) — DropInViewer integrated into our scene; splat-count budgets; copy-original + screenshot exports only |
| Rhino 3DM `.3dm` — **Phase R** | `three/addons/loaders/3DMLoader.js` + `rhino3dm.wasm` (ships with three 0.170 — zero new deps); `kind: 'cad'`; certification-heavy QA: >=20 real `.3dm` fixtures, golden-image fidelity, packaging matrix, reliability gates, `RHINO-CERTIFICATION.md` |
| LAS/LAZ lidar | `@loaders.gl/las` (MIT, laz-perf wasm, worker-based); LAS <= v1.3 documented; classification / elevation / crop / intensity controls promised in 0.2.0 decisions; memory-budgeted caps replace the 5M hardcode; out-of-core octree streaming moves to 0.4.0 |
| STEP/IGES | `occt-import-js` (LGPL-2.1, 7.3 MB wasm, lazy-loaded, worker); tessellation deflection presets (Draft/Balanced/Fine); triangle budget |
| IFC (BIM) | `web-ifc` (MPL-2.0, wasm, lazy-loaded, worker); `kind: 'cad'`; element stats |
| DXF | `dxf-parser` (MIT) to lines/polylines/arcs/points |
| VRML / VTK / AMF / OFF | three 0.170 addons (VRMLLoader, VTKLoader, AMFLoader) + small custom ASCII OFF parser; all best-effort |

Deferred again in 0.3.0 planning: **E57** (no maintained JS/WASM parser; recommend 0.4.0 — owner
question), **out-of-core octree point streaming** (worker parse + budgeted caps land first).

## Phase 2.5 — USD crate import + orientation corrector (shipped 0.3.1 / 0.3.2)

Two owner-requested mini-releases layered on top of Phase 2 without changing the
representation model.

### 0.3.1 — Binary USD (crate) import

- Plain `.usdc` files and `.usdz` packages whose root layer is a binary crate now load
  (previously `feature-unsupported`); text USDA / text-root USDZ paths unchanged.
- Content-based routing in the Format Gate's `usd` loader: `PXR-USDC` magic at byte 0,
  first-ZIP-entry scan for crate-root packages, composer fallback for writers that deflate
  the crate layer.
- Vendored three.js `USDCParser`/`USDComposer`/`USDLoader`/`USDAParser` (upstream PR #32704,
  r185, MIT, zero new npm deps) in `src/renderer/viewer/loaders/usd/`.
- Supports crate versions ≥ 0.4 (LZ4 + integer compression) and older uncompressed crates;
  decompression-bomb guard maps malformed size claims to `decode-failed`.
- Remaining (0.4.x): composition — `references`, `payloads`, `variants`, `inherits`;
  cameras/lights in crate layers.

### 0.3.2 — Orientation / up-axis corrector

- **Orientation panel** in the left sidebar: up-axis presets
  (`Z-up → Y-up (−90° X)`, `Z-down → Y-up (+90° X)`, `X-up → Y-up (−90° Z)`),
  six 90° nudge buttons (X±/Y±/Z±), Reset, live `up: +Z → +Y` status line;
  disabled until an asset is loaded.
- Rotation applies through an **orientation pivot at the world center** (`OrientationController`,
  quaternion-based, `src/renderer/viewer/orientation.ts`) — the asset spins in place; works for
  meshes, point clouds, and splats (composes with the 0.3.0 splat Y-down flip).
- **Bake-at-export** (`src/renderer/viewer/export/bake.ts`): every exporter (GLB, OBJ, FBX, USD,
  USDC, USDZ, STL, PLY) runs on a throwaway clone carrying the pivot rotation — exports match the
  viewport exactly, the live scene is never mutated. Re-imported exports load upright with the
  panel back at `Y-up (as loaded)`.

## Phase 2.75 — Native FBX & USDC export as addon-style modules (shipped 0.4.0)

Retires the two remaining export fallbacks left by Phases 0–2.5 (FBX → OBJ package with a
notice; USDC → ASCII USDA folder with a notice). Full plan: `plannedUpdates/0.4.0/plan.md`.

- **First-party binary FBX 7.4 writer** — meshes, hierarchy/transforms, PBR→Phong materials,
  vertex colors. Both texture modes ship (embedded single-file vs `model.fbx + textures/`
  package); the user picks per export via a small left-click context menu on the FBX export
  button (the native File → Export menu offers the same two choices). Units: passthrough with
  the Maya cm rule kept for FBX (`UnitScaleFactor 1.0` — numbers viewport-identical; Decision 4
  as amended 2026-10-09). Hard non-goal: animation/skinning (warned, never silent).
- **First-party USDC crate 0.7 writer** — Xform/Mesh prims, UsdPreviewSurface materials,
  single-file `model.usdc` (or `model.usdc` + `textures/` package when textured)
  (`metersPerUnit 1`, matching the existing USDA/USDZ path — Decision 4 as amended
  2026-10-09: meter-declared USD/GLB vs cm-convention FBX/OBJ is deliberate); built directly
  in the ≥0.4 crate layout
  with stored LZ4 / integer encoders (no compressor to write), validated against the vendored
  0.3.1 `USDCParser` (in-repo MIT reader — lenient, a necessary check) and the strict OpenUSD
  reference via `usd-core`. The `usd` ASCII export stays (owner: users will evaluate both
  paths).
- **Validation:** headless DCC matrix — Maya 2023 (mayapy) + Blender 4.x and 5.x
  (`blender -b`) + OpenUSD (`usd-core`); dev-only scripts under `scripts/`, first runs at the
  FBX-1/FBX-2/USDC-1 gates, full matrix in QAX-1, results in the changelog.
- **Addon-style component strategy (owner decision, 2026-10-09):** both live in
  `src/renderer/viewer/export/{fbx,usdc}/` with a machine-enforced import boundary
  (`three` + `three/addons` only), `parseAsync(object, options)` API mirroring
  `GLTFExporter`/`USDZExporter`, and MIT+provenance headers — liftable to
  `three/examples/jsm/exporters/` or a standalone package after 0.4.0. No GPL reference
  code; format knowledge from public docs only.
- Fixes `exportFile.ts` usdc save-filter bug (was labeled ASCII / wrote `.usd`); collapses the
  triplicated `ExportFormat` type to one source of truth; adds shared texture collection v2
  (all map slots, stable names, compressed-texture skip with a notice, defined UV orientation).
  No new npm dependencies (stored LZ4 / integer encoders written in-module; zlib via bundled
  fflate `zlibSync`; `usd-core` is a dev-only Python venv).

## Phase 2.8 — Traverse navigation + gamepad (shipped 0.4.0)

Viewer navigation for large scenes (3DGS-era user request); part of the 0.4.0 release,
second task track in `plannedUpdates/0.4.0/plan.md` (NAV-0..3). Runs parallel to the
export track; builds on the shipped 0.3.3 (camera limits + the gear modal, which becomes
Settings).

- **Scene bounds for every asset kind (NAV-0)** — Gaussian splats currently have no
  scene-graph bounds, so Frame and the per-load camera limits never run for them; a bounds
  provider fixes that and gives Traverse a scale reference.
- **Navigation mode seam** in the previously empty `viewer/controls/` — a square
  `#viewport-controls` button toggles Orbit ↔ Traverse with lossless camera handoff
  (position + view direction preserved both ways); Orbit is the only caller of
  `OrbitControls.update()`, which otherwise keeps overwriting the fly camera.
- **Traverse fly camera mimics the Unreal Editor viewport scheme exactly** (UE default
  bindings, verified against UE 5.8.2 engine source — RMB-look (unsmoothed), WASD + E/Q
  (world up/down) while a mouse button is held, wheel speed ×1.1 / plain-wheel dolly, LMB
  planar move + yaw, MMB pan, Alt+LMB/RMB/MMB orbit/dolly/pan, F frames the model). UE has
  no Shift boost in 5.7/5.8; no app-level boost shipped (open question 6 resolved: stay
  UE-exact).
- **Opt-in gamepad navigation** (owner decision 2026-10-09): never touches the Gamepad
  API until enabled in the settings window — phantom HID devices (dongles, tablets,
  headsets) can never hijack the viewport. When enabled, a connected pad auto-switches
  to Traverse (LS fly, RS look, LT/RT down/up (analog), D-pad speed, A frame — derived from
  UE's own editor gamepad scheme; shipped as tabled).
- 0.3.3 has shipped, so the dependency is met: its camera-limit/fit work (`fit.ts`) is the
  base for the seam, and its gear modal is restructured into Settings to host the opt-in.

## Phase 3 — Streaming & scale (0.4.x candidates, not committed)

- Out-of-core octree streaming for LAS/LAZ and splats (windowed LOD, disk cache).
- E57 (ASTM) point clouds — owner decision (2026-08-31): write our own parser based on existing
  open-source implementations, so the library stays under our control.
- PCD and other research formats (PCDLoader already ships with three).
- Splat quality tools: alpha threshold UI, `.ksplat` conversion, SH-degree toggles.
- USD composition (references / payloads / variants / inherits) on top of the 0.3.1 crate reader; cameras/lights in crate layers.
