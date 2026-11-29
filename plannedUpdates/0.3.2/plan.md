# 0.3.2 — Orientation / Up-Axis Corrector (Plan)

> **Status: SHIPPED 2026-08-31** — all milestones (M1–M4) executed; see `changelog.md`.
> 113/113 tests passing, typecheck clean, `release/AssetViewer 0.3.2.exe` built.

> **For Hermes:** Use subagent-driven-development to implement task-by-task, or execute directly. TDD throughout.

**Goal:** Let artists rotate a loaded asset in 90° steps (and up-axis presets) about the world center, for correct viewing AND correct export — what you see is what exports.

**Problem:** Assets processed by different tools arrive sideways (Y-up vs Z-up vs Z-down authoring conventions). Today the only fix is re-exporting from the source app.

**Design (two halves):**

1. **Pivot wrapper (viewport half).** `ViewerApp.attachModel` stops adding the loaded root to the scene directly. Instead it creates `orientationPivot = new THREE.Group()`, parents the asset inside it, and adds the *pivot* to the scene. The pivot sits at the world center; a small `OrientationController` holds a quaternion state and applies it to the pivot. Because the pivot is centered, every rotation is about the model's visual center — no orbiting around the world origin. Splats: the DropInViewer (which already carries its π X-flip from 0.3.0) is parented into the same pivot, so the controls compose with the flip instead of fighting it.

2. **Bake (export half).** Exporters must never read the live pivot (that would double-apply rotations or miss them depending on when capabilities were computed). New `export/bake.ts` → `bakeOrientation(object, quaternion)`: clone the asset, wrap the clone in a fresh root carrying the pivot's quaternion, `updateMatrixWorld`, return the root. Every exporter in `export/registry.ts` runs on the baked clone. Result: exported file matches the viewport exactly — geometry rotated, no runtime objects (camera helpers, lights, splat renderer) leaked in.

**UX (Orientation panel, artists' flow):**
- Preset dropdown: `Y-up (as loaded)` / `Z-up → Y-up (−90° X)` / `Z-down → Y-up (+90° X)` / `X-up → Y-up (−90° Z)` — the common processing-pipeline conventions.
- Six nudge buttons: X± / Y± / Z± (90° steps, compose freely — four X+ presses return to identity).
- `Reset` button; live status line showing the current mapping (e.g. "up: +Z → +Y").
- Panel lives in the left sidebar following the existing `.panel` / `.panel-header` pattern; controls disabled when no asset is loaded (same gating style as export buttons).

---

## Milestones

### M1 — Pivot wrapper + OrientationController
**Files:** modify `src/renderer/viewer/ViewerApp.ts` (attachModel, clearModel, splat mount); create `src/renderer/viewer/orientation.ts` + `tests/orientation.test.ts`.
1. TDD `OrientationController` (pure, no DOM): holds quaternion; `applyAxisStep(axis, +1|-1)` composes 90° world-axis rotation; `setPreset(name)`; `reset()`; `quaternion` getter; four X+ steps === identity (assert with angleEpsilon).
2. `attachModel` wraps loaded root in pivot; `getModel()` still returns the pivot (stats/capabilities traverse children — verify nothing breaks).
3. Splat mount parents DropInViewer into the pivot (π flip stays on the viewer itself).
4. Gate: all tests green, typecheck clean.

### M2 — Bake utility + exporter wiring
**Files:** create `src/renderer/viewer/export/bake.ts` + `tests/bake.test.ts`; modify `export/registry.ts` (all `run` funcs bake first).
1. TDD `bakeOrientation`: unit box inside a wrapper rotated 90° about X → baked clone's world-space vertices match the rotated positions; identity quaternion → byte-identical geometry; bake contains ONLY the asset (no pivot siblings).
2. Registry: `run: (asset, orientation) => exportModel(bakeOrientation(asset.object!, orientation), format)` — thread the controller's quaternion from `main.ts` `handleExport`.
3. Gate: tests + typecheck.

### M3 — UI panel
**Files:** modify `src/renderer/index.html` (Orientation panel markup), `src/renderer/style.css` (button grid), `src/renderer/main.ts` (wiring), `src/renderer/viewer/ViewerApp.ts` (expose `applyOrientationStep/setPreset/resetOrientation` + `getOrientation()`).
1. Preset dropdown + 6 nudge buttons + reset, all calling viewer methods; status line updates from `getOrientation()`.
2. Gating: buttons disabled with tooltip when no asset (mirror `updateExportGating` pattern).
3. After each change: `fitCameraToModel()` optional reframe (default ON — rotation about center keeps bounds, camera stays sane).
4. Manual check: GLB sideways fixture, a 3DGS splat, a point cloud — rotate, export GLB, re-import the export: orientation persists (proves bake).

### M4 — Release
1. `package.json` → 0.3.2; `plannedUpdates/0.3.2/changelog.md`; roadmap note.
2. Full gate (`npm test`, typecheck) → `npm run build:portable` (background, notify) → verify `release/AssetViewer 0.3.2.exe`.

---

## Risks / tradeoffs
- **Capabilities/stats after rotation** — capabilities read geometry, not orientation; no impact. Stats (bbox) recompute via pivot — verify M1.
- **Animations** — skeletal meshes: rotation rides on the pivot above the animated root; skinned bounds follow. Verify with an FBX/GLB animation fixture in M3.
- **Double-flip hazard** — splat π flip stays INSIDE the pivot; pivot defaults to identity, so behavior today is unchanged until the artist touches controls.
- **Scope discipline** — no free-form (non-90°) rotation, no persistent orientation metadata in files, no gizmo. If artists need arbitrary angles later, the controller API accepts any quaternion already.

## Open questions
None blocking. Default: presets limited to the four common conventions; reframe-after-rotate ON.
