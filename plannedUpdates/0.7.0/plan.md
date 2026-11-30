# AssetViewer 0.7.0 — Electron 45, three.js 0.187, security hardening

Status: **implemented 2026-11-30**. Base: 0.6.0 (`9ecace6`). Branch: `release/0.7.0`.
Results and the remaining gaps: `changelog.md`.
Scope: code only. No feature work. Two dependency majors and the audit fixes that
must land before feature development resumes.

## 0. Done when

- `npm test`, `npm run typecheck` and `npm run typecheck:addons` pass.
- `npm run build:portable` produces an exe that launches and opens, renders and
  exports every registered format.
- `npx @electron/fuses read --app release/win-unpacked/AssetViewer.exe` shows the
  fuse states listed in WP5.
- A renderer cannot navigate away from the app origin, cannot open a window, and
  cannot read a path the user did not open.
- `scripts/qa` passes against the packaged build.

## 1. Order of work

1. WP1 — dependency baseline and install.
2. WP2 — Electron 45 runtime compatibility.
3. WP3 — navigation, window-open and IPC sender guards.
4. WP4 — IPC argument validation and export containment.
5. WP5 — fuses, ASAR integrity and signing posture.
6. WP6 — CSP, protocol realpath, DevTools/QA gating.
7. WP7 — three.js 0.187 migration.
8. WP8 — verification matrix and release.

WP1–WP2 first because a broken Electron install blocks every later check. WP3–WP6
are independent of WP7 and can be reviewed separately. WP7 is the largest diff and
goes last so the security work is not mixed with rendering changes.

## 2. WP1 — dependency baseline

`package.json`:

| Package | From | To | Reason |
|---|---|---|---|
| `electron` | `^33.4.11` | `^45.5.0` | 33 is EOL; Electron supports the latest three majors |
| `@types/node` | `^22.19.19` | `^24.9.0` | Electron 45 bundles Node 24.22 and its own package depends on `@types/node ^24.9.0` |
| `electron-builder` | `^25.1.8` | `^26.18.0` | current line; supports Electron 45 and `electronFuses` |
| `@electron/fuses` | `1.8` | `^2.1.3` | current line; used by electron-builder's fuse integration |
| `three` | `^0.170.0` | `^0.187.0` | current release |
| `@types/three` | `^0.170.0` | `^0.187.0` | must match `three` |

Keep `vite ^6.4.3` and `vite-plugin-electron ^0.28.8` for the first install. If
electron-builder 26 or the Electron 45 binary fails to build with them, fall back
to `vite-plugin-electron ^1.2.0` (peer `vite >= 6`) and
`vite-plugin-electron-renderer ^1.0.0`; do not upgrade Vite in this release unless
that fallback also fails.

Install and record:

```bash
npm install
npm ls electron three @types/three electron-builder
npx electron --version
```

Electron 42+ downloads its binary on first run instead of `postinstall`. CI and a
clean checkout must run `npx electron --version` (or `npx install-electron`) before
`electron-builder`, otherwise packaging starts without a binary.

## 3. WP2 — Electron 45 runtime compatibility

Checked against the Electron breaking-changes list for 34–45:

- **Sandboxed preload (45.0).** `Buffer`, `setImmediate`, `clearImmediate` and the
  `events`/`timers`/`url` `require` shims are gone. `src/preload/index.ts` uses only
  `electron` and `process.argv`; no change expected. Verify the preload still loads
  in a packaged build (the About modal reads `electronAPI.aboutInfo()`).
- **Dialogs (43.0).** Without `defaultPath`, open/save dialogs now start in
  Downloads and no longer restore the last folder. `saveExportPackage` passes no
  `defaultPath`. Add a module-level last-export directory in `src/main/exportFile.ts`
  and pass it to `showOpenDialog`; `saveExportFile` already passes a `defaultPath`.
- **`app.commandLine` (36.0).** Switches are lowercased. `user-data-dir` is already
  lowercase in `createWindow.ts`; no change.
- **32-bit Windows (44.0).** No ia32 binaries. Confirm the build targets x64 only
  (electron-builder defaults to the host arch).
- **Renderer clipboard (44.0).** Removed from renderers. The app uses no clipboard
  API in the renderer.
- **Chromium 156.** Re-test WebGL2, WebHID (SpaceMouse permission filter in
  `src/main/hidAccess.ts`), `fetch()` on `assetviewer://`/`model://`, CSP, and
  `webUtils.getPathForFile` for drag-and-drop.

No code change is expected in `src/main/index.ts` for the Electron API surface
itself; this WP is a compatibility pass plus the dialog default-path change.

## 4. WP3 — navigation, window-open and IPC sender guards

`src/main/createWindow.ts`, after the window is created:

- `win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))`.
- `win.webContents.on('will-navigate', (event, url) => { if (!isAppUrl(url)) event.preventDefault() })`.
- The same guard on `will-redirect`.
- `isAppUrl(url)`: true for the dev-server origin when `VITE_DEV_SERVER_URL` is set,
  and for `assetviewer://app/` in production. Put it in a small pure module
  (`src/main/appOrigin.ts`) so it can be unit-tested without Electron.

`src/main/index.ts`:

- Add `assertTrustedSender(event)`:
  - `event.sender === mainWindow?.webContents`;
  - `event.senderFrame?.url` passes `isAppUrl`.
- Call it at the top of every `ipcMain.handle` and `ipcMain.on` handler, including
  the synchronous `settings:*` handlers and `spacemouse:set-allowed`.
- On failure, log and return `null`/`undefined` (or throw for `handle`); never
  perform the action.

`src/preload/index.ts`:

- Replace the generic `send(channel, data)` escape hatch with explicit
  `minimize()`, `maximize()`, `close()`, `fullscreen()` methods. Update
  `src/renderer/main.ts` call sites.
- Remove the dead `window:get-position` / `window:move` sends in
  `src/renderer/main.ts` (no main-process handler exists).

Tests: `tests/appOrigin.test.ts` for `isAppUrl` (dev URL, `assetviewer://app/...`,
`https://example.com`, `file://`, `javascript:`). The Electron event wiring itself
is checked manually in WP8.

## 5. WP4 — IPC argument validation and export containment

Add `src/main/ipcValidation.ts` (pure, no Electron) with the validators below, and
unit-test it.

- **`renderer:read-file`.** Main keeps a `Set<string>` of realpath'd allowed files.
  Populate it from:
  - `openFileWindow` / `openFilesWindow` results;
  - the launch path from `pickModelPathFromArgv`;
  - a new `renderer:register-dropped` IPC for drag-and-drop paths, validated as:
    existing file, extension in `supportedExtensions()`.
  Reject any other path. This keeps the renderer from reading arbitrary files while
  still allowing dropped models.
- **`renderer:set-model-root`.** Accept only a directory that is the parent of an
  allowed file, or inside an allowed root. `fs.realpath` it before storing.
- **`renderer:list-usd-sidecars`.** Require `dirPath` to equal the active model root
  (or be inside it), `rootFileName` to be a basename, and cap `rootText` length.
- **`renderer:export-file`.** Validate `format` against `EXPORT_FILTERS` keys and
  reduce `defaultBaseName` to a basename.
- **`renderer:export-package`.** Validate `folderName` (no separators, no `..`, no
  drive/UNC prefix) and every `relativePath`: resolve against `destRoot` and reject
  anything that does not stay inside it. This is the containment re-check the audit
  asked for.
- **`associations:list`.** Validate every extension against the union of
  `FILE_FAMILIES[].extensions`; reject anything else before `reg query`.
- **`associations:apply` / `associations:remove`.** Validate every family id
  against `FILE_FAMILIES[].id`.
- **`spacemouse:set-allowed`.** Boolean only.
- **`settings:write` / `settings:quarantine`.** Already capped at 256 KiB in
  `settingsFile.ts`; add a string type check at the IPC boundary.

Tests: `tests/ipcValidation.test.ts` for path containment (absolute, `..`, drive
letters, UNC, symlink-style input), extension allowlists and family ids.

## 6. WP5 — fuses, ASAR integrity and signing posture

`electron-builder.yml`:

```yaml
electronFuses:
  runAsNode: false
  enableCookieEncryption: true
  enableNodeOptionsEnvironmentVariable: false
  enableNodeCliInspectArguments: false
  enableEmbeddedAsarIntegrityValidation: true
  onlyLoadAppFromAsar: true
  grantFileProtocolExtraPrivileges: false
```

`asar: true` stays; do not set `asar.disableIntegrity`. electron-builder flips the
fuses after packaging and before signing.

Verify:

```bash
npx @electron/fuses read --app release/win-unpacked/AssetViewer.exe
```

Signing: no certificate is available on this machine. Keep the build unsigned and
record it as a release blocker in the changelog; electron-builder already reads
`CSC_LINK` / `CSC_KEY_PASSWORD` when a certificate is supplied, so no code change is
needed to enable signing later.

## 7. WP6 — CSP, protocol realpath, DevTools/QA gating

- **CSP** (`src/renderer/index.html`): add `object-src 'none'; base-uri 'none';
  form-action 'none'` to the existing policy. (`frame-ancestors` is ignored in a
  meta CSP, so it is not added there.)
- **Protocol containment** (`src/main/protocol.ts`, `src/main/modelAssets.ts`):
  after the existing prefix check, `fs.realpathSync` the target and re-check that it
  stays inside the root. Return 403 when a symlink/junction escapes; 404 when the
  target does not exist.
- **DevTools** (`src/main/createWindow.ts`, `src/main/menu.ts`): open DevTools only
  when `!app.isPackaged` and a dev-server URL is present. Remove the
  `toggleDevTools` menu role from packaged builds.
- **`--qa`** (`src/main/createWindow.ts`, `src/preload/index.ts`): honour
  `--qa` only when `!app.isPackaged` or `process.env.ASSETVIEWER_QA === '1'`.
  `additionalArguments` follows the same rule. Update `scripts/qa` to set the env
  var for packaged runs.

## 8. WP7 — three.js 0.187 migration

Confirmed against the three.js migration guide (170 → 187) and the r187 source:

- **`RGBELoader` → `HDRLoader`** (r180). `src/renderer/viewer/ViewerApp.ts` imports
  `RGBELoader`; `three/addons/loaders/RGBELoader.js` is now a deprecated subclass
  that logs a warning. Rename the import, field and type.
- **`USDZLoader` → `USDLoader`** (r179). `src/renderer/viewer/loaders/usd.ts` imports
  `USDZLoader`; it is now a deprecated subclass of `USDLoader`. Switch to
  `three/addons/loaders/USDLoader.js`. Keep the local crate composer
  (`./usd/USDLoader`) for binary crate roots. Re-check the `/crate/i` fallback
  message still matches the new loader's error text.
- **GTAOPass visibility hooks** (r187). `GTAOPass` renamed `overrideVisibility` /
  `restoreVisibility` to `_overrideVisibility` / `_restoreVisibility`, and the
  `@types/three` declaration does not expose them. `SceneAoPass` in
  `src/renderer/viewer/postprocessing.ts` currently overrides the old names, so the
  gizmo-exclusion would silently stop working. Replace the two overrides with
  hiding the excluded objects around `super.render()` (or override `render()` and
  toggle visibility there). Verify the transform gizmo does not write into the AO
  buffer.
- **`PCFSoftShadowMap` → `PCFShadowMap`** (r182). `ViewerApp.ts` sets
  `PCFSoftShadowMap`; it is deprecated for `WebGLRenderer` and `PCFShadowMap` is now
  soft. Change both assignments (constructor and the shadow-quality setter around
  line 1776).
- **`THREE.Clock` → `THREE.Timer`** (r183). `ViewerApp.ts` uses `new THREE.Clock()`
  and `clock.getDelta()`. `Timer` is in core since r179; call `timer.connect(document)`
  to keep the old page-visibility behaviour (r174), then `timer.update()` before
  `timer.getDelta()`.
- **FBXLoader Z-up conversion** (r184). `FBXLoader` now converts +Z-up models to
  +Y-up automatically. `src/renderer/viewer/loaders/fbx.ts` applies no manual
  rotation, but the orientation pipeline and `tests/orientation.test.ts` /
  `tests/fbxScene.test.ts` may assume the old result. Re-run those tests and update
  expectations only where the new loader's output is correct.
- **PLYLoader data types** (r185). `PLYLoader` now honours the file's data types, so
  `float64`/`double` fields produce `Float64Array` attributes. `src/renderer/viewer/loaders/ply.ts`
  renders the geometry directly; convert `position`, `normal`, `uv` and `color`
  attributes to `Float32BufferAttribute` before creating the mesh/points.
  `PLYExporter` (r185) also honours attribute types; check `tests/ply.test.ts` and
  export round-trips.
- **GLTFExporter node order** (r177). Parent node indices are now pushed first.
  Update `tests/exportRoundTrip.test.ts` / `tests/gltfLoader.test.ts` if they assert
  node order.
- **PMREM and PBR changes** (r181, r187). PMREMs now use cube render targets and PBR
  energy conservation changed; environment lighting and material brightness will
  look different. Re-baseline visual QA and any golden-image checks; do not weaken
  tests to hide a regression.
- **Deprecations kept for now:** `VTKLoader` (r185, no replacement) stays in
  `src/renderer/viewer/loaders/niche.ts` with a TODO. `DRACOLoader.setDecoderConfig`
  is not used; `setDecoderPath` is fine. `TransformControls.getHelper()`,
  `OutputShader`, `LuminosityHighPassShader`, `Pass`, `FullScreenQuad` and
  `three/addons/libs/fflate.module.js` still exist in r187.

## 9. WP8 — verification matrix

Run in this order:

```bash
npm test
npm run typecheck
npm run typecheck:addons
npm run build:portable
```

Then, against the packaged exe:

- Launch, open one fixture per format (GLB, glTF, FBX, OBJ, USD/USDA/USDC/USDZ, STL,
  PLY, 3MF, DAE, 3DS, 3DM, STEP, IGES, IFC, DXF, VRML, VTK, AMF, OFF, SPLAT, LAS).
- Export GLB, OBJ, FBX (embedded and package), USD, USDC; confirm the package
  containment check rejects a `../` relative path.
- Settings persistence across restart; SpaceMouse and gamepad; drag-and-drop;
  file associations apply/remove.
- Security probes from the renderer console:
  - `window.open('https://example.com')` returns `null`;
  - `location.href = 'https://example.com'` is blocked;
  - `electronAPI.readFile('C:\\Windows\\win.ini')` returns `null`;
  - `electronAPI.exportPackage({ folderName: '..', files: [] })` is rejected.
- `npx @electron/fuses read --app release/win-unpacked/AssetViewer.exe`.
- `scripts/qa` against the packaged build with `ASSETVIEWER_QA=1`.

Record the results in `plannedUpdates/0.7.0/changelog.md` (code only).

## 10. Risks and rollback

- **Visual drift.** three r181/r187 change PBR and PMREM output. Expect golden-image
  updates; review them as intended changes, not as test weakening.
- **FBX orientation.** The r184 Z-up conversion can flip existing FBX fixtures.
  Confirm with `RotationTest.fbx` before changing test expectations.
- **Preload shims.** If the preload grows a Node dependency, it must be bundled;
  sandboxed preloads no longer have `Buffer` or the module shims.
- **Packaging.** electron-builder 26 + Electron 45 + fuses is the highest-risk
  combination; build early, before WP7, to separate packaging failures from
  rendering failures.
- **Rollback.** Work on `release/0.7.0`; `v0.6.0` is tagged. Revert `package.json` /
  `package-lock.json` and the WP diffs independently; WP3–WP6 do not depend on WP7.
