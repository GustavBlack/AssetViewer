# AssetViewer — Website Manifest

> Single source of content for building the AssetViewer website. Every claim in
> this document is grounded in the shipping app (v0.3.3) and its source/tests.
> Structure follows the request: **Part 1 — front page**, **Part 2 — tabs/UI**,
> **Part 3 — 3D file compatibility (import + export)**. Copy may be used
> verbatim or adapted; tables are data, not copy.

---

## App identity (facts for footer/meta/about pages)

| Item | Value |
|---|---|
| Product name | AssetViewer |
| Version at time of writing | 0.3.3 |
| One-liner | A fast, representation-aware 3D asset viewer for Windows. |
| What it is | Single-window desktop app that opens, inspects, orients, and re-exports 3D assets — meshes, scenes, CAD/BIM, point clouds, and Gaussian splats. |
| Platform | Windows 11 (also runs on Windows 10-era Electron targets) |
| Tech basis | Electron + Three.js + TypeScript + Vite |
| Distribution | Portable `.exe` (zip — no install) and NSIS installer |
| Privacy posture | Offline-first. Files are opened and rendered locally; there are no accounts, no cloud sync, no telemetry, and no remote content loading. |
| Cost/licence of runtime | Built on MIT-licensed components (three.js, Electron, meshoptimizer); CAD/BIM via maintenance-friendly OSS engines (rhino3dm, occt-import-js LGPL-2.1, web-ifc MPL-2.0) |
| App ID | `com.assetviewer.app` |

---

# Part 1 — Front page

## Hero copy (options)

1. **"See every 3D asset. Trust every file."**
   Fast, local inspection of meshes, scenes, CAD-grade models, lidar point clouds, and Gaussian splats — with a safety gate that checks files before parsing, and baked orientation on every export.
2. "The 3D viewer that knows what it's looking at." — AssetViewer classifies each file by its underlying representation (mesh, scene, point cloud, CAD, splat) and shows exactly the tools that representation needs.
3. "Open anything. Export cleanly. Nothing leaves your machine." — 28 file extensions, one dark viewport, zero installation.

## What sells the front page (feature blocks)

### A. One viewer, five representations
AssetViewer doesn't treat a file as "whatever its extension says." Each asset is classified as **mesh / scene / point cloud / CAD / Gaussian splat** (and PLY files are header-classified into mesh, point cloud, or splat automatically). Controls, stats, and export options adapt to the actual data — no gray-textured surprises.

### B. The Format Gate — safety before parse
Every load passes the same pipeline: extension check → magic-byte content sniff → size/memory budget → loader → post-load re-check → structured error if anything fails. Malformed, renamed, or hostile files produce a clear message ("this .glb is actually a ZIP", "file declares 14M points — over budget"), never a crash.

Structured error codes (useful for a docs page): `unsupported-format`, `sniff-mismatch`, `too-large`, `too-many-points`, `too-many-triangles`, `decode-failed`, `sidecar-missing`, `engine-unavailable`, `feature-unsupported`.

### C. Broad format coverage
28 extensions / 22 format entries across mesh, scene, point-cloud, CAD, and splat categories (full matrices in Part 3). glTF/GLB is the first-class path with Draco, Meshopt, and KTX2/Basis decoding built in.

### D. Orientation corrector
Assets from different tools arrive on different up-axes. The Orientation panel rotates any asset about the world center (presets for Z-up→Y-up, Z-down→Y-up, and X-up→Y-up, plus six composable 90° nudges), shows a live `up: +Z → +Y` status line — and **bakes the correction into every export**: what you see is what exports.

### E. Export that survives the trip to DCC apps
GLB, OBJ (+ MTL + textures written properly so Maya assigns shaders), USD/USDC/USDZ, STL, and PLY — all gain-aware with explicit warnings before lossy conversions, and all carrying the orientation fix.

### F. Built for big and weird data
- Point clouds up to 8M points, splats up to 10M, meshes up to 12M triangles — with pre-parse budget dialogs instead of out-of-memory crashes.
- LAS/LAZ lidar with classification and elevation filtering; **PLY export writes exactly the filtered points on screen.**
- Unbounded camera zoom: camera distance scales to each asset's bounding sphere, so huge scenes never clip.

### G. Portable by design
Zip-extract the EXE and run it — or use the optional installer for Explorer file associations. Settings live next to the executable in portable mode. Works per-user; the built-in association manager needs no admin rights.

## Front-page stat strip (real numbers)

| Stat | Value |
|---|---|
| Supported extensions | 28 |
| Format entries | 22 |
| Representations | 5 (mesh, scene, point cloud, CAD, Gaussian splat) |
| Formats with export | 8 export targets (GLB, OBJ, FBX*, USD, USDC, USDZ, STL, PLY) |
| File size ceiling | 1 GB hard limit, 256 MB confirm dialog |
| Environment presets | 9 studio HDRIs + "None" |
| Background presets | 3 (Dark, Stone, Greige) |

\* FBX export currently ships as an OBJ+MTL+textures package with a clear notice (no in-engine FBX writer yet — real FBX writing is on the 0.4.0 roadmap).

## Front-page format badges (hero visual)

`GLB` `glTF` `FBX` `OBJ` `USD` `USDC` `USDZ` `STL` `PLY` `3MF` `DAE` `3DS` `DXF` `3DM` `STEP` `IGES` `IFC` `LAS` `LAZ` `SPLAT` `VRML` `VTK` `AMF` `OFF`
(Suggested: render as the empty-state badges do in-app — the empty-state screen shows GLB, glTF, FBX, OBJ, USD, USDC as the marquee six.)

## Use cases (audience tiles)

| Audience | Why it fits |
|---|---|
| 3D artists / game devs | Check a GLB's Draco/Meshopt/KTX2 assets, polycount, materials, and animations before committing; export cleaned GLB/OBJ/USDZ. |
| GIS / lidar | LAS/LAZ v1.0–1.3 with classification & elevation filters; filtered PLY export of exactly the visible points. |
| CAD / BIM review | STEP, IGES, Rhino 3DM, and IFC tessellate in-app for quick visual inspection (with honest tessellation disclaimers). |
| NeRF / splat workflows | Preview `.splat`/Gaussian PLY captures in a real orbitable viewer. |
| Pipelines & QA | The Format Gate's structured errors make bad-asset triage deterministic. |

## Suggested screenshot shots for the site

1. Empty state with format badges ("Open a 3D Model — drag & drop").
2. A textured GLB with the Lighting and Visualization panels open.
3. Orientation panel mid-correction (status line reading `up: +Z → Y`).
4. A lidar point cloud with Filters + the PLY export note.
5. Settings window on its File associations tab (grouped families and their states).

## Download section copy (facts to convey)

- **Portable EXE** — recommended default. Unzip anywhere, run; settings persist beside the EXE.
- **NSIS installer** — optional, for users who want Start-menu integration and installer-managed file associations.
- In both builds, the in-app **Settings → File associations** can (re)bind any of the 28 extensions to AssetViewer per-user — no admin required; Windows may ask once when another app owns a type.
- Requirements note: modern GPU with WebGL2; no network required at any point.

## Visual design tokens (to match the app's look)

| Token | Value | Use |
|---|---|---|
| Floor | `#141414` | window, title bar, status bar |
| Raised | `#1b1b1b` | sidebar, inputs, modals |
| Sunken | `#101010` | viewport, tracks |
| Lines: line / soft / hover | `#2c2c2c` / `#222222` / `#5f5c57` | hairline borders and dividers |
| Text: body / dim / faint | `#e6e3de` / `#9b978f` / `#6f6b64` | copy hierarchy |
| Accent | `#e6e3de` (ink `#141414`) | primary fill, selection; off-white, never a hue |
| Focus | `#b5a68c` | focus rings, in-progress, toggled-on buttons |
| Status: ok / warn / error | `#8db592` / `#c9b07e` / `#c9827a` | status colors |
| Fonts | Saira Condensed (titles), Inter (body), JetBrains Mono (labels, numbers) | 13px base; shipped with the app |
| Shape/feel | pill buttons, 8px inputs, 10px modals; flat surfaces with hairline borders, no glass | Tech Moca: graphite console, greige ink |

---

# Part 2 — Tabs & panels (what each does, how to use it)

The app window is: **custom title bar → big 3D viewport (with floating toolbars) → collapsible right sidebar panel stack → bottom status bar.**
The right sidebar's panels behave like tabs: each header collapses/expands (chevron), and all start collapsed until a model is loaded (relevant controls enable on load). Document them in this order.

## 1. Viewport (the main surface)

- **What it does:** renders the loaded asset — meshes/scenes with PBR + IBL, point clouds, CAD tessellations, splats — with grid, axes, autoturn, and export all working on every representation.
- **Floating toolbars:**
  - Top-left tool strip: **Select (V)**, **Pan (H)**, **Orbit (O)**, **Frame/Fit (F)**.
  - Bottom-right: **Grid toggle**, **Auto Rotate**, **Fullscreen** (plus keyboard: `G`, `W` wireframe, `A` axes, `R` reset camera).
  - Bottom-left overlay: **Polycount** (`X tris`) — live drawn triangle count.
- **How to use:** drag & drop a file anywhere (a "Drop model here" overlay appears), or `Ctrl+O`. Orbit with the mouse; `F` frames the bounding box (aspect-aware, using bounding-sphere radius so off-center/elongated assets frame consistently; repeated framing keeps your current view direction). Camera distance is unbounded — zoom out scales with the asset's bounding radius.
- **Status bar (bottom):** status dot (`Ready`/`Loading...`/`Error`), center readout `FORMAT | KIND — Vertices: n | Triangles: n`, and two gear/info buttons on the right (Info → Help/shortcuts; gear → Settings).

## 2. Lighting tab

- **What it does:** image-based lighting (IBL) control for PBR and promoted materials. Non-PBR inputs (FBX/OBJ Phong/Lambert) are auto-promoted to standard materials so environments light them too.
- **Controls:**
  - **Environment** select: Studio Small 06, Blue Photo Studio, Brown Photostudio, Ferndale Studio 01/07/08/12, Monochrome Studio, Neon Photostudio, None.
  - **Environment as background** toggle — otherwise a solid background color shows.
  - **Blur background** toggle (added 0.6.0) — shown only while the environment is the background; blurs the background layer, never the asset.
  - **Exposure** slider 0–3 (default 1.0).
  - **Intensity** slider 0–3 (default 1.2).
  - **Rotation** slider 0–360° (default 45°) — turns the HDR environment's key light around the model.
- **How to use:** pick an environment that suits the asset (product shots → studios; hard-surface metal → Brown/Ferndale), then balance intensity/exposure; rotate to place reflections.

## 3. Visualization tab

- **What it does:** display-mode toggles for inspection, plus scene dressing.
- **Toggles:** **Shaded**, **Grid**, **Axes**, **Wireframe**, **Normals**, **Auto Rotate**. Normals view shows per-vertex normal shading (handy after CAD tessellation or before an export when checking for shading fixes).
- **Background** select: Dark, Stone, Greige.
- **Point Size** slider 0.5–20 (default 2.0) — applies to point clouds.
- **Grid** fields (added 0.6.0): **Cells** (per side, default 40) and **Scale** (cell-size multiplier, default 1). Click to type; press and drag to scrub (Alt fine, Shift coarse). The grid sizes itself to the loaded asset by powers of ten.
- **How to use:** wireframe `W` for topology/polycount sanity, normals for shading artifacts, grid/axes for orientation context; auto-rotate for turntable-style review or screen-recordings.

## 4. Rendering tab

- **What it does:** final-image tone mapping, shadow response and two postprocessing effects.
- **Controls:**
  - **Tone Mapping:** None, Linear, Cineon, ACES, PBR Neutral (Khronos; added 0.5.1, the default since 0.6.0).
  - **Shadows:** Soft, Hard, None.
  - **Ambient occlusion** toggle (off by default; added 0.5.1) with an **Intensity** slider (0.6.0): contact shading in creases and where parts meet. Draws the scene twice, so it roughly halves the frame rate on heavy scenes.
  - **Bloom** toggle (off by default since 0.6.0; added 0.5.1) with an **Intensity** slider (0.6.0): a soft rolloff on real highlights only.
- **How to use:** ACES for cinematic contrast on PBR assets; PBR Neutral for colour-accurate product checks, since it keeps the saturation of matte base colours that ACES dims; None-shadows for point clouds (they don't receive shadows meaningfully).
- **Facts:** the solid background presets are not tone mapped and do not move with exposure. Gaussian-splat scenes render without AO and bloom.

## 5. Orientation tab (up-axis corrector, added 0.3.2)

- **What it does:** fixes up-axis mismatches in-viewport and **bakes the correction into every export**. Rotation happens through an orientation pivot at the world center — the asset spins in place (works for meshes, point clouds, and splats; the splat renderer's Y-down flip composes correctly).
- **Controls:**
  - **Up axis** select: `Y-up (as loaded)` (default), `Z-up → Y-up (−90° X)`, `Z-down → Y-up (+90° X)`, `X-up → Y-up (−90° Z)`.
  - Six **90° nudge** buttons: X− X+ Y− Y+ Z− Z+ (freely composable).
  - **Reset** button.
  - Live **status line** e.g. `up: +Z → +Y`.
- **How to use:** load the file, pick the preset that matches the source tool's axis convention (or nudge until the grid hugging is right), then export — the export runs on a throwaway clone carrying this rotation, so re-importing the export loads upright with the panel back at "as loaded". The live scene is never mutated.
- Disabled until a model is loaded.

## 6. Export tab

- **What it does:** format-conversion with capability gating and lossy-export warnings. Buttons render from the exporter registry; incompatible formats are visible-but-disabled with a tooltip saying why (e.g. "GLB unavailable: Gaussian splats do not contain triangle surfaces").
- **Rules:**
  - GLB, OBJ, FBX, USD, USDC, USDZ, STL: mesh/scene assets with triangle faces only.
  - PLY: meshes **and point clouds** (point clouds export the filtered view).
  - Splats: copy-original only (by design — no clean mesh representation exists).
- **Lossy warnings** (inline hint + confirmation dialog before running):
  - STL: "retains surface geometry only. Materials, textures, vertex colors, cameras, and animation will be discarded."
  - PLY: "keeps geometry and vertex colors. Textures, materials, and animation will be discarded."
- **Progress overlay:** spinner popup ("Preparing export") with a live status line and progress bar; multi-file exports arrive as one folder of files (primary file named in the UI).
- **Menu path:** File ▸ Export ▸ GLB/OBJ/FBX/USD/USDC.

## 7. Menus, About, and keyboard

**Menus:**
- **File:** Open Model… (`Ctrl+O`), Close Model (`Ctrl+W`), Export ▸ (GLB/OBJ/FBX/USD/USDC), Quit.
- **View:** Reset Camera (`R`), Toggle DevTools, Fullscreen.
- **Help:** Keyboard Shortcuts, About AssetViewer (`Ctrl+I`).

**Everything-you-can-press table (from the in-app help modal):**

| Key | Action |
|---|---|
| `Ctrl+O` | Open file |
| `Ctrl+W` | Close model |
| `Ctrl+I` | About |
| `R` | Reset camera |
| `V` | Select tool |
| `H` | Pan tool |
| `O` | Orbit tool |
| `F` | Frame / fit model |
| `G` | Toggle grid |
| `W` | Toggle wireframe |
| `A` | Toggle axes |

**Preferences (0.6.0):** everything in the Lighting, Visualization and Rendering tabs, the orientation correction, the open sidebar panels and the navigation settings are remembered between sessions (`settings.json` in the app data folder, beside the exe in portable mode). **Settings → Viewer → Reset viewer preferences** restores the defaults.

**SpaceMouse (0.6.0):** a 3Dconnexion SpaceMouse navigates out of the box, with no driver SDK: it turns the view about a point on the model in Orbit and flies in Traverse, and a mouse press takes the camera back. A "Space Mouse" label shows in the viewport while it has the camera. On by default; **Settings → Navigation** turns it off and holds its sensitivity sliders (overall speed, response curve, and one per motion).

**Settings window (gear in the status bar; rebuilt 0.5.1; four tabs since 0.6.0: Navigation, Viewer, File associations, About):** app version, Electron/Node versions, mode (portable/installed), executable path — plus the **Windows file-association manager**: one checkbox per format family (GLB/glTF, USD family, PLY, Splat, FBX, OBJ, STL, …), "Apply selected" writes per-user ProgIDs with the app icon; live status shows associated/unassociated. Works best in portable mode; installed builds keep installer-managed associations (explained in the UI).

## 8. Loading behaviors worth documenting on a "How it works" subpage

- **Drag & drop and double-click both work.** Double-clicking a model in Explorer opens it (launch arguments are scanned on first launch too, not only when forwarding to an already-running instance). Single-instance behavior: a second open forwards the file to the running window.
- **Sidecar intelligence:** `.gltf` external buffers/textures, `OBJ+MTL`, USD packages (geometries/, textures/) resolve through the app's internal `model://` protocol from files next to the chosen asset — no network, no parent-folder escapes.
- `.gltf` files with a leading UTF-8 BOM (common from older exporters/Windows editors) import correctly; missing `.bin`/texture sidecars produce a structured error naming the exact missing file.

---

# Part 3 — 3D file compatibility (import & export)

## 3.1 Import matrix (complete)

Categories: the app classes each file by *representation*, not just extension. "Engine" = what actually parses the bytes.

| Format | Extensions | Representation | Engine / notes | Limitations |
|---|---|---|---|---|
| glTF / GLB | `.glb`, `.gltf` | scene | three.js GLTFLoader, `model://` sidecar resolution; **Draco**, **Meshopt**, **KTX2/Basis** decoders built in; PBR + animations | — (first-class path) |
| FBX | `.fbx` | scene | three.js FBXLoader; materials auto-promoted for IBL; textures via sidecars when referenced | Best-effort compatibility; known FBX-version gaps in the loader — never claims parity with glTF |
| OBJ | `.obj` (+ `.mtl` sidecars resolved from sibling files) | mesh | three.js OBJLoader + MTLLoader | Geometry + MTL materials; multi-file workflows need sibling files present |
| USD family | `.usd`, `.usda`, `.usdc`, `.usdz` | scene | Text USDA/USD (USDA parser), **binary crate USDC** (vendored three.js USDCParser, `PXR-USDC` magic, crate ≥ 0.4, LZ4 + integer compression, decompression-bomb guard), USDZ packages incl. crate-root | USD composition (references/payloads/variants/inherits) not yet; cameras/lights in crate layers pending (roadmap 0.4.x) |
| STL | `.stl` | mesh | three.js STLLoader | Geometry only |
| PLY | `.ply` | mesh **or** point cloud **or** splat (auto, by header) | Header-classified (`plyClassify`) — routes to the right renderer | Splat-classified PLY loses SH coefficients beyond the splat basics |
| 3MF | `.3mf` | mesh | three.js 3MFLoader | — |
| Collada | `.dae` | scene | three.js ColladaLoader | Best-effort; re-export to GLB recommended |
| 3DS | `.3ds` | mesh | three.js 3DSLoader | Best-effort; textures via `model://` sidecars |
| DXF | `.dxf` | mesh | dxf-parser → lines/polylines/arcs/points | Line/polyline entities only; best-effort |
| Rhino 3DM | `.3dm` | CAD | rhino3dm WASM (ships with three r170) | Certification-heavy QA phase (RHINO-CERTIFICATION.md); tessellated in-app |
| STEP | `.step`, `.stp` | CAD | occt-import-js (OCCT WASM, lazy-loaded in worker, 7.3 MB) | Tessellated import only — B-rep → mesh at OCCT defaults |
| IGES | `.iges`, `.igs` | CAD | occt-import-js | Same as STEP |
| IFC (BIM) | `.ifc` | CAD | web-ifc (WASM, lazy, worker) | Element stats; tessellation bounded by web-ifc defaults |
| LAS/LAZ | `.las`, `.laz` | point cloud | @loaders.gl/las (laz-perf WASM, worker) | **LAS v1.0–v1.3 only** (v1.4 rejected gracefully, asks for v1.3 re-export); classification/elevation filtering; intensity → grayscale ramp |
| Gaussian splat | `.splat` | gaussian splat | Custom parser (headerless, 32 bytes/splat, size-validated) rendered via `@mkkellogg/gaussian-splats-3d` | No magic bytes (detection = size multiple + re-validation); no SH toggles yet |
| Gaussian-splat PLY | `.ply` (splat-classified) | gaussian splat | PLY→splat record converter | Same rendering limits as `.splat` |
| VRML | `.wrl`, `.vrml` | scene | three.js VRMLLoader | Best-effort |
| VTK | `.vtk` | mesh | three.js VTKLoader | Best-effort |
| AMF | `.amf` | mesh | three.js AMFLoader | Best-effort |
| OFF | `.off` | mesh | Custom ASCII parser | — |

Counts: **28 file extensions**, **22 format entries**, 5 representations.

## 3.2 Export matrix (complete)

Export buttons appear in the panel and gate on the *loaded asset's* capabilities.

| Target | Ships as | Requires | Carries | Lossy notes |
|---|---|---|---|---|
| GLB | single file | triangle faces | full three.js scene: PBR materials, textures, animations, node transforms | — |
| OBJ | folder package: `model.obj` + `model.mtl` + `textures/` | triangle faces | geometry with proper `o`/`g` groups and per-material `usemtl`; diffuse/emissive/normal/AO/metalness-roughness/bump/alpha maps wired (`map_Kd`, `map_Ke`, `map_Nm`, `map_Ka`, `map_Pm`, `map_Pr`, `map_bump`, `map_d`) | Materials that can't be re-encoded are listed in the export notice, never silently dropped. Extremely large models: try GLB/USDZ instead (single-file text size limit). |
| FBX | **OBJ+MTL+textures package** with clear notice | triangle faces | same as OBJ | **Not a native FBX writer yet** — no in-engine FBX serializer exists; real FBX writing is on the 0.4.0 roadmap. Use a DCC for FBX output. |
| USD | folder package: `model.usda` + `geometries/` + `textures/` | triangle faces | full scene as ASCII USD | — |
| USDC | same USD folder package (notice explains) | triangle faces | same as USD | True binary-crate export requires OpenUSD — saved as USD folder instead |
| USDZ | single file | triangle faces | zipped USD package | — |
| STL | single file | triangle faces | surface geometry only | **Warning shown:** materials, textures, vertex colors, cameras, animation discarded |
| PLY | single file | triangle faces **or** point cloud | geometry + vertex colors | **Warning shown:** textures/materials/animation discarded. Point clouds: writes exactly the filtered visible set, with a status note stating the exported point count |
| (splats) | copy-original | splat assets | raw capture | No mesh export — correct by design |

All exporters run on a **baked clone**: the Orientation panel's rotation is applied at export time (what you see is what exports), and the live scene is never mutated.

## 3.3 The Format Gate (load-safety pipeline)

Every file, every format:

1. **Extension check** — unknown extensions rejected before any bytes are read; the accepted set and its per-format metadata live in one registry (`formatRegistry.ts`) cross-verified against file associations and launch-args by a registration-matrix test.
2. **Content sniff** — magic-byte verification ("extension is a hint, content is the verdict"). Mismatches name the detected type (e.g. renamed ZIP masquerading as `.glb`). Headerless `.splat` is validated by consistent 32-byte record size instead.
3. **Resource budget** — decided *before* parse from headers where available, re-checked post-load against real geometry.

| Budget | Mesh/CAD | Point cloud | Splat | Any file |
|---|---|---|---|---|
| Confirm dialog (warn) | — | — | — | > 256 MB |
| Refuse (block) | > 12M triangles | > 8M points | > 10M splats | > 1 GB |

4. **Loader dispatch** — per-format engines (lazy WASM keeps startup light: rhino3dm ≈1.2 MB, web-ifc ≈2.5 MB, OCCT ≈7.3 MB fetched on first CAD load, cached thereafter).
5. **Post-load re-check** — catches header liars and CAD tessellation blowups (too-many-points / too-many-triangles).
6. **Structured errors** — `unsupported-format`, `sniff-mismatch`, `too-large`, `too-many-points`, `too-many-triangles`, `decode-failed`, `sidecar-missing`, `engine-unavailable`, `feature-unsupported` — each surfaces a user-actionable message (e.g. "re-export as LAS v1.3").

## 3.4 Round-trip guidance (honest-advice copy)

- **Best round-trip path:** anything → **GLB** (or USDZ for AR/USD ecosystems). GLB is the gold path: full material/texture/animation fidelity both ways.
- **Maya/DCC handoff:** OBJ export is deliberate about MTL + textures (0.3.3 fixed shader assignment) — verified by manual Maya round-trip in the release matrix.
- **CAD/BIM:** viewers get a tessellated approximation, not the B-rep — that's inherent to STEP/IGES/IFC/3DM in any browser-grade engine; document it plainly.
- **Lidar:** LAS v1.4 → re-export v1.3; E57 lands in 0.4.0 (own-parser decision recorded in the roadmap).
- **Splats:** capture-format in, original file out — mesh conversion is out of scope.

## 3.5 Known limitations (transparency section)

- FBX: import is best-effort (documented loader gaps); export is currently an OBJ package, not native FBX.
- LAS limited to v1.0–v1.3; E57 not yet supported.
- STEP/IGES/IFC tessellation quality bounded by engine defaults (no B-rep precision UI yet).
- USD: no composition (references/payloads/variants), no cameras/lights from crate layers yet.
- Splats: `.splat` has no magic bytes; detection is size-based; no SH-degree/alpha controls yet.
- Large-asset story: budgets are in-memory (256 MB confirm / 1 GB hard cap); out-of-core octree streaming is the 0.4.0 theme.

## 3.6 On the 0.4.0 roadmap (only cite as "planned", never as existing)

Out-of-core octree streaming (LAS/LAZ, splats) · E57 own-parser · PCD loader · splat quality tools (alpha threshold, `.ksplat` conversion, SH toggles) · USD composition + crate cameras/lights · native FBX writer.

---

## Appendix — asset/tools for the site build

- App icon + installer art: `build/` (icon.ico 16–256 px, icon.png 256 px), generated by `scripts/render-icons.ts` from the raw art `icon/assetViewer_icon_rawArt.png` (0.6.0).
- UI design system: `style.md` (tokens mirrored in Part 1 above; full component styles live there).
- Copy QA anchors: README.md (highlights), `plannedUpdates/<version>/changelog.md` (0.1.2 → 0.3.3), `plannedUpdates/3d-viewer-format-support-roadmap.md` (format roadmap), `src/renderer/app/formats/formatRegistry.ts` (authoritative format table — the site's matrices must match it).
- Verification claim you may print: all 28 extensions' file associations are cross-verified in sync by `tests/registrationMatrix.test.ts`; format gate behaviors are covered by the `tsx --test` suite (`npm test`).
