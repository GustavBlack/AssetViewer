# AssetViewer 0.5.0

> **Status: SHIPPED** — built 2026-11-16; owner sign-off recorded 2026-11-20 after production use.
> Animated FBX/GLB import, per-object transform containers, an outliner, and a
> single-track animation timeline.

## Goal

Open FBX/GLB files that contain animation, see them in the scene, move / rotate /
scale each object in the grid space, and preview / scrub one global animation
timeline at the bottom of the viewport — including sliding one object's animation
in time relative to the others. The single-asset viewing flow stays as it was.

Deliberately **not** in this release: multi-track / per-object lanes, clip
blending, keyframe or curve editing, retargeting, exporting the time offsets, and
transform tooling for Gaussian splats.

## What shipped

### ANIM-1 — Animated import pipeline (req. 1)

- three.js **0.170.0** already ships everything needed (`AnimationMixer`,
  `AnimationClip`, `GLTFLoader`, `FBXLoader`, `TransformControls`); no dependency
  was added or upgraded.
- `loaders/fbx.ts` now hands the file's animation stacks to the viewer (the FBX
  path used to drop them; GLB already passed them). Any loader that returns
  `metadata.animations` (GLB/glTF, FBX, DAE) gets the same support.
- `viewer/animation/clipBundle.ts` — **one animation block per file** (req. 1.5).
  Clips are walked in file order and each property track is taken from the first
  clip that animates it: clips that animate different objects all play together at
  their exported timing; alternative takes of the same rig are never blended into
  each other. Nothing is exposed as a separately selectable clip.
- Exposed to the UI per object (`ViewerApp.getObjects()` → `animation`): clip count,
  every clip's name / duration / first and last key time, the bundled block's first
  and last key (seconds and frames) and the native frame rate. The outliner shows
  them in the row tooltip.
- **Frame rate is inferred from the key times** (`timelineMath.inferFps`): glTF
  stores none and three's FBXLoader does not surface the file's TimeMode. The lowest
  standard rate (24, 25, 30, 48, 50, 60, 120, then the NTSC rates) whose frame grid
  explains every key wins; 30 fps is assumed when none fits.
- Several animated objects can be in the scene at once (req. 1.4).

### OBJ-1 — Per-object containers and transform tools (req. 2)

- Scene graph: `orientationPivot → modelRoot → container → imported object`. Every
  imported object gets its own container; the animation plays inside it and the
  container carries the object's transform. The world-axis **Orientation** tool still
  rotates the pivot above and is independent of the new tools.
- Top-left tool switcher: **Select / Move / Rotate / Scale** (keys `1`–`4`), plus a
  contextual **Reset transform** button (only while a transform tool is active) and
  the existing **Frame** action. The gizmo is three's `TransformControls`, attached
  to the container.
- Target: the outliner selection, or the only object when a single asset is loaded
  (no outliner needed). Disabled for Gaussian splats and an empty scene.
- A gizmo drag never moves the camera — in Orbit the orbit controls are suspended
  for the drag; in Traverse a left press that lands on the gizmo starts no fly drag
  and takes no pointer lock (`TraverseHooks.blockPointer`).
- The two decorative, unwired toolbar buttons (Pan, Orbit) were removed; the help
  dialog no longer lists their never-implemented `V` / `H` / `O` shortcuts.

### OUT-1 — Outliner (req. 3)

- New **Outliner** panel at the top of the right sidebar, listing loaded objects by
  file name (repeats are numbered). It appears — expanded — the moment a second
  object is loaded and disappears when only one is left.
- Clicking a row selects that object (teal outline in the viewport, transform
  target, timeline zone); clicking it again, clicking empty list space, or `Esc`
  clears the selection. Each row has a remove button; the header has **+**
  (Add to scene).

### TL-1 — Single-track animation timeline (req. 4, 6)

- Hidden unless at least one loaded object carries animation; the other bottom
  widgets move up while it is shown.
- **Exactly one track.** A tinted zone is drawn only for the object selected in the
  outliner; with nothing selected the track is plain (ruler, playhead, and two
  hairlines marking the loop range).
- Interaction: drag = scrub the whole scene (no selection needed) · **Ctrl + drag on
  the zone** = slide that object's animation · wheel = zoom the visible time range,
  anchored at the cursor · MMB drag = pan · double-click = frame the whole animation.
- Opens framed to the global bounds (earliest first key → latest last key) and
  re-frames when the set of animated objects changes. Zooming out and then sliding
  works; the loop range follows the slid zone.
- Transport: play / pause (`Space`), loop toggle (on by default, session-only),
  current-frame readout with the range, frame rate and a `rebased` marker.
- Playback is one global clock (`viewer/animation/SceneAnimation.ts`). The loop
  range is always the whole animated sequence; shorter clips hold their last pose
  until it ends. With the loop off, playback stops on the last frame and Play
  restarts from the beginning.
- Time offsets are a scene-level preview value, snapped to whole frames, and are not
  exported (req. 4.8).

### NORM-1 — Forced start-frame normalization (req. 5)

- `timelineMath.computeLayout`: each object's native start frame (at its own frame
  rate) goes into one global spread. **More than 100 frames** apart → every block is
  rebased to the earliest start and they play concurrently from it (0 / 1001 / 8000 →
  all at 0). 100 frames or less → exported relative offsets are kept. A single object
  is never rebased. User slides apply on top.

### SCENE-1 — More than one object in the scene (prerequisite)

The viewer used to hold exactly one asset. To make the above reachable:

- **Open stays "replace"** — double-click, Ctrl+O, drag & drop, file association and
  a second launch all behave as before.
- **Add** paths: File → **Add to Scene…** (`Ctrl+Shift+O`), the outliner's **+**,
  selecting several files in the Open dialog, dropping several files at once, and a
  new **"Drop here to add to the scene"** band at the bottom of the drag overlay
  (shown only while a scene is open).
- Loads are queued, so a multi-file open never interleaves. A failed add leaves the
  scene untouched and reports why (toast + export hint).
- Gaussian splats are still viewed on their own: adding to a splat, or adding a
  splat to a scene, is refused with a message.
- Title bar shows `first-file  +N`; the status line shows `N objects | …`.
- Export: a single object at its imported transform exports **exactly as before**; a
  moved object exports with its container transform; several objects export as one
  scene (default name `scene`). Capability gating merges the objects' flags.

## Behaviour changes worth knowing

- **Camera framing covers the whole animation.** Scene bounds now include the extent
  an animation sweeps (9 sampled poses, measured at load), so an object that travels
  is not framed at its first pose and then lost. Animated skinned meshes are no
  longer frustum-culled (three culls them against a sphere cached at one pose).
- **Frame / fit keeps the real view direction.** `fitCameraToModel` measured the
  "current direction" from the *new* center, so an asset centered far from the old
  target (any centimeter-scale FBX) was framed from underneath. It now uses where the
  camera is actually looking from. This also changes the first view of static FBX
  files — to the intended 3/4 view.
- **Multi-clip files** used to play every clip at once on separate mixers (blended).
  They now play as one bundled block (see ANIM-1).
- **Viewport double-click** opens a file only when it lands on the 3D view itself and
  the Select tool is active (it used to fire from toolbar buttons too).
- FBX files are still imported in their own units (centimeters) — next to a
  meter-scale GLB they are 100× larger. Unchanged from 0.4.x; the Scale tool can
  now correct it per object.

## Files

- New: `viewer/animation/{timelineMath,clipBundle,SceneAnimation}.ts`,
  `app/ui/{timeline,outliner}.ts`, `scripts/emitAnimFixtures.py`,
  `scripts/release.mjs`, six `test-assets/fixtures/anim-*` files.
- Changed: `viewer/ViewerApp.ts` (multi-object scene, containers, gizmo, selection,
  timeline state), `viewer/controls/traverseController.ts` (`blockPointer`),
  `viewer/loaders/fbx.ts`, `app/assets/assetModel.ts` (`mergeCapabilities`),
  `app/state/viewerState.ts` (`objectCount`), `renderer/{main.ts,index.html,types.d.ts}`,
  `styles/app.css`, `main/{menu,fileOpen,index}.ts`, `preload/index.ts`.

## Verification

- `npm test` — **420/420** (370 before; +50: `timelineMath`, `sceneAnimation`,
  `animatedImport` against real Blender 4.5 exports, `sceneObjects`, and a Traverse /
  gizmo test).
- `npm run typecheck` and `npm run typecheck:addons` — clean (the new
  `viewer/animation/**` is inside the strict gate). Root `tsc -p tsconfig.json` still
  reports the same 14 pre-existing renderer errors, none new.
- **In-app, driven over CDP** (synthetic input, screenshots + pixel diffs; scripts in
  `scripts/qa/`): `checkAnimationUi.mjs` — **30/30 on the packaged
  `release/win-unpacked/AssetViewer.exe`** (import → outliner → select → scrub →
  Ctrl+slide → zoom → normalization → remove → static asset → bundled two-clip GLB →
  Ctrl+W), 0 console errors; `checkTransformGizmo.mjs` — 9/9 on the built bundle
  (object moves, camera does not, empty-space drag still navigates) in Orbit and in
  Traverse.
- **Not verified:** real-mouse input. Per the 0.4.1 lesson, synthetic CDP input skips
  Chromium's raw-input path — the gizmo-in-Traverse behaviour in particular should be
  tried with a real mouse. Skinned characters and files with several takes were
  covered by unit tests only (the fixtures are rigid-body animations). Gaussian splat
  loading was not re-run in the app (no splat fixture in the repo); its code path is
  unchanged apart from the add refusal.

## Release

- Version → **0.5.0** (`package.json`, `package-lock.json` root).
- `npm run release` runs the gates, builds both targets and assembles
  `release/v0.5.0/` (installer, blockmap, portable exe, `SHA256SUMS.txt`,
  `latest.yml`, `RELEASE_NOTES.md`). See the README's Release section.
- **Release build (2026-11-16):** `AssetViewer Setup 0.5.0.exe` (104.5 MB) +
  `.blockmap`, `AssetViewer 0.5.0.exe` (90.8 MB portable). Checksums are in
  `release/v0.5.0/SHA256SUMS.txt`.
- **Tag:** the project is now a **local-only** git repository (no remote, by owner
  decision — nothing is submitted online for now). The 0.5.0 source is committed on
  `main` and marked with the annotated tag `v0.5.0`; the bundle folder
  `release/v0.5.0/` carries the same name. `release/` itself is git-ignored.
- **Not done:** nothing was uploaded or published. The app has no self-update
  check; `latest.yml` is a version manifest only. The installer upgrade was not run
  on this machine (it would replace the owner's installed copy).
- The NSIS installer keeps `appId: com.assetviewer.app`, so running
  `AssetViewer Setup 0.5.0.exe` on a machine with 0.4.x installed upgrades it in
  place (same install folder, shortcuts and file associations). Unsigned, as before.
