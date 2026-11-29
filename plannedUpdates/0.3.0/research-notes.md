# 0.3.0 Implementation Phase — Research Notes & Findings

> Companion to `plan.md`. Documents what was verified on 2026-08-31 while planning this release:
> the dependency landscape, format-detection research, WASM behavior in this app, and the
> architecture gaps the Format Gate closes. Sources: live codebase reads, npm registry queries,
> three 0.170 package inspection, and the 0.2.0 plan/changelog.

## 1. Dependency landscape (verified against the npm registry, 2026-08-31)

| Package | Version | License | Payload | Notes |
|---|---|---|---|---|
| `@mkkellogg/gaussian-splats-3d` | 0.4.7 | MIT | JS only | peer `three >=0.160` — our pinned 0.170 satisfies it. Renders `.ply` (3DGS), `.splat`, `.ksplat`; supports mounting into an existing three scene; CPU splat sort (known artifact on fast motion) |
| `@loaders.gl/core` + `@loaders.gl/las` | 4.4.5 | MIT | laz-perf wasm (vendored) | Worker-based parse; **LAS/LAZ up to v1.3 only — v1.4 unsupported** (documented limitation); MIT per loaders.gl's blanket policy |
| `web-ifc` | 0.0.77 | MPL-2.0 | wasm (~2 MB class) | ThatOpen; 132k weekly downloads; needs `web-ifc.wasm` shipped alongside; geometry via API, not a three loader |
| `occt-import-js` | 0.0.23 | **LGPL-2.1** | **7.3 MB wasm** | OpenCascade import (BREP/STEP/IGES) → three-compatible JSON meshes; last release 2024-12 — stable but slow-moving; deflection params map cleanly to tessellation presets |
| `dxf-parser` | 1.1.2 | MIT | JS | Line/polyline/arc/circle/point/3DFACE entities — enough for viewer-grade DXF |
| three 0.170 (already installed) | — | MIT | — | Ships `3DMLoader.js`, `VRMLLoader.js`, `VTKLoader.js`, `AMFLoader.js`, and the entire `rhino3dm/` wasm bundle |

**Zero-new-dependency discovery (Rhino):** `node_modules/three/examples/jsm/libs/rhino3dm/`
contains `rhino3dm.js`, `rhino3dm.module.js`, and `rhino3dm.wasm` — the loader and wasm ship as a
matched pair with the pinned three version. Phase R adds packaging + integration work only, no
npm dependency and no version-drift risk between loader and wasm.

## 2. Format-detection research (what the gate can and cannot know)

Magic-byte survey performed for every format in this release (full table in `plan.md` §2).
Findings that shaped the design:

- **`.splat` is headerless.** There is no magic; the only structural fact is that the file is a
  multiple of 32-byte records after a 0-byte header. The gate therefore uses extension +
  size-multiple, and the parser re-validates. Documented as a detection gap — a renamed
  arbitrary binary can still reach the splat parser; it fails there with `decode-failed`, never
  crashes the app.
- **STEP and IFC are both `ISO-10303*`.** STEP says `ISO-10303-21` too in some exports; the
  sniffs are ordered: `ISO-10303-21` + `FILE_SCHEMA` containing `IFC` (or `.ifc` extension) →
  IFC; `ISO-10303` without IFC schema → STEP. Extension wins only when content is ambiguous.
- **Binary STL is effectively magic-less** (`solid ` appears in ~all writers, but some binary
  writers emit it too). The sniff treats `solid ` as a *hint* and falls back to size-based
  validation (84-byte triangle records) — same pattern as existing STL tooling.
- **3MF and AMF are both zips.** Zip magic `PK\x03\x04` alone can't distinguish them; the sniff
  checks the zip's local entries (`3D/3dmodel.model` → 3MF, `<amf` root → AMF). AMF can also be
  plain XML (no zip), so both paths are checked.
- **PLY is already solved** by `plyClassify.ts` (0.2.0) — splat vs mesh vs point-cloud from the
  ASCII header. 0.3.0 keeps it and simply reroutes the splat branch.

## 3. WASM in this app — what 0.2.0 already proved

- The CSP fix from 0.2.0 M5 (`script-src 'self' 'wasm-unsafe-eval'`) is what makes **every**
  wasm path in this release possible; before that fix, no WebAssembly could compile in the
  packaged app at all.
- `protocol.handle` + `net.fetch` (0.1.2) serves wasm with correct bytes in the packaged EXE —
  verified then with the Basis transcoder (200 + `\0asm` magic). The same pattern must be
  verified per new engine (`/rhino3dm/`, `/occt/`, `/webifc/`) — each is a mandatory CDP gate.
- **Lazy loading matters at this scale:** occt alone is 7.3 MB. All three engines are imported
  with `await import()` inside their loader's `load()`, so startup bundle size is unchanged and
  the wasm is fetched only when a relevant file is opened. Vite code-splits this naturally.
- `web-ifc` documents a multi-threaded wasm variant (`web-ifc-mt`); Electron supports it, but
  0.3.0 ships the single-threaded build first (simpler packaging matrix) — mt is a 0.4.0 option.

## 4. Architecture findings (gaps the Format Gate closes)

- **The supported-extension list exists in three places** (`src/main/fileOpen.ts`, renderer
  `SUPPORTED_EXTENSIONS`, drag-drop allowlist) plus `electron-builder.yml` — four hand-maintained
  surfaces that must agree. M1/M7 collapse three of them onto `formatRegistry` and add a
  registration-matrix test that parses the YAML so drift fails CI, not users.
- **Limits live in the wrong place.** The 5M point cap is hardcoded in `ply.ts` with its own
  error string; splats, meshes, and CAD loads have no limits at all. Budgets move to the gate,
  pre-parse where headers allow (LAS, PLY, `.splat` size math), post-load otherwise.
- **Errors are ad-hoc strings** — `throw new Error('3D Gaussian splat PLY requires...')` gives
  the UI nothing to branch on. The `LoadError` taxonomy (`code`/`userMessage`/`detail`) lets the
  status bar, dialogs, and future tooling react by code, and every third-party parse failure is
  wrapped (`decode-failed`) with the original error preserved as `detail` for debugging.
- **Capability model already carries the new kinds** — `gaussian-splat` and `cad` exist in
  `assetModel.ts` since 0.2.0, and `export/registry.ts` already gates mesh exports away from
  splats/point clouds. The only exporter change required is the CAD tessellation-warning hook.
- **Loader registry needs one guard, not a redesign:** `registerLoader()` gains an assertion that
  the format id exists in `formatRegistry` — a startup-time check that keeps the two registries
  honest without merging them.

## 5. Risks discovered during research

1. **LGPL-2.1 on occt-import-js** — the only non-permissive license in the set. Unmodified wasm
   loaded as an asset, license text shipped alongside, and no source modification: standard
   LGPL-compliant use for a desktop app, but it's flagged in the changelog deliberately.
2. **E57 has no maintained JS/wasm parser** — resolved by owner decision (2026-08-31): deferred
   to 0.4.0, where we write our own parser based on existing open-source implementations so the
   library stays under our control.
3. **`@loaders.gl/las` v1.4 gap** is upstream and documented; our header reader detects the
   version and fails with `feature-unsupported` before the parser can misbehave.
4. **Splat rendering quality** depends on the library's CPU sort; large scenes (10M+ splats)
   will show sort artifacts on fast camera moves. The 10M splat budget is a UX decision, not a
   hard technical ceiling — tune in M2 with real scenes.
5. **STEP fixture availability** — public STEP files are plentiful (NIST step testing sets), but
   IFC fixtures with rich geometry are rarer under permissive terms; the plan vendors one small
   public BIM model and leans on synthetic capability tests for the rest.
