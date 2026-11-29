# AssetViewer 0.3.2

## New: Orientation / Up-Axis Corrector

Assets processed by different tools arrive with different up axes (Y-up, Z-up,
Z-down…). Artists can now correct orientation directly in the viewer — for
better viewing AND correct export: **what you see is what exports**.

### Orientation panel (left sidebar)

- **Up-axis presets:** `Y-up (as loaded)`, `Z-up → Y-up (−90° X)`,
  `Z-down → Y-up (+90° X)`, `X-up → Y-up (−90° Z)` — one click fixes the common
  processing-pipeline conventions.
- **90° nudge buttons:** X± / Y± / Z±, freely composable (four presses on the
  same button return to the start).
- **Reset** plus a live status line showing the current mapping
  (e.g. `up: +Z → +Y`).
- Controls are disabled until an asset is loaded.

### Behavior

- Rotation happens about the **world center** through an orientation pivot, so
  the asset spins in place instead of orbiting away.
- **Exports bake the orientation:** every exporter (GLB, OBJ, FBX, USD, USDC,
  USDZ, STL, PLY) runs on a throwaway clone carrying the pivot's rotation.
  Re-importing an exported file reproduces exactly what the viewport showed.
- Works for meshes, point clouds, and Gaussian splats (the splat renderer's
  Y-down flip composes with the correction).
- Geometry data is never mutated — the rotation rides on a wrapper matrix, so
  repeated exports and display-mode switches stay lossless.

## Verification

- 113/113 tests passing (13 new: 9 orientation-controller, 4 bake).
- Bake correctness proven: world-space vertices match the rotated viewport;
  identity quaternion is byte-identical to the un-rotated asset.
