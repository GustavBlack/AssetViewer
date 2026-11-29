# 0.3.1 — USDC (Crate) Support Implementation Plan

> **Status: SHIPPED 2026-08-31** — all tasks (T1–T6) executed; see `changelog.md`.

> **For Hermes:** Use subagent-driven-development to implement task-by-task, or execute directly. TDD throughout.

**Goal:** Load binary USD crate files — plain `.usdc` AND `.usdz` packages whose root layer is crate (the output of the owner's proprietary pipelines) — while keeping the existing text-USDA path untouched.

**Architecture:** Vendor three.js's merged USDC crate parser (`USDCParser.js`, PR #32704 and follow-ups) into our repo and route crate content to it from our existing `usdLoader`, replacing the current `feature-unsupported` rejection. The Format Gate stays: sniffing now *detects* crate and routes instead of rejecting.

**Tech Stack:** three.js r170 (unchanged) + vendored `USDCParser.js` (MIT) · LZ4 block decompression + integer-compression decoding (both inside the vendored parser) · no new npm dependencies.

---

## Research findings (2026-08-31)

| Option | Verdict |
| --- | --- |
| **three.js `USDCParser.js` (PR #32704, merged 2026-01-13)** | ✅ **Chosen.** 2,656-line pure-JS crate parser: meshes, transforms, triangulation, UsdPreviewSurface + PBR textures, GeomSubset multi-material, opacity, skeletal animation, LZ4 + integer-compression decoding. Maintained upstream (follow-ups: #32740 USDComposer refactor + animation, #32746 materials/UV, #32747 USDA robustness, #32764 OpenPBR + polygon holes, #32766 fixes). MIT. No WASM. |
| TinyUSDZ (`TinyUSDZLoader.js`, C++→WASM) | Solid fallback, but heap ≈ 10–20× file size (their own numbers: 180 MB file → up to 5 GB JS heap) — bad for our 76.9 MB crate files. New multi-MB wasm asset. |
| `@cinevva/usdjs` (pure TS, `parseUsdcToLayer`) | Promising, browser-first, has composition; but young, install-from-GitHub, less battle-tested. Keep as watch-list. |
| Needle `usd-viewer` / OpenUSD-WASM | Full Hydra fidelity but a huge wasm runtime — wrong size class for AssetViewer. |
| Official spec | OpenUSD PR #2086 ("USDC File Format Specification", byte-level) + `openusd.org` FAQ (crate versioning, `usdcat`/`usdupdatecrate`). Use as reference for the version-check task, not as a from-scratch implementation guide — we get the implementation from three.js. |

**Why the owner's files fail today:** USDZ packages from both proprietary apps carry a single `arizona.usdc` crate root (76.9 MB, `PXR-USDC` magic). three r170's `USDZLoader` only reads ASCII layers and throws `Crate files (.usdc or binary .usd) are not supported.` Verified by probe (`scripts/usdProbe.ts`).

**Compatibility risk to retire in Task 1:** the vendored parser is written against post-r170 three. Audit before integrating: imports, `BufferGeometry`/`Skeleton`/texture APIs used vs r170. Fallback if incompatible: pin the two files against the newest three release whose USD path is r170-compatible, or (last resort) upgrade three — a bigger decision, out of 0.3.1 scope.

**Licensing:** vendored files keep their MIT headers + a `VENDORED-FROM` note with the upstream commit hash.

**Known limitations to document (0.3.1 changelog):** cameras, lights, variants, references/inherits are not supported by the vendored parser (per PR #32704); crate files older than v0.8.0 rejected with `feature-unsupported`.

---

## Milestones

### Task 1 — Compat spike: vendor + probe (decision gate)

**Files:**
- Create: `src/renderer/viewer/loaders/usd/USDCParser.js` (vendored copy)
- Create: `scripts/usdcProbe.ts` (extends `scripts/usdProbe.ts` pattern)

**Steps:**
1. Download `USDCParser.js` + latest `USDLoader.js` from the three.js release branch that matches our usage; save with headers + `VENDORED-FROM: three.js <release> <commit>`.
2. Read both files; list every `three` import/API they touch; check each exists in r170 (`node_modules/three/build/three.module.js`).
3. Write `scripts/usdcProbe.ts`: parse plain crate bytes and the crate layer extracted from `<assets>/arizona.usdz` with the vendored parser directly; log mesh/vertex counts or the error.
4. Run `npx tsx scripts/usdcProbe.ts`.

**Gate:** both probe targets parse on r170 → proceed. Otherwise stop and present the fallback decision to the owner.

### Task 2 — Gate: detect crate, don't reject

**Files:**
- Modify: `src/renderer/app/formats/sniff.ts` (crate detection already exists — verify `detected: 'usdc-crate'` surfaces)
- Modify: `src/renderer/app/formats/formatRegistry.ts` — `usd` descriptor `notes`: crate roots now supported via vendored parser
- Test: `tests/sniff.test.ts` — crate magic inside a zip is identified

### Task 3 — TDD: crate routing in `usdLoader`

**Files:**
- Modify: `src/renderer/viewer/loaders/usd.ts`
- Test: `tests/usdCrate.test.ts`

**Steps:**
1. Failing test: plain `.usdc` ArrayBuffer (synthetic minimal crate or the probe fixture if committable) routes to the crate path and returns `kind: 'scene'`; today it throws `feature-unsupported` — assert the new behavior.
2. Failing test: USDZ zip whose first layer is `.usdc` routes to the crate path.
3. Failing test: USDA text path still routes to `USDZLoader` (regression).
4. Implement routing:
   - `isUsdcCrate(buffer)` → `parseCrate(buffer)`
   - `ext === 'usdz'`/zip → unzip (existing fflate path), find first `.usdc` layer → `parseCrate`, textures resolved from the same zip
   - text path unchanged
5. Map vendored-parser errors: crate version < 0.8.0 → `feature-unsupported` (`crate-version`); everything else → `decode-failed` with detail.
6. Run `npm test`, expect all green; commit.

### Task 4 — Budgets + capabilities

**Files:**
- Modify: `src/renderer/viewer/loaders/usd.ts` — post-load `countGeometry` re-check via pipeline (already wired) — verify mesh-heavy crates trip `too-large` correctly on synthetic oversize
- Test: extend `tests/usdCrate.test.ts` — decompression-bomb guard: a crate whose arrays claim more bytes than the buffer must throw `decode-failed`, never OOM

### Task 5 — Real-fixture QA

**Files:** fixtures are the owner's files, not committed.

**Steps:**
1. Probe script against all three arizona files: HIGH, LOW (crate USDZ) and Downloads (text USDZ) — all parse; HIGH/LOW report mesh + material counts.
2. Manual packaged-app check: load each; confirm render, orientation (Y-up as with text USD), and materials.
3. `npm test && npm run typecheck` green.

### Task 6 — Release 0.3.1

**Files:**
- Modify: `package.json` → `0.3.1`
- Create: `plannedUpdates/0.3.1/changelog.md` (new: USDC/ crate-root USDZ import; limitations: cameras/lights/variants/references, crate ≥ v0.8.0; credit three.js PR #32704)
- Modify: `plannedUpdates/3d-viewer-format-support-roadmap.md` — USD row notes crate support shipped 0.3.1
- Run: `npm run build:portable` → verify `release/AssetViewer 0.3.1.exe`

---

## Risks / tradeoffs

1. **r170 API drift in vendored parser** — retired by Task 1 gate before any integration work.
2. **Memory on large crates** — 76.9 MB crate → decompressed arrays several×; the pipeline's post-load budget check plus the Task 4 bomb-guard bounds this; octree/streaming remains a 0.4.x topic.
3. **Upstream divergence** — we pinned a snapshot; record the upstream PR set in `VENDORED-FROM` so a future refresh is mechanical.
4. **Scope discipline** — no composition (references/variants/payloads) in 0.3.1; flat-layer crate only. Composition is the 0.4.x conversation (usdjs/TinyUSDZ both offer it later).

## Open questions

None blocking. Default decisions if the owner is silent: vendor three.js parser (Task 1 choice), crate ≥ v0.8.0 supported, no composition.
