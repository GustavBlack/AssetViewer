# AssetViewer 0.3.1

## New: Binary USD (crate) import

AssetViewer can now load **binary USD crate files** — both plain `.usdc` files and
`.usdz` packages whose root layer is a binary crate (`.usdc`). Previously these
failed with `feature-unsupported`; they now render like any other scene.

This is the format emitted by several production pipelines (including proprietary
USDZ writers that package a single crate root layer), and it is the first ZIP
entry convention defined by the AOUSD spec (§16.4.1.2).

### Details

- Routing lives in the Format Gate's `usd` loader:
  - `PXR-USDC` magic at byte 0 → crate parser (plain `.usdc`, or `.usd` that is really a crate).
  - USDZ whose **first ZIP entry** is a crate layer → crate parser with the full
    package (textures resolved from within the package).
  - Writers that deflate the crate layer (header scan can't see the magic) are
    handled by a composer fallback.
  - Text USDA / text-root USDZ paths are unchanged (regression-tested).
- Implementation is a vendored copy of three.js's `USDCParser` / `USDComposer` /
  `USDLoader` / `USDAParser` (upstream PR #32704 and follow-ups, r185, MIT) —
  no new npm dependencies. Provenance in `VENDORED-FROM` headers of
  `src/renderer/viewer/loaders/usd/*.js`.
- Supports crate versions back to 0.4 (compressed sections: LZ4 + integer
  compression) and the uncompressed layout of older crates.
- Renders meshes with PBR materials (`UsdPreviewSurface` →
  `MeshPhysicalMaterial`), textures, GeomSubset multi-material meshes,
  transparency, and skeletal animation.

### Known limitations

- No composition yet: `references`, `payloads`, `variants`, and `inherits` are
  not resolved (the root layer renders as authored). Planned for 0.4.x.
- Cameras and lights in crate layers are not imported.
- Decompression-bomb guard: malformed crates claiming more bytes than the file
  fails cleanly with `decode-failed` (never an out-of-memory crash).

## Verification

- 100/100 tests passing (4 new: plain crate, crate-root USDZ, text regression, bomb guard).
- Real-fixture QA: HIGH (4,500,000 verts) and LOW (32,898 verts) crate-root
  USDZ packages parse with materials; text-root USDZ regression file passes.
