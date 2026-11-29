# AssetViewer 0.3.0 — Format Gate release

AssetViewer 0.3.0 turns the viewer into a multi-representation loader: meshes,
scenes, CAD, point clouds, and Gaussian splats — all behind a common
**Format Gate** that verifies every file before parsing.

## New import formats

| Format | Extensions | Kind | Notes |
| --- | --- | --- | --- |
| Gaussian splats | `.splat`, `.ply` (splat-classified) | gaussian-splat | Rendered via `@mkkellogg/gaussian-splats-3d`; headerless `.splat` validated by size multiple |
| Rhino 3DM | `.3dm` | cad | rhino3dm WASM (ships with three r170); tessellated CAD |
| LAS / LAZ | `.las`, `.laz` | point-cloud | LAS v1.0–v1.3; classification & elevation filters |
| STEP | `.step`, `.stp` | cad | occt-import-js (lazy WASM) |
| IGES | `.iges`, `.igs` | cad | occt-import-js (lazy WASM) |
| IFC | `.ifc` | cad | web-ifc (lazy WASM) |
| DXF | `.dxf` | mesh | Line/polyline entities |
| VRML | `.wrl`, `.vrml` | scene | via three VRMLLoader |
| VTK | `.vtk` | mesh | via three VTKLoader |
| AMF | `.amf` | mesh | via three AMFLoader |
| OFF | `.off` | mesh | Custom ASCII parser |

## The Format Gate

Every load now passes through the same pipeline:

1. **Extension check** — unknown extensions are rejected before any bytes are read.
2. **Content sniff** — magic-byte verification ("extension is a hint, content is the verdict"); mismatches name the detected type.
3. **Resource budget** — size limits decided before parse; per-category budgets (mesh / point-cloud / splat / CAD).
4. **Loader** — registry dispatch to the format engine.
5. **Post-load re-check** — geometry totals re-verified against the budget.
6. **Structured errors** — `sniff-mismatch`, `too-large`, `engine-unavailable`, `feature-unsupported`, `decode-failed`.

## Point-cloud UX

- Classification and elevation filters (LAS) — the viewer shows the filtered set.
- **Filtered export**: PLY export includes exactly what you see, with a status
  note stating the exported point count (owner decision, 2026-08-31).

## Known limitations

- **LAS v1.4 is not supported** (accepted owner decision, 2026-08-31). The
  engine supports v1.0–v1.3; v1.4 files are rejected gracefully with a
  `feature-unsupported` error asking for a v1.3 re-export.
- E57 remains deferred to 0.4.0, where we plan to write our own parser.
- STEP/IGES/IFC tessellation quality is bounded by OCCT/IFC defaults;
  B-rep precision settings are fixed in this release.
- `.splat` files have no magic bytes; detection relies on the 32-byte
  record size multiple and parser re-validation.

## Distribution

- Windows portable and NSIS targets; file associations extended to all 28
  supported extensions (verified in sync by `tests/registrationMatrix.test.ts`).
- Version bumped to `0.3.0`; `appId` unchanged.
