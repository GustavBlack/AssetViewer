# Deep research plan for AssetViewer

## Executive summary

**Recommended baseline:** build the app in **TypeScript + Electron + Vite + Three.js**, keep the renderer as a local web app, and bundle a **native USD conversion toolchain as sidecar resources** inside the distributable. That recommendation is driven by one requirement above all others: a **portable Windows 11 executable with no install step and no external dependency on a system browser runtime**. Electron ships Chromium + Node.js together, while Tauri depends on **WebView2** on Windows, which is preinstalled on Windows 11 but is still a system runtime decision rather than a fully self-contained browser stack. Electron-builder can also produce a **Windows portable target**, though that target **extracts resources to a temp unpack directory at launch**, so it is “single downloadable EXE, no installer” rather than “never expands anything anywhere.” citeturn4search0turn37search8turn38view0turn38view1turn39search2turn42view2

For the **USD / USDC / USDZ** requirement, the strongest primary path is **OpenUSD + Adobe USD File Format Plugins**, not `usd_from_gltf`. Adobe’s plugin suite is explicitly designed for interchange between USD and **FBX / glTF / OBJ**, and its glTF plugin supports scene up axis, units, hierarchy, transforms, animations, cameras, skinning, instancing, skeletons, materials, and export; its FBX and OBJ plugins provide additional import/export coverage with caveats clearly documented in their feature tables. By contrast, Google’s `usd_from_gltf` repo is **archived**, its README says it is focused on **AR Quick Look / USDZ**, and it explicitly warns that its emulation can be **lossy** and “not well suited as an interchange format.” citeturn30view0turn30view1turn34view0turn33view1turn15search0turn35view1

Because Adobe’s plugin README lists support for **Pixar USD 23.08–25.11**, the safest pin for the initial exporter implementation is **OpenUSD 25.11**, not the newest OpenUSD release line. OpenUSD itself documents Windows support and the standard `build_usd.py` build path, while Adobe documents the exact CMake-based build/install flow for the file format plugins. citeturn30view0turn31view0turn31view1turn36view1

The viewer itself should remain simple and lightweight: a single main window with a Windows 11-style title bar, dark Mica-like backdrop, rounded geometry, a central viewport, a left control rail for **lighting** and **visualization toggles**, and a bottom-left **polycount** readout. Windows 11 design guidance calls for **8 px corner radius for top-level containers**, **4 px** for in-page elements, a standard title bar height of **32 px**, and recommends **Mica** as a performant foundation layer for long-lived windows and especially the title bar area. Electron exposes Windows title bar overlay APIs and `setBackgroundMaterial('mica')` on Windows 11 22H2+. citeturn43search7turn43search5turn43search0turn43search6turn23view0

## Recommended architecture and runtime

### Runtime choice

The best fit for this exact brief is **Electron with a hardened preload bridge**. Electron officially describes itself as combining **Chromium and Node.js**, and its security guidance recommends keeping **context isolation enabled**, exposing only narrow APIs via `contextBridge`, and avoiding direct Node access in the renderer. Preload scripts run with privileged access, while the renderer is web content and should stay isolated. citeturn4search0turn44search0turn44search1turn44search2turn44search9turn44search12

Tauri is attractive for size and native feel, and its current docs state that it uses **WebView2**, that WebView2 **comes preinstalled on Windows 11**, and that Windows bundles are primarily **NSIS/MSI installers**. That makes Tauri excellent for small Windows apps, but not the best first choice when your non-negotiable requirement is a **portable, self-shippable EXE** carrying both a browser engine and native USD conversion helpers. citeturn39search0turn39search2turn42view0turn42view1turn42view2

Node single-executable approaches belong in the comparison, but they are not the right primary architecture here. The official Node.js **Single Executable Applications** feature is designed to inject a bundled script into the `node` binary and run that embedded script without Node being separately installed. That is useful for CLI tools and services, but it does **not** replace a desktop browser runtime for a Three.js UI. In other words: **Node SEA / pkg-class solutions are useful for helper tools, not for the main viewer window**. citeturn40search0

A native **C++ + CEF** shell is technically possible and would also give you a bundled Chromium runtime, but the complexity is much higher than Electron for no meaningful gain in the first release. CEF is a Chromium Embedded Framework with automated builds, but adopting it means taking on native windowing, native IPC, resource packing, and a much heavier build/debug surface area. citeturn41view0

### Packaging comparison

| Option | What it gives you | Main downside | Verdict |
|---|---|---|---|
| **Electron + electron-builder portable** | Bundled Chromium + Node, one-file portable target, easiest path for Three.js desktop UI | Largest package; portable target unpacks to TEMP on launch | **Recommended** |
| **Tauri** | Small bundles, native Rust host, good Windows 11 fit | Depends on WebView2 runtime; standard Windows outputs are installers | Strong secondary option |
| **Node SEA / pkg-style** | Single EXE for Node logic | Not a browser shell for a Three.js desktop viewer | Use only for helper utilities |
| **C++ + CEF** | Fully embedded Chromium with native shell | Highest complexity and maintenance cost | Not recommended for v1 |

This comparison is based on Electron’s platform model, electron-builder’s portable target docs, Tauri’s WebView2 and Windows bundling docs, and Node’s SEA docs. citeturn4search0turn37search8turn38view0turn38view1turn39search0turn39search2turn42view2turn40search0

### Architecture

```mermaid
flowchart LR
    A[Electron Main Process] --> B[Preload Bridge]
    B --> C[Renderer UI]
    C --> D[Three.js Viewport]
    C --> E[Inspector Panels]
    C --> F[Polycount HUD]

    A --> G[Native Export Service]
    G --> H[OpenUSD 25.11]
    G --> I[Adobe USD File Format Plugins]
    G --> J[Optional usd_from_gltf]
    G --> K[Optional FBX2glTF]

    C --> L[Open File]
    L --> D
    C --> M[Export USD / USDC / USDZ]
    M --> G
```

### Shell settings to use

Use a normal `BrowserWindow`, not a fully frameless custom shell. Keep Windows caption buttons, but blend the content area into the title bar using `titleBarStyle: 'hidden'` plus `titleBarOverlay`. On Windows 11 22H2+, call `win.setBackgroundMaterial('mica')`. That gets you the Windows 11 system feel, preserves native behaviors, and avoids reimplementing non-client window chrome. citeturn21search0turn21search1turn23view0turn23view2

## Windows 11 UI specification

The UI you described should be formalized as follows:

**Window shell:** a centered application window styled as a Windows 11 desktop app, with the standard caption buttons at top-right, a dark title bar that visually blends into the content area, and a subtle Mica-like surface. Title bar target height should be **32 px**, matching Windows guidance. Window corners should be treated as **8 px top-level rounding** in the actual top-level shell and **4 px** on internal controls and buttons. Rounded corners disappear naturally when the window is snapped or maximized, which matches Windows 11 behavior. citeturn43search5turn43search7turn43search4

**Visual character:** dark theme first. Base palette should be near-black charcoal with slightly warmer gray panels so the app feels a little “retro workstation” rather than generic gamer UI. The retro feel should come from **typography and instrumentation**, not skeuomorphism: use a modern Windows font for controls and a monospaced font only for tiny readouts like triangle count, dimensions, file size, and export status. The system backdrop itself should use Mica, because Microsoft specifically recommends Mica as the foundation layer for long-lived windows and for the title bar area, and because Mica is designed to be efficient by sampling wallpaper once instead of continuously blurring everything. citeturn43search0turn43search3turn43search6turn43search15

**Layout:** the main viewport occupies most of the client area. A left-side rail contains collapsible cards for **Lighting**, **Visualization**, and **Viewport**. Each card uses rounded 4 px edges, subdued separators, and flat toggles. The polycount display sits at the **bottom-left of the viewport** as a low-profile HUD pill. That should show at minimum `TRIS`, and optionally `VERTS`, `MESHES`, and `MATERIALS`. This UI is consistent with Windows 11 geometry guidance and with the system title bar guidance that recommends blending the title bar with the rest of the window rather than making it look like a separate strip. citeturn43search7turn43search5turn43search8

**Controls to implement in v1:** ambient intensity, directional intensity, environment intensity slider placeholder, wireframe toggle, normals toggle, bounding box toggle, grid toggle, auto-frame button, reset camera button, and export actions for **USD**, **USDC**, and **USDZ**. The viewport itself is Three.js. For bounding box and vertex normals specifically, the existing Three.js helpers are a good fit: `BoxHelper` visualizes a world-axis-aligned bounding box, and `VertexNormalsHelper` visualizes vertex normals for meshes that have normals or computed normals. citeturn18view3turn18view4

### Suggested renderer structure

```html
<div id="app-shell">
  <header id="titlebar">
    <div id="titlebar-drag-region">
      <div class="app-icon"></div>
      <div class="app-title">AssetViewer</div>
      <div class="file-pill" id="current-file-pill">No file loaded</div>
    </div>
  </header>

  <main id="content">
    <aside id="left-rail">
      <section class="panel-card">
        <h2>Lighting</h2>
        <label>Ambient <input id="ambient-intensity" type="range" min="0" max="4" step="0.01" /></label>
        <label>Directional <input id="dir-intensity" type="range" min="0" max="8" step="0.01" /></label>
      </section>

      <section class="panel-card">
        <h2>Visualization</h2>
        <label><input id="toggle-wireframe" type="checkbox" /> Wireframe</label>
        <label><input id="toggle-normals" type="checkbox" /> Normals</label>
        <label><input id="toggle-bbox" type="checkbox" /> Bounding box</label>
        <label><input id="toggle-grid" type="checkbox" checked /> Grid</label>
      </section>

      <section class="panel-card">
        <h2>Export</h2>
        <button id="export-usd">Export USD</button>
        <button id="export-usdc">Export USDC</button>
        <button id="export-usdz">Export USDZ</button>
      </section>
    </aside>

    <section id="viewport-wrap">
      <canvas id="viewport"></canvas>
      <div id="polycount-hud">TRIS 0</div>
    </section>
  </main>
</div>
```

```css
:root {
  --bg: rgba(22, 24, 28, 0.86);
  --panel: rgba(34, 37, 43, 0.82);
  --panel-border: rgba(255, 255, 255, 0.08);
  --text: #e7e9ee;
  --muted: #9aa3b2;
  --accent: #7aa2ff;
  --radius-window: 8px;
  --radius-control: 4px;
  --titlebar-h: 32px;
}

html, body, #app-shell {
  width: 100%;
  height: 100%;
  margin: 0;
  overflow: hidden;
  color: var(--text);
  background: transparent;
  font-family: "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif;
}

#titlebar {
  height: var(--titlebar-h);
  display: flex;
  align-items: stretch;
}

#titlebar-drag-region {
  -webkit-app-region: drag;
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 0 12px;
}

#content {
  display: grid;
  grid-template-columns: 280px 1fr;
  height: calc(100% - var(--titlebar-h));
}

#left-rail {
  padding: 14px;
  backdrop-filter: saturate(120%);
}

.panel-card {
  background: var(--panel);
  border: 1px solid var(--panel-border);
  border-radius: var(--radius-control);
  padding: 12px;
  margin-bottom: 12px;
  box-shadow: inset 0 1px 0 rgba(255,255,255,0.03);
}

#viewport-wrap {
  position: relative;
  margin: 14px 14px 14px 0;
  border-radius: var(--radius-window);
  overflow: hidden;
  background: #111317;
  border: 1px solid var(--panel-border);
}

#viewport {
  width: 100%;
  height: 100%;
  display: block;
}

#polycount-hud {
  position: absolute;
  left: 12px;
  bottom: 12px;
  padding: 6px 10px;
  border-radius: 999px;
  background: rgba(18, 20, 24, 0.82);
  border: 1px solid rgba(255,255,255,0.08);
  font: 12px/1 "Cascadia Mono", "Consolas", monospace;
  color: var(--muted);
}
```

## USD and USDC conversion pipeline

### Tool comparison

| Tool | Best use | Strengths | Weaknesses |
|---|---|---|---|
| **Adobe USD File Format Plugins** | Primary interchange path for GLB/GLTF/FBX/OBJ ↔ USD | Supports glTF, FBX, OBJ; clear feature tables; OpenUSD-native stage import/export | Native build required |
| **OpenUSD tools** | Finalize, convert, validate USD assets | `usdcat`, `usdzip`, `usdchecker` are authoritative core tools | Not a format importer by itself |
| **usd_from_gltf** | Optional Quick Look / USDZ fallback | Native C++, GLB/GLTF input, can generate USDA/USDZ | Archived, lossy, AR Quick Look–oriented |
| **FBX2glTF** | Optional FBX normalization | Mature FBX→glTF CLI; Windows binaries available | Adds another conversion hop |
| **Three.js USDZExporter** | Lightweight in-app USDZ convenience export | No native dependency for USDZ only | Does not solve USD/USDC interchange |

This comparison reflects the official Adobe plugin README and format-specific READMEs, OpenUSD tool docs, the archived `usd_from_gltf` README, the FBX2glTF README, and Three.js exporter docs. citeturn30view0turn30view1turn34view0turn33view1turn11view0turn12view1turn14view1turn15search0turn28search5turn20view0

### Recommended export matrix

The export implementation should support this matrix from day one:

| Source loaded in viewer | USD | USDC | USDZ |
|---|---:|---:|---:|
| `.glb` / `.gltf` | Yes | Yes | Yes |
| `.fbx` | Yes | Yes | Yes |
| `.obj` | Yes | Yes | Yes |

The path to get there should **not** be uniform internally.

For **GLB / GLTF**, the primary exporter should use **Adobe USD File Format Plugins** directly from the original source file path, because the glTF plugin has the strongest documented feature coverage of the native conversion paths in scope. It supports hierarchy, transforms, animations, cameras, skinning, instancing, skeletons, and materials, though **mesh blend shapes are not supported** in that plugin’s documented feature table. citeturn30view1

For **FBX**, direct conversion through Adobe’s FBX plugin is acceptable, but the docs are explicit that animations, lights, skeleton animations, and materials have caveats, and that **FBX export uses Phong rather than PBR** on the way out. That means the **viewer should load FBX directly**, but if fidelity problems appear in testing, the first fallback is to normalize with **FBX2glTF** and then reuse the glTF→USD path. citeturn34view0turn28search5turn35view2

For **OBJ**, Adobe’s OBJ plugin is a good practical path: it supports mesh positions, normals, UVs, vertex colors, and materials, and its docs include import arguments for `assetsPath`, `computeNormals`, and grouping behavior. citeturn33view0turn33view1

For **USDZ**, provide **two** code paths:
- **Primary production path:** OpenUSD-based packaging using your USD scene and OpenUSD tooling.
- **Convenience path:** Three.js `USDZExporter.parseAsync(scene)` for fast in-app export when native tooling is unavailable or explicitly disabled. Three.js documents this exporter as generating USDZ from an `Object3D` and resolving to an `ArrayBuffer`. citeturn20view0

### Why USDC needs OpenUSD in the pipeline

OpenUSD documents that `usdcat` converts between USD layer formats, and specifically shows `usdcat -o NewSphere.usdc Sphere.usda` and `usdcat -o NewSphere_binary.usd --usdFormat usdc Sphere.usd`. It also documents that `.usd` can be text-backed or binary-backed, and that `.usdc` is the binary crate form. That makes OpenUSD’s own tooling the right authoritative final step for **USDC emission**, even if your upstream import came from glTF, FBX, or OBJ. citeturn11view0turn11view2

### Exact native toolchain commands

#### Build OpenUSD

Because Adobe’s plugin dependency table lists Pixar USD support from **23.08 to 25.11**, pin the first implementation to **OpenUSD 25.11**. Do not start on 26.x until the plugin stack is confirmed against it. citeturn30view0turn29search4

```powershell
REM Run in "x64 Native Tools Command Prompt for VS"
cd /d AssetViewer\third_party

git clone https://github.com/PixarAnimationStudios/OpenUSD.git OpenUSD

python AssetViewer\third_party\OpenUSD\build_scripts\build_usd.py ^
  AssetViewer\third_party\openusd-install ^
  --onetbb ^
  --no-examples ^
  --draco ^
  --openimageio ^
  --build-variant release
```

OpenUSD’s own repo documents `build_usd.py` on Windows, and Adobe’s plugin docs recommend the above shape of command including `--no-examples`, `--draco`, and `--openimageio`. citeturn36view1turn31view0

#### Build Adobe USD File Format Plugins

```powershell
cd /d AssetViewer\third_party

git clone https://github.com/adobe/USD-Fileformat-plugins.git USD-Fileformat-plugins

set PATH=AssetViewer\third_party\openusd-install\bin;AssetViewer\third_party\openusd-install\lib;%PATH%
set PYTHONPATH=AssetViewer\third_party\openusd-install\lib\python;%PYTHONPATH%

cmake -S AssetViewer\third_party\USD-Fileformat-plugins ^
  -B AssetViewer\third_party\USD-Fileformat-plugins\build ^
  -DCMAKE_INSTALL_PREFIX=AssetViewer\third_party\USD-Fileformat-plugins\bin ^
  -Dpxr_ROOT=AssetViewer\third_party\openusd-install ^
  -DUSD_FILEFORMATS_ENABLE_GLTF=ON ^
  -DUSD_FILEFORMATS_ENABLE_FBX=ON ^
  -DUSD_FILEFORMATS_ENABLE_OBJ=ON ^
  -DUSD_FILEFORMATS_ENABLE_PLY=OFF ^
  -DUSD_FILEFORMATS_ENABLE_SPZ=OFF ^
  -DUSD_FILEFORMATS_ENABLE_STL=OFF ^
  -DUSD_FILEFORMATS_ENABLE_SBSAR=OFF ^
  -DUSD_FILEFORMATS_ENABLE_DRACO=ON ^
  -DUSD_FILEFORMATS_BUILD_TESTS=OFF ^
  -DFBXSDK_ROOT=vendor\FBXSDK

cmake --build AssetViewer\third_party\USD-Fileformat-plugins\build --config Release
cmake --install AssetViewer\third_party\USD-Fileformat-plugins\build --config Release
```

Adobe’s README provides the exact CMake configure/build/install sequence and the relevant CMake options, including `pxr_ROOT`, `FBXSDK_ROOT`, and per-plugin enable flags. citeturn31view1

#### Convert GLB or GLTF to USD, then USDC

Adobe’s glTF plugin README shows this import/export pattern:

```python
from pxr import Usd
stage = Usd.Stage.Open("asset.gltf:SDF_FORMAT_ARGS:assetsPath=exportPath")
stage.Export("exportPath/asset.usd")
```

That is the right base method for native conversion. From there, use OpenUSD’s `usdcat` to emit crate binary. citeturn32view0turn11view0

A practical command flow for workers:

```powershell
set PXR_PLUGINPATH_NAME=AssetViewer\third_party\USD-Fileformat-plugins\bin\plugin\usd;%PXR_PLUGINPATH_NAME%
set PATH=AssetViewer\third_party\openusd-install\bin;AssetViewer\third_party\openusd-install\lib;%PATH%
set PYTHONPATH=AssetViewer\third_party\openusd-install\lib\python;%PYTHONPATH%

python AssetViewer\tools\usd\convert_to_usd.py ^
  --input models\MyModel.glb ^
  --output exports\MyModel.usd ^
  --assets-dir exports\MyModel_assets

usdcat -o exports\MyModel.usdc exports\MyModel.usd
usdchecker exports\MyModel.usdc
```

#### Convert FBX and OBJ

Adobe’s FBX and OBJ READMEs show the same `Usd.Stage.Open(...:SDF_FORMAT_ARGS:assetsPath=...)` pattern:

```python
# FBX
stage = Usd.Stage.Open("asset.fbx:SDF_FORMAT_ARGS:assetsPath=exportPath")
stage.Export("exportPath/asset.usd")

# OBJ
stage = Usd.Stage.Open("asset.obj:SDF_FORMAT_ARGS:assetsPath=exportPath")
stage.Export("exportPath/asset.usd")
```

For OBJ, Adobe also documents `computeNormals=true` and grouping options; for FBX it documents `fbxPhong=true` and multiple animation stack caveats. citeturn34view0turn34view2turn33view0

#### Optional fallback: `usd_from_gltf`

```powershell
cd /d AssetViewer\third_party
git clone https://github.com/google/usd_from_gltf.git usd_from_gltf

python AssetViewer\third_party\usd_from_gltf\tools\ufginstall\ufginstall.py ^
  AssetViewer\third_party\usd_from_gltf-build ^
  AssetViewer\third_party\openusd-install ^
  --testdata

AssetViewer\third_party\usd_from_gltf-build\bin\usd_from_gltf ^
  models\MyModel.glb ^
  exports\MyModel.usdz
```

Use this only as an **optional fallback**. The repo is archived, and its own README says it is optimized for **Quick Look compatibility**, with lossy feature emulation and output “not well suited as an interchange format.” citeturn15search0turn14view1

#### Optional fallback: `FBX2glTF`

```powershell
cd /d AssetViewer\third_party
git clone https://github.com/facebookincubator/FBX2glTF.git FBX2glTF
```

If you decide to normalize FBX before export, use FBX2glTF to produce glTF/GLB, then route that through the glTF plugin path. FBX2glTF’s README describes it as a command-line tool for **FBX → glTF 2.0**, and its Windows binaries are available in releases. citeturn28search5turn35view2

## Repository layout and worker Markdown files

### Required repository structure

The project should live exactly under `AssetViewer`, with work split between app code, native tooling, and worker documentation.

| Full path | Purpose |
|---|---|
| `AssetViewer\package.json` | Top-level scripts and Electron build config |
| `AssetViewer\electron-builder.yml` | Portable EXE packaging |
| `AssetViewer\src\main\main.ts` | Electron main process |
| `AssetViewer\src\main\preload.ts` | Secure preload bridge |
| `AssetViewer\src\renderer\index.html` | Renderer entry |
| `AssetViewer\src\renderer\main.ts` | UI bootstrapping |
| `AssetViewer\src\renderer\viewer\ViewerApp.ts` | Three.js app orchestration |
| `AssetViewer\src\renderer\viewer\loaders.ts` | GLB/GLTF/FBX/OBJ loading |
| `AssetViewer\src\renderer\viewer\helpers.ts` | Wireframe, normals, bounding box, grid |
| `AssetViewer\src\renderer\viewer\stats.ts` | Polycount and asset stats |
| `AssetViewer\src\renderer\styles\app.css` | Windows 11 dark UI styling |
| `AssetViewer\tools\usd\convert_to_usd.py` | OpenUSD + Adobe plugin conversion |
| `AssetViewer\tools\usd\package_usdz.ps1` | Optional USDZ packaging helper |
| `AssetViewer\tools\fbx\normalize_fbx.ps1` | Optional FBX2glTF helper |
| `AssetViewer\third_party\OpenUSD\` | OpenUSD source |
| `AssetViewer\third_party\openusd-install\` | OpenUSD install tree used at runtime |
| `AssetViewer\third_party\USD-Fileformat-plugins\` | Adobe plugin source |
| `AssetViewer\third_party\USD-Fileformat-plugins\bin\` | Installed USD plugins |
| `AssetViewer\docs\` | Worker-facing project documentation |

A sample tree:

```text
AssetViewer
├─ package.json
├─ electron-builder.yml
├─ tsconfig.json
├─ vite.config.ts
├─ src
│  ├─ main
│  │  ├─ main.ts
│  │  └─ preload.ts
│  └─ renderer
│     ├─ index.html
│     ├─ main.ts
│     ├─ styles
│     │  └─ app.css
│     ├─ ui
│     │  ├─ controls.ts
│     │  └─ state.ts
│     └─ viewer
│        ├─ ViewerApp.ts
│        ├─ scene.ts
│        ├─ camera.ts
│        ├─ loaders.ts
│        ├─ export.ts
│        ├─ helpers.ts
│        ├─ materials.ts
│        └─ stats.ts
├─ tools
│  ├─ usd
│  │  ├─ convert_to_usd.py
│  │  ├─ package_usdz.ps1
│  │  └─ validate_usd.ps1
│  └─ fbx
│     └─ normalize_fbx.ps1
├─ tests
│  ├─ unit
│  ├─ integration
│  └─ fixtures
├─ third_party
│  ├─ OpenUSD
│  ├─ openusd-install
│  ├─ USD-Fileformat-plugins
│  ├─ usd_from_gltf
│  └─ FBX2glTF
└─ docs
   ├─ executive-summary.md
   ├─ architecture-runtime.md
   ├─ windows11-ui-spec.md
   ├─ viewer-core-threejs.md
   ├─ usd-export-pipeline.md
   ├─ packaging-portable-exe.md
   ├─ test-plan-ci.md
   └─ licenses-and-notices.md
```

### Worker documentation split

Use **multiple Markdown files**, not one giant brief. The split below is the most readable for parallel work:

| File | Owner | What it should contain |
|---|---|---|
| `AssetViewer\docs\executive-summary.md` | lead / PM | scope, assumptions, milestones, export goals |
| `AssetViewer\docs\architecture-runtime.md` | platform engineer | Electron shell, preload bridge, IPC, packaging rationale |
| `AssetViewer\docs\windows11-ui-spec.md` | UI engineer | visual spec, measurements, panel behavior, icons, hover states |
| `AssetViewer\docs\viewer-core-threejs.md` | graphics engineer | scene graph, loaders, camera, lighting, toggles, polycount |
| `AssetViewer\docs\usd-export-pipeline.md` | pipeline engineer | OpenUSD build, Adobe plugins, conversion commands, fallbacks |
| `AssetViewer\docs\packaging-portable-exe.md` | release engineer | electron-builder config, extraResources, portable output, signing |
| `AssetViewer\docs\test-plan-ci.md` | QA / CI | asset fixtures, automated checks, clean-machine validation |
| `AssetViewer\docs\licenses-and-notices.md` | legal / release | app license, third-party notices, bundled binary obligations |

## Implementation blueprint

### Three.js viewer core

Three.js is the correct viewport technology. `GLTFLoader` is the official loader for **glTF 2.0**, and its docs show support for modern extensions including **KHR_draco_mesh_compression**, **KHR_meshopt_compression**, **KHR_texture_basisu**, **KHR_texture_transform**, and more. The same docs also show that robust loading of compressed glTF assets requires wiring in **DRACOLoader**, **KTX2Loader**, and **MeshoptDecoder**. `FBXLoader` and `OBJLoader` are available as official addons as well. citeturn18view0turn27view0turn26search0turn26search2turn18view1turn18view2

Because `GLTFLoader` warns that image bitmaps are not automatically garbage-collected and require special disposal handling, the viewer must include a proper teardown path when swapping models. That matters if users drag many heavy assets into the same session. citeturn18view0

A good starting implementation:

```ts
// AssetViewer\src\renderer\viewer\scene.ts
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export function createViewer(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance'
  });

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);

  const scene = new THREE.Scene();

  const camera = new THREE.PerspectiveCamera(
    45,
    canvas.clientWidth / canvas.clientHeight,
    0.01,
    5000
  );
  camera.position.set(2.5, 1.8, 3.5);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.target.set(0, 0.75, 0);

  const ambient = new THREE.AmbientLight(0xffffff, 0.85);
  const key = new THREE.DirectionalLight(0xffffff, 2.5);
  key.position.set(4, 8, 6);

  const fill = new THREE.DirectionalLight(0xffffff, 0.7);
  fill.position.set(-5, 2, -4);

  const grid = new THREE.GridHelper(10, 20, 0x4a5363, 0x2b313d);
  scene.add(ambient, key, fill, grid);

  function resize() {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
  }

  function frame() {
    controls.update();
    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }

  resize();
  requestAnimationFrame(frame);

  return { renderer, scene, camera, controls, lights: { ambient, key, fill }, grid, resize };
}
```

### Loader dispatch

`GLTFLoader.parseAsync` accepts raw `string | ArrayBuffer`, `FBXLoader.parse` accepts `ArrayBuffer`, and `OBJLoader.parse` accepts raw text. That means the cleanest desktop implementation is:
- select a file in Electron main,
- read it as bytes,
- hand bytes + original path to the renderer,
- choose the correct parser based on extension,
- pass the file directory as the resource base for relative sidecars when needed. citeturn27view0turn18view1turn18view2

```ts
// AssetViewer\src\renderer\viewer\loaders.ts
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

export async function loadModel(
  renderer: THREE.WebGLRenderer,
  ext: string,
  data: ArrayBuffer,
  resourceBasePath: string
): Promise<THREE.Object3D> {
  switch (ext.toLowerCase()) {
    case '.glb':
    case '.gltf': {
      const loader = new GLTFLoader();
      const draco = new DRACOLoader();
      draco.setDecoderPath('./vendor/draco/');

      const ktx2 = new KTX2Loader();
      ktx2.setTranscoderPath('./vendor/basis/');
      ktx2.detectSupport(renderer);

      loader.setDRACOLoader(draco);
      loader.setKTX2Loader(ktx2);
      loader.setMeshoptDecoder(MeshoptDecoder);

      const gltf = await loader.parseAsync(data, resourceBasePath);
      return gltf.scene;
    }

    case '.fbx': {
      const loader = new FBXLoader();
      return loader.parse(data, resourceBasePath);
    }

    case '.obj': {
      const loader = new OBJLoader();
      const text = new TextDecoder().decode(data);
      return loader.parse(text);
    }

    default:
      throw new Error(`Unsupported extension: ${ext}`);
  }
}
```

### Visualization toggles

For **bounding box**, use `BoxHelper`. For **normals**, use `VertexNormalsHelper`. For **wireframe**, clone materials or toggle `material.wireframe` on meshes. The helpers should be attached and disposed as models are replaced. citeturn18view3turn18view4

```ts
// AssetViewer\src\renderer\viewer\helpers.ts
import * as THREE from 'three';
import { BoxHelper } from 'three/addons/helpers/BoxHelper.js';
import { VertexNormalsHelper } from 'three/addons/helpers/VertexNormalsHelper.js';

export function setWireframe(root: THREE.Object3D, enabled: boolean) {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if ('wireframe' in mat) (mat as THREE.MeshStandardMaterial).wireframe = enabled;
    }
  });
}

export function createBoundingBox(root: THREE.Object3D) {
  const box = new BoxHelper(root, 0xffcc66);
  box.visible = false;
  return box;
}

export function createNormals(root: THREE.Object3D) {
  const helpers: VertexNormalsHelper[] = [];
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (!mesh.geometry.getAttribute('normal')) {
      mesh.geometry.computeVertexNormals();
    }
    const helper = new VertexNormalsHelper(mesh, 0.03, 0x66ccff);
    helper.visible = false;
    helpers.push(helper);
  });
  return helpers;
}
```

### Polycount

Three.js `renderer.info.render.triangles` is a **frame render metric**, not a stable asset topology metric. `BufferGeometry.index` defines indexed-triangle semantics, and without an index, the renderer assumes every 3 contiguous positions are one triangle. From those two facts, the correct design inference is: **compute and cache asset polycount from geometry**, instead of reading live render counters for the bottom-left HUD. citeturn25view0turn25view1

```ts
// AssetViewer\src\renderer\viewer\stats.ts
import * as THREE from 'three';

export interface MeshStats {
  triangles: number;
  vertices: number;
  meshes: number;
  materials: number;
}

export function computeMeshStats(root: THREE.Object3D): MeshStats {
  const materialIds = new Set<string>();
  let triangles = 0;
  let vertices = 0;
  let meshes = 0;

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    meshes += 1;

    const geometry = mesh.geometry as THREE.BufferGeometry;
    const position = geometry.getAttribute('position');
    if (position) vertices += position.count;

    if (geometry.index) {
      triangles += Math.floor(geometry.index.count / 3);
    } else if (position) {
      triangles += Math.floor(position.count / 3);
    }

    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) materialIds.add(mat.uuid);
  });

  return {
    triangles,
    vertices,
    meshes,
    materials: materialIds.size
  };
}
```

### Export orchestration

`GLTFExporter.parseAsync()` should still be part of the app, even if the preferred USD exporter uses native sidecars. It gives you a **canonical internal GLB snapshot** of the current scene if:
- the original file was modified in-memory later,
- the original source path no longer exists,
- or you want an emergency fallback export path. citeturn20view1

```ts
// AssetViewer\src\renderer\viewer\export.ts
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { USDZExporter } from 'three/addons/exporters/USDZExporter.js';
import type * as THREE from 'three';

export async function exportSceneToGlb(scene: THREE.Scene): Promise<ArrayBuffer> {
  const exporter = new GLTFExporter();
  const result = await exporter.parseAsync(scene, {
    binary: true,
    onlyVisible: true,
    maxTextureSize: 4096
  });

  if (typeof result === 'string') throw new Error('Expected binary GLB export');
  return result;
}

export async function exportSceneToUsdzFast(scene: THREE.Object3D): Promise<ArrayBuffer> {
  const exporter = new USDZExporter();
  return exporter.parseAsync(scene, {
    onlyVisible: true,
    quickLookCompatible: false,
    maxTextureSize: 4096
  });
}
```

### Electron shell and secure bridge

```ts
// AssetViewer\src\main\main.ts
import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import path from 'node:path';
import fs from 'node:fs/promises';

function createMainWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 1100,
    minHeight: 760,
    backgroundColor: '#15181d',
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#15181d',
      symbolColor: '#e7e9ee',
      height: 32
    },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  });

  if (process.platform === 'win32') {
    try { win.setBackgroundMaterial('mica'); } catch {}
  }

  win.loadFile(path.join(__dirname, '../renderer/index.html'));
  return win;
}

app.whenReady().then(() => {
  app.setAppUserModelId('com.gustavblack.assetviewer');
  createMainWindow();
});

ipcMain.handle('file:open-model', async () => {
  const result = await dialog.showOpenDialog({
    properties: ['openFile'],
    filters: [
      { name: '3D Assets', extensions: ['glb', 'gltf', 'fbx', 'obj'] }
    ]
  });

  if (result.canceled || !result.filePaths[0]) return null;

  const filePath = result.filePaths[0];
  const bytes = await fs.readFile(filePath);

  return {
    filePath,
    fileName: path.basename(filePath),
    ext: path.extname(filePath),
    directory: path.dirname(filePath),
    data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  };
});
```

```ts
// AssetViewer\src\main\preload.ts
import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('assetViewer', {
  openModel: () => ipcRenderer.invoke('file:open-model'),
  runExport: (payload: unknown) => ipcRenderer.invoke('export:run', payload)
});
```

Electron’s security, preload, context isolation, and window customization docs directly support this shape of architecture. citeturn44search0turn44search1turn44search2turn44search9turn21search0turn21search1turn23view0

## Build, testing, CI, and packaging

### App scaffold and install commands

Use a minimal renderer stack. Do **not** add React unless you know you need it. The UI described here is simple enough for **vanilla TypeScript + Vite**.

```powershell
cd /d AssetViewer

npm create vite@latest . -- --template vanilla-ts

npm install three electron electron-builder
npm install -D typescript vite concurrently wait-on cross-env rimraf @types/node
```

Then add these source files and scripts.

```json
{
  "name": "assetviewer",
  "private": true,
  "main": "dist/main/main.js",
  "scripts": {
    "dev:renderer": "vite",
    "dev:electron": "wait-on tcp:5173 && electron .",
    "dev": "concurrently \"npm run dev:renderer\" \"npm run dev:electron\"",
    "build:renderer": "vite build",
    "build:main": "tsc -p tsconfig.main.json",
    "build": "npm run build:renderer && npm run build:main",
    "dist:portable": "npm run build && electron-builder --win portable"
  }
}
```

### Packaging configuration

Use `electron-builder` with the **portable** Windows target, and package native conversion tools through `extraResources`. Because native binaries must not live inside `app.asar`, keep them unpacked as resources. electron-builder documents both the **portable** target and the **unpackDirName** behavior for portable apps. citeturn37search8turn38view0turn38view1

```yaml
# AssetViewer\electron-builder.yml
appId: com.gustavblack.assetviewer
productName: AssetViewer

directories:
  output: dist-release
  buildResources: build

files:
  - dist/renderer/**
  - dist/main/**
  - package.json

asar: true
asarUnpack:
  - resources/native/**

extraResources:
  - from: resources/native/openusd
    to: native/openusd
  - from: resources/native/usd-fileformat-plugins
    to: native/usd-fileformat-plugins
  - from: resources/native/usd-from-gltf
    to: native/usd-from-gltf
  - from: resources/native/fbx2gltf
    to: native/fbx2gltf
  - from: tools/usd
    to: tools/usd

win:
  target:
    - target: portable
      arch:
        - x64
  artifactName: AssetViewer-${version}-portable-${arch}.${ext}

portable:
  unpackDirName: AssetViewerPortable
  requestExecutionLevel: user
```

### Reality check on “single portable EXE”

This is the most important packaging truth for the team to understand:

- `electron-builder --win portable` **does** produce a single portable artifact. citeturn38view0
- But the portable target uses an **unpack directory**, and its docs state that the portable app resources are unpacked into **TEMP** unless configured otherwise. citeturn38view1

So the deliverable is:
- **one EXE for distribution**
- **no installation required**
- **all dependencies bundled**
- **runtime extraction to TEMP occurs**

If the requirement secretly means “the process may never unpack files anywhere on disk,” then Electron portable plus native USD helpers is **not** a perfect match; no honest packaging plan should pretend otherwise. citeturn38view1

### Test procedures

Use **three layers of testing**.

**Viewer correctness**
- Load representative `.glb`, `.gltf`, `.fbx`, and `.obj` fixtures.
- Validate wireframe, normals, bounding box, grid, camera reset, and file reopening.
- Confirm that swapping files releases old helpers/material references.

**Format/interchange validation**
- Use the **official Khronos glTF Validator** for glTF/GLB QA. Its repo explicitly says it validates against the glTF 2.0 specification and emits a JSON report. citeturn17search0turn17search4
- Use **usdchecker** for generated USD / USDZ validation; OpenUSD documents it as the best compliance assurance for interchange/renderability in the toolset. citeturn12view1
- Use **Khronos glTF Sample Assets** as a public test source for glTF features. citeturn17search3

**Packaging / clean-machine validation**
- Test on a fresh Windows 11 VM.
- Copy only the portable EXE.
- Launch from `Downloads`, from a removable drive, and from a non-admin directory.
- Verify:
  - app runs without installer,
  - model loading works,
  - USD export works,
  - exported USDC passes `usdchecker`,
  - no unexpected machine-wide prerequisites are required.

### CI recommendation

Because building OpenUSD and the Adobe plugins is comparatively heavy, split CI:

**Fast CI**
- TypeScript build
- unit tests
- renderer smoke tests
- package portable EXE without native converter refresh

**Native pipeline CI**
- self-hosted Windows runner or dedicated release runner
- build OpenUSD 25.11
- build Adobe USD plugins
- archive `resources/native/*`
- package release EXE

Use asset fixtures in repo and add a release gate that runs:
- `gltf-validator`
- `usdchecker`
- one clean export/import round-trip smoke test

### Optional asset optimization tooling

Add **glTF-Transform** as an optional diagnostic or preprocessing tool. Its CLI is officially documented, and the project is specifically designed for fast, reproducible, low-level edits to glTF 2.0 assets. This is useful when workers need to inspect, repack, or normalize problematic GLB files before conversion. citeturn17search1turn17search5turn17search2

Example optional install:

```powershell
npm install --global @gltf-transform/cli
```

## Open questions and limitations

The largest technical risk is **native USD conversion fidelity**, not the viewer. The Adobe plugin path is the strongest documented route in scope, but its own docs show that support is **not identical across formats**: the glTF plugin is the strongest, the FBX plugin has material/light/animation caveats, and blend shapes are not supported in the glTF plugin feature table. That is why the recommended architecture keeps the viewer and exporter loosely coupled, and prefers original-source conversion over “whatever happens to be in memory right now.” citeturn30view1turn34view0turn33view1

The second risk is **version pinning**. Adobe’s plugin docs currently list **USD 23.08–25.11** as the supported range, so workers should not silently move the native pipeline to OpenUSD 26.x just because it exists upstream. Pin the native converter stack, document the pin in `docs\usd-export-pipeline.md`, and update only after a dedicated compatibility spike. citeturn30view0turn36view1

The third risk is semantic ambiguity around **“portable.”** Electron portable meets the practical meaning most users care about—single downloadable EXE, no install, bundled dependencies—but it still uses a temp unpack directory at runtime. If the project later tightens that requirement to “no unpacking at all,” you will need to revisit the runtime choice and likely move toward a much more custom native shell. citeturn38view0turn38view1

The fourth risk is the temptation to use `usd_from_gltf` as the main USD path. That would be a mistake for this project. The repo is archived, and its own README says the tool is oriented toward **Quick Look-compatible USDZ** with lossy emulation. Keep it as a fallback, not the primary exporter. citeturn15search0turn14view1