# AssetViewer 0.3.3

> **Status: SHIPPED** — implementation plan in `plannedUpdates/0.3.3/plan.md`.
> A polish/integration release. Bigger items (real FBX writing, streaming
> point clouds) stay reserved for 0.4.0.

## Goal

Make the release build feel like a real Windows app: a proper app icon,
reliable double-click file opening, a built-in file-association manager, and
exports that arrive in Maya/Houdini with materials and textures intact.

## New: App icon for releases

- Designed master icon (SVG source of truth) rendered to `build/icon.ico`
  (16–256 px) and `build/icon.png` (256 px).
- The portable EXE, NSIS installer, file-association ProgIDs, the dev-mode
  taskbar window, and the in-app title bar all use the same icon.

## New: Reliable double-click open

- Launch arguments are now scanned on **first** launch too (previously only a
  second instance forwarded its file path — double-clicking a model while the
  app was closed opened the app with an empty viewport).
- The accepted-extension set comes from the format registry (28 extensions)
  instead of a hardcoded 8 — GLB, the USD family, PLY, `.splat`, STL, FBX and
  every other supported type now open from Explorer on double-click.
- Only real files on disk are accepted (flags and stale paths ignored).

## New: About / file-association manager (Status-bar gear)

- The gear button in the bottom-right status bar now opens an **About**
  modal: app version, Electron/renderer engine versions, executable path,
  and platform info.
- The same modal hosts **File associations** with one checkbox per format
  family (GLB/glTF, USD family, PLY, Splat, FBX, OBJ, STL, …). Applying
  writes per-user Windows registry entries (per-extension ProgIDs with the
  app icon and open command) and shows live associated/unassociated status.
  Works best in portable mode; installed builds keep their installer-managed
  associations (explained in the UI).

## Fixed: glTF import regressions

- `.gltf` files saved with a UTF-8 BOM are no longer rejected by the
  Format Gate nor crash `JSON.parse` inside the loader (older exporters do
  this).
- Sidecar failures (missing `.bin`, textures that fail to resolve) surface a
  structured error naming the missing file instead of failing silently or
  cryptically.

## Fixed: OBJ export now carries materials and textures (Maya-ready)

- The OBJ body is written by a first-party serializer that emits proper
  `o`/`g` groups and **`usemtl` lines per material**, so the companion MTL is
  actually referenced — previously Maya imported the MTL but no shader got
  assigned to any face.
- Diffuse, emissive, normal, AO, metalness/roughness, bump and alpha maps are
  exported into `textures/` and wired into the MTL (`map_Kd`, `map_Ke`,
  `norm`/`map_Nm`, `map_Ka`, `map_Pm`, `map_Pr`, `map_bump`, `map_d`). Maps
  that cannot be re-encoded are reported in the export notice instead of
  being dropped silently.

## Fixed: FBX export package

- FBX remains exported as an OBJ + MTL + textures package this release
  (there is no FBX writer available in the engine — a native/ASCII FBX
  writer is a researched 0.4.0 item), but the package now benefits from all
  the OBJ material fixes above and states the fallback clearly.

## Improved: Camera distance is unbounded

- The hard 200-unit zoom-out cap is gone. Max camera distance and far plane
  are derived from each asset's bounding radius on load/fit, so huge scenes
  and point clouds can be pulled back as far as needed without clipping.

## Improved: Frame/fit actually frames the bounding box

- Fit now uses the **bounding-sphere radius** and the **effective horizontal
  FOV** (aspect-aware), so every orientation of an off-center or elongated
  asset lands correctly inside the viewport at a consistent padding —
  distances no longer skew too close/too far depending on shape or aspect.
- Repeated framing preserves the camera's current viewing direction.

## Verification

- All suites green (`npm test`), typecheck clean, portable + NSIS builds
  produced from the new icon.
- Manual matrix: double-click open per format family, association
  apply/remove round-trip, Maya round-trip of an OBJ export with maps,
  huge-asset zoom-out + frame, `.gltf` (with and without BOM) imports.
