# AssetViewer

A fast, representation-aware 3D asset viewer for Windows (Electron + Three.js).
AssetViewer classifies every file by its **underlying asset representation** —
mesh, scene, point cloud, CAD/BIM, or Gaussian splat — and routes it through a
common safety layer (the **Format Gate**) before anything is parsed.

## Highlights

- **SpaceMouse navigation (0.6.0)** — a 3Dconnexion SpaceMouse takes the camera while its cap is moved: it turns the view about a point on the model in Orbit and flies in Traverse; a mouse press takes the camera back. No driver SDK or native module is involved. See [SpaceMouse](#spacemouse).
- **Remembered preferences (0.6.0)** — lighting, visualization, rendering, the grid, the orientation correction and the sidebar's open panels survive a restart. See [Preferences](#preferences).
- **Tech Moca interface (0.5.1)** — a neutral graphite look with local fonts, visible keyboard focus on every control, and a rebuilt Settings window (Navigation, Viewer, File associations, About). The layout is unchanged. See `style.md`.
- **Rendering quality (0.5.1)** — a **PBR Neutral** tone-mapping option for true-to-life colour, plus **Bloom** and optional **Ambient occlusion** in the Rendering panel. Solid backgrounds stay exactly the colour you pick. See [Rendering](#rendering).
- **Animation preview (0.5.0)** — animated FBX/GLB play in the viewport on one global timeline: scrub, loop, and slide one object's animation against the others. See [Animation, objects and the timeline](#animation-objects-and-the-timeline).
- **Per-object Move / Rotate / Scale (0.5.0)** — every imported object sits in its own transform container; several objects can share a scene, listed in an outliner, which is shown from the first object on (0.6.0).
- **28 extensions / 22 format entries** across mesh, scene, point-cloud, CAD, and splat representations.
- **Format Gate** — every load passes the same pipeline: extension check → magic-byte content sniff → size/memory budget → loader dispatch → post-load re-check → structured errors (`sniff-mismatch`, `too-large`, `too-many-points`, `too-many-triangles`, `decode-failed`, `sidecar-missing`, `engine-unavailable`, `feature-unsupported`). Malformed or hostile files fail with a clear message, never a crash.
- **Orientation corrector (0.3.2)** — fix up-axis mismatches in the viewer and export the correction. See [Orientation](#orientation--up-axis-corrector).
- **Binary USD crate import (0.3.1)** — plain `.usdc` and crate-root `.usdz` packages parse via a vendored three.js `USDCParser` (MIT, provenance in `src/renderer/viewer/loaders/usd/`).
- **Filtered point-cloud export** — PLY export includes exactly the filtered set shown in the viewport.

## Supported formats

| Category | Import | Export |
|---|---|---|
| Mesh / scene | GLB/glTF (Draco, Meshopt, KTX2), FBX, OBJ+MTL, USD/USDA/USDC/USDZ (text + binary crate), STL, PLY, 3MF, DAE, 3DS, DXF, VRML, VTK, AMF, OFF | GLB, OBJ, FBX, USD, USDC, USDZ, STL, PLY |
| Point cloud | PLY (header-classified), LAS/LAZ (v1.0–v1.3) | PLY (filtered view) |
| CAD / BIM | Rhino 3DM, STEP, IGES, IFC | — (tessellated mesh via mesh exporters) |
| Gaussian splat | `.splat`, splat-classified PLY | copy-original |

File associations for all 28 extensions are verified in sync by `tests/registrationMatrix.test.ts`.

## Animation, objects and the timeline

Opening a file still replaces the scene. To put several objects together use
**File → Add to Scene…** (`Ctrl+Shift+O`), select or drop several files at once,
or drop a file on the **"Drop here to add to the scene"** band of the drag overlay.

- **Outliner** (right sidebar) — lists the loaded objects by file name. It is shown
  whenever the scene holds an object (from the first one on, since 0.6.0). Click a row to select the object; `Esc` clears it.
- **Tools** (top-left) — Select / Move / Rotate / Scale (`1`–`4`) act on the selected
  object, or on the only object when a single asset is open. Not available for
  Gaussian splats. Independent of the world-axis Orientation panel.
- **Timeline** (bottom of the viewport) — shown only when the scene contains
  animation. One track, never one lane per object:
  - drag to scrub the whole scene; `Space` plays / pauses; the loop toggle is on by default;
  - the tinted zone belongs to the object selected in the outliner — **Ctrl + drag**
    it to slide that object's animation in time (preview only, not exported);
  - wheel zooms the visible time range at the cursor, MMB drag pans, double-click re-frames.
- A file's clips play as **one block** at their exported timing.
- Playback loops over the whole sequence: earliest first keyframe → latest last keyframe.
- **Start-frame normalization:** when the loaded animations start more than 100 frames
  apart (0 / 1001 / 8000 …) they are all rebased to the earliest start frame.

## Rendering

The **Rendering** panel in the sidebar controls the final image.

- **Tone mapping:** None, Linear, Cineon, ACES, PBR Neutral (default since 0.6.0).
  PBR Neutral (Khronos) keeps the saturation of matte base colours that ACES dims.
- **Bloom** (off by default since 0.6.0): a soft rolloff on real highlights only. Its
  threshold sits above a fully lit white surface and follows the lighting Intensity.
- **Ambient occlusion** (off by default): contact shading in creases and where parts
  meet. It draws the scene a second time, so expect roughly half the frame rate on
  heavy scenes. It does not ground an object on the floor; there is no floor mesh.
- Each effect has an **Intensity** slider under its switch (0.6.0).
- **Blur background** (Lighting panel, 0.6.0): while the environment is shown as the
  background, it can be blurred. Only the background is blurred; the asset stays sharp.
- The background presets (Dark, Stone, Greige) are not tone mapped and do not move
  with exposure.
- A scene that holds a Gaussian splat renders without these effects.

## Preferences

Since 0.6.0 the viewer remembers how you left it: environment, exposure, intensity
and rotation, background (and its blur), the visualization switches, point size,
grid cells and scale, tone mapping, shadows, AO and bloom with their intensities,
the orientation correction, which sidebar panels are open, and the navigation
settings. Auto-rotate is not remembered.

- Every change is written at once to `settings.json` in the app's data folder
  (`%APPDATA%\asset-viewer`, or `data\asset-viewer` beside a portable exe). The file
  is replaced atomically, so closing or killing the app loses nothing already set.
- The file is versioned and migrates forward: a newer AssetViewer keeps the values
  an older one stored. A file that cannot be read is replaced with the defaults
  (the unreadable one is kept as `settings.json.corrupt`); a single bad value only
  resets that value.
- **Settings → Viewer → Reset viewer preferences** restores the shipped defaults:
  ambient occlusion off, bloom off, PBR Neutral tone mapping.
- **Grid:** *Cells* is the number of cells per side, *Scale* multiplies the cell
  size (1 = 0.5 units at the scene's scale). Click a field to type, or press and
  drag it: right or up increases, left or down decreases; hold Alt for fine steps,
  Shift for coarse ones. The grid sizes itself to what is loaded by powers of ten.

## SpaceMouse

A 3Dconnexion SpaceMouse works without any setup: plug it in and move the cap. A
small "Space Mouse" label appears in the viewport's top right corner while it has
the camera.

- **In Orbit** the cap turns the view about a point: the middle of the scene while
  all of it is in view, otherwise the surface at the centre of the view. Pushing
  sideways or lifting pans; pushing away or pulling moves in and out.
- **In Traverse** the cap flies the camera with the same speed and easing as the
  keyboard: push to move, twist and tilt to look.
- Rolling the cap sideways does nothing; the horizon stays level.
- The **FIT** button frames the scene.
- Pressing a mouse button in the viewport takes the camera back at once.
- The cap is ignored while AssetViewer is not the focused window.
- **Settings → Navigation → SpaceMouse navigation** turns it off. While it is off the
  app does not enumerate or open any HID device.
- **Sensitivity**, in the same place: **Speed** scales every motion, **Curve** sets
  how much finer the response is near rest (1.0 is linear), and **Left / right**,
  **Up / down**, **Forward / back**, **Twist** and **Tilt** each scale one motion,
  from 0.20× to 5.00×. A change applies at once, so the cap can be tried with the
  Settings window open. Double-click a slider to put it back; Reset navigation
  settings restores them all.

AssetViewer reads the device directly (WebHID), next to 3Dconnexion's own driver if
that is installed. The driver sends mouse-wheel events to applications it has no
profile for; AssetViewer ignores wheel input while the cap is being moved, so the
two do not fight. A SpaceMouse is never treated as a gamepad.

## Orientation — up-axis corrector

Assets from different tools arrive with different up axes. The **Orientation**
panel in the left sidebar rotates the loaded asset about the world center:

- **Presets:** `Z-up → Y-up (−90° X)`, `Z-down → Y-up (+90° X)`, `X-up → Y-up (−90° Z)`.
- **90° nudges:** X± / Y± / Z±, freely composable; **Reset** and a live `up: +Z → +Y` status line.
- **Bake-at-export:** every exporter runs on a throwaway clone carrying the pivot's rotation — what you see is what exports, and the live scene is never mutated.
- Works for meshes, point clouds, and splats (the splat renderer's Y-down flip composes with the correction).
- The correction is remembered between sessions (0.6.0); **Reset** in the panel, or Reset viewer preferences, clears it.

## File associations

**Settings → File associations** (the gear in the status bar) lists the 28 extensions
by family. It only **adds**: tick the types you want AssetViewer to open and press
*Add selected*. Nothing in the app releases a type; use Windows Settings → Apps →
Default apps, or the other app, for that. Associations are per-user and need no
admin rights. After moving a portable copy, *Re-apply owned* points the owned types
at the new location. Types set by the installer show as owned in the installed
build, and as "Installed copy" from a portable one.

## Format Gate

"Extension is a hint, content is the verdict." The registry in
`src/renderer/app/formats/formatRegistry.ts` is the single source of truth for
extensions, asset category, content sniffing, and per-category resource
budgets (mesh / point-cloud / splat / CAD). Loader routing and structured
errors live beside it (`sniff.ts`, `loadErrors.ts`, `budgets.ts`).

## Development

```bash
npm install
npm run dev            # Vite dev server (renderer)
npm test               # tsx --test tests/*.test.ts
npm run typecheck      # tsc --noEmit -p tsconfig.electron.json
npm run icons          # rebuild every icon from icon/assetViewer_icon_rawArt.png
npm run build:portable # vite build + electron-builder portable exe
npm run build:nsis     # NSIS installer target
npm run release        # gates + both builds + release/v<version>/ bundle
```

## Release

`npm run release` runs the tests and typechecks, builds the portable exe and the NSIS
installer, and assembles `release/v<version>/` — the folder is named after the release
tag and holds the installer (+ blockmap), the portable exe, `SHA256SUMS.txt`,
`latest.yml` (version manifest) and `RELEASE_NOTES.md`.

- **Updating an existing install:** run `AssetViewer Setup <version>.exe`. The
  installer keeps the same application id, so it replaces the installed version in
  place (install folder, shortcuts and installer-managed file associations are kept).
- The app does not check for updates itself; nothing is uploaded by the script.
- Bump `version` in `package.json` (and the `package-lock.json` root) first — the
  tag, folder and file names all derive from it.
- **Tagging:** after the bundle is built, commit and mark the release with
  `git tag -a v<version> -m "AssetViewer <version>"`. `git checkout v<version>` then
  gives the exact source of any shipped installer. Nothing is pushed by the script;
  publishing is a separate step.

## Fonts

The interface uses Saira Condensed, Inter and JetBrains Mono, all under the SIL
Open Font License 1.1. They ship inside the app; nothing is downloaded. The licence
texts are in `public/fonts/` and are copied to `fonts/` in every build.

## Documentation

| Doc | Contents |
|---|---|
| `plannedUpdates/3d-viewer-format-support-roadmap.md` | Master format-support roadmap, all phases |
| `plannedUpdates/<version>/changelog.md` | Per-release changes (0.1.2 → 0.6.0) |
| `style.md` | How the interface applies the Tech Moca design tokens |
| `plannedUpdates/<version>/plan.md` | Per-release implementation plans |

## Licence

AssetViewer is released under the BSD 3-Clause Licence — see `LICENSE`.
Third-party components, bundled engines, environment maps and test fixtures are
listed in `THIRD-PARTY-NOTICES.md`; the full licence texts are in
`THIRD-PARTY-LICENSES/`.
