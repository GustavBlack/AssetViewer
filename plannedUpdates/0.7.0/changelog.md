# AssetViewer 0.7.0 — Electron 45, three.js 0.187, security hardening

Status: **implemented 2026-11-30**. Base: 0.6.0 (`9ecace6`). Branch: `release/0.7.0`.
This release is code only: two dependency majors and the audit fixes that had to
land before feature work resumes.

## Dependency baseline

| Package | From | To |
|---|---|---|
| `electron` | `^33.4.11` | `^45.5.0` |
| `three` | `^0.170.0` | `^0.187.0` |
| `@types/three` | `^0.170.0` | `^0.187.0` |
| `@types/node` | `^22.19.19` | `^24.9.0` (installed 24.19.4) |
| `electron-builder` | `^25.1.8` | `^26.18.0` |
| `@electron/fuses` | `1.8` | `^2.1.3` |

`vite` stays at 6.4.3 and `vite-plugin-electron` at 0.28.8; both build and package
with Electron 45.

## Security

- **Navigation and window-open.** `createWindow.ts` denies `window.open` and
  blocks `will-navigate` / `will-redirect` away from the app origin. The origin
  predicate is `src/main/appOrigin.ts` (`assetviewer://app` or the dev-server
  origin).
- **IPC sender validation.** Every `ipcMain.handle` / `ipcMain.on` handler goes
  through `handleTrusted` / `onTrusted`, which require the sender to be the main
  window's webContents and the frame URL to be the app origin.
- **Read allowlist.** `renderer:read-file` reads only files the user opened
  (dialog, launch argument, second instance) or dropped. Dropped paths are
  registered through `renderer:register-dropped` after an existence and
  supported-extension check. `renderer:set-model-root` accepts only a folder that
  holds an allowed file.
- **IPC argument validation.** `src/main/ipcValidation.ts` validates export
  formats, base names, folder names, relative paths, association extensions and
  family ids. `saveExportPackage` re-checks containment for every file and
  rejects `..`, absolute, drive-letter and UNC paths.
- **Fuses and ASAR integrity.** `electron-builder.yml` flips `runAsNode` off,
  cookie encryption on, `NODE_OPTIONS` and CLI inspect off, embedded ASAR
  integrity on, `onlyLoadAppFromAsar` on, and file-protocol extra privileges off.
- **CSP.** Added `object-src 'none'; base-uri 'none'; form-action 'none'`.
- **Protocol containment.** `assetviewer://` and `model://` realpath the target
  and re-check that it stays inside the served root, so a symlink or junction
  cannot escape.
- **DevTools and QA.** DevTools open only in an unpackaged dev build and the menu
  role is absent from packaged builds. `--qa` is honoured only when unpackaged or
  when `ASSETVIEWER_QA=1` is set.
- **Preload surface.** The generic `send(channel, data)` escape hatch is replaced
  by explicit `minimize` / `maximize` / `close` / `fullscreen` methods.

## three.js 0.187 migration

- `RGBELoader` → `HDRLoader` (r180).
- `USDZLoader` → `USDLoader` (r179); the local crate composer is unchanged.
- `GTAOPass` r187 renamed its visibility hooks to private `_overrideVisibility` /
  `_restoreVisibility`. `SceneAoPass` now hides the excluded gizmo objects around
  `super.render()` instead of overriding the removed methods.
- `PCFSoftShadowMap` → `PCFShadowMap` (r182).
- `THREE.Clock` → `THREE.Timer` with `connect(document)` (r183/r174).
- PLY `float64` attributes are converted to `Float32BufferAttribute` before
  rendering (r185).
- Text `.gltf` parsing now uses `parseAsync`; `GLTFLoader.parse` returns void.
- VTK geometry is wrapped in a mesh and AMF uses the synchronous `parse` API.

## Verification

- `npm test`: 592 tests pass (582 before; 10 new for `appOrigin`,
  `ipcValidation` and `readAllowlist`).
- `npm run typecheck` and `npm run typecheck:addons` pass.
- `npm run build:portable` packages Electron 45.5.0 with fuses applied.
- `npx @electron/fuses read` on the packaged exe reports the intended states:
  RunAsNode disabled, cookie encryption enabled, NODE_OPTIONS and CLI inspect
  disabled, embedded ASAR integrity enabled, only-load-from-ASAR enabled,
  file-protocol extra privileges disabled.
- Packaged QA (CDP, `ASSETVIEWER_QA=1`): a GLB and a text glTF both load; the CSP
  is the hardened policy; `readFile('C:\\Windows\\win.ini')` returns null; the
  opened fixture reads back; `window.open` returns null; `location.href` stays on
  `assetviewer://app/index.html`; `exportPackage` with `folderName: '..'` is
  rejected; no renderer console errors.
- `scripts/qa/checkPreferences.mjs`: 32/32 (settings persistence, boot order,
  corrupt-file recovery, v1 migration).
- `scripts/qa/checkSettings.mjs`: 35/35 (settings window, tabs, focus, file
  associations, About).
- `scripts/qa/checkAnimationUi.mjs`: 30/30 (FBX/GLB animation, timeline, outliner,
  scrub/slide, transform tools).
- `scripts/qa/checkTransformGizmo.mjs`: 9/9 (gizmo moves the object, not the
  camera, in Orbit and Traverse).
- `scripts/qa/checkSpaceMouse.mjs`: 47/47 (WebHID permission, capture, takeover,
  sensitivity, persisted settings).
- Two stale QA expectations were corrected to the 0.6.0 behaviour: the Settings
  tab order now includes Viewer, and the outliner is visible for any non-empty
  scene.

## Not done / still open

- **Code signing.** No certificate is configured; the exe and installer are
  unsigned. electron-builder reads `CSC_LINK` / `CSC_KEY_PASSWORD` when one is
  supplied.
- **Full manual format matrix.** The packaged QA covered GLB, text glTF, FBX and
  OBJ. The remaining formats are covered by the unit/round-trip tests, not by a
  manual open/export pass in this build.
- **Visual re-baseline.** three r181/r187 change PBR and PMREM output; no
  golden-image comparison was run.
- **SpaceMouse hardware.** The WebHID path was not exercised on hardware in this
  build.
