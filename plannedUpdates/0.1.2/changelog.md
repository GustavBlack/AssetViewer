# AssetViewer 0.1.2 — Changelog

## Fix: Environment / image-based lighting (regression)

**Symptom:** Environment light, "Show environment as background", Intensity, and
Rotation all had no effect. The app's lighting panel appeared dead.

**Root cause:** Every environment HDR failed to load with
`TypeError: Failed to fetch` — the renderer console showed
`Fetch API cannot load assetviewer://app/env/*.hdr. URL scheme "assetviewer" is not supported.`

Two compounding problems:

1. **Custom schemes were never Fetch-capable.** The app served its shell through
   `protocol.registerFileProtocol()` (the legacy callback API). That served
   ordinary subresource loads (`<script>`, `<link>`, `<img>`) but could **not**
   serve the Fetch API — and Three.js `RGBELoader` loads `.hdr` environment
   maps via `fetch()`.
2. **Scheme privileges were being dropped.** `registerPrivilegedScheme()` and
   `registerModelAssetScheme()` each called
   `protocol.registerSchemesAsPrivileged()`, but that API is **NOT additive** —
   the second call silently erased the first, so `assetviewer://` lost its
   `standard` / `supportFetchAPI` privileges and the Fetch API rejected it
   ("URL scheme is not supported").

Because `scene.environment` was never populated, every environment control had
nothing to act on.

**Fix:**
- Migrated both custom protocols to the modern `protocol.handle()` API backed
  by `net.fetch(pathToFileURL(...))`, which returns a proper streaming
  `Response` the Fetch API can consume (`src/main/protocol.ts`,
  `src/main/modelAssets.ts`).
- Registered **both** schemes in one `registerSchemesAsPrivileged` call in
  `registerPrivilegedScheme()` (protocol.ts), removing the separate
  `registerModelAssetScheme()` so the additive-overwrite bug cannot recur.

## New: Export progress feedback + flood-click lock

**Symptom:** Clicking an export button gave no visual feedback; because the
native save/folder dialog takes a moment to appear, the app seemed stalled and
users flooded the export button.

**Fix:**
- `src/renderer/index.html` — added a centered "Preparing export" overlay
  (spinner + looping indeterminate progress bar) inside the viewport.
- `src/renderer/styles/app.css` — the viewport drops to **grayscale + dimmed**
  while exporting, with `pointer-events: none` (cursor: progress).
- `src/renderer/main.ts` — `handleExport` is now guarded by an `isExporting`
  lock (repeat clicks ignored), the overlay shows **immediately** on click, and
  is restored in `finally` when the save dialog resolves (saved **or** cancelled).

## Engineering notes
- `tsconfig.electron.json`: `moduleResolution` changed `bundler` → `node` (the
  `bundler` setting is invalid with `module: CommonJS` in TS 5.x).
- `src/main/modelDirectory.ts`: `readdir` result typed as `Dirent[]` (previous
  `Awaited<ReturnType<typeof fs.readdir>>` resolved to the wrong overload).
- Cleaned up ad-hoc CDP probe scripts (`cdp_probe.mjs`, `cdp_fetch.mjs`) after
  use.
