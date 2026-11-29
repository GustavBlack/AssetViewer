# Complete technical plan for AssetViewer on Windows 11

## Recommended technical direction

The best fit for your stated constraints is **Electron + three.js + TypeScript + Vite + electron-builder**, with **Electron’s portable Windows target as the primary shipping artifact**. That recommendation is not because Electron is the smallest option; it is because Electron gives you the **cleanest path to a truly self-contained Windows executable** while keeping the rendering layer entirely in the HTML/CSS/JavaScript world where three.js is native. Electron is explicitly a framework for desktop apps built with JavaScript, HTML, and CSS, and it is based on Chromium and Node.js; electron-builder explicitly supports building a **portable** Windows app with the `portable` target or `--win portable`. By contrast, Tauri’s Windows distribution model is centered on **MSI** and **setup EXE** installers, and on Windows it uses **WebView2** as the rendering engine. That makes Tauri attractive for smaller binaries, but it is a weaker match for your “portable EXE first” requirement. citeturn9search0turn36search4turn19view0turn37view0turn37view1

The most important design decision inside the viewer is to make **GLB / glTF 2.0 the first-class format**, and to treat **FBX and OBJ as compatibility import formats**. Khronos describes glTF as a royalty-free specification for efficient transmission and loading of 3D scenes and models, designed to minimize asset size and runtime processing. In three.js, `GLTFLoader` is also the loader with the broadest modern feature support, including common glTF extensions such as Draco mesh compression, Meshopt compression, KTX2 / Basis textures, WebP / AVIF textures, lights, transforms, unlit materials, and more. `FBXLoader` and `OBJLoader` are available and usable, but FBX support has version constraints and explicitly documented gaps, while OBJ is intentionally a simpler geometry-focused format often paired with `.mtl` sidecars. The practical implication is that your runtime should be optimized around glTF/GLB, even though the app still opens FBX and OBJ. citeturn33search14turn28view0turn29view0turn29view2turn38search0

If package size later becomes more important than “single portable EXE,” you will still have an exit path: your three.js renderer could be rehosted in a **Windows-native shell using WebView2**. Microsoft documents that WebView2 is preinstalled on all Windows 11 devices, and .NET supports self-contained single-file publishing. That said, I would **not** start there for v1, because it adds more desktop-shell complexity and gives you less direct leverage from the JavaScript desktop ecosystem than Electron does. The right sequencing is: **ship the product in Electron first; only revisit the host shell if size becomes a real deployment problem after adoption testing**. That is an inference based on the official packaging/runtime characteristics of Electron, Tauri, WebView2, and .NET. citeturn16search1turn16search6turn17search0turn37view0turn9search0

## Product scope and UI specification

Your app should be positioned as a **single-window, offline-first, lightweight inspection viewer** for `*.glb`, `*.gltf`, `*.fbx`, and `*.obj`, with the explicit goal of being distributable as a zip-extracted portable Windows app. To keep it light, v1 should **not** include editing, scene authoring, remote URL loading, plugins, accounts, cloud sync, or auto-update infrastructure. Electron’s security guidance is very clear that untrusted remote content increases risk, and for this application there is no product reason to introduce that complexity early. citeturn12search15turn22search2

The UI you described is strong and should be treated as a real product requirement, not a cosmetic afterthought. The visual spec is: **Windows 11 shell**, **dark theme**, **slightly retro tone**, but with **modern flat controls**, **rounded corners**, and a deliberately minimal single-purpose layout. The application window should feel like a compact Windows 11 utility, not a browser page in a box. Electron supports the pieces you need here: custom title bars using `titleBarStyle: 'hidden'` and `titleBarOverlay`, rounded frameless windows on Windows, and Windows 11 backdrop materials such as **Mica** and **Acrylic** via `backgroundMaterial`, with the note that the system-drawn background material support is documented as Windows 11 22H2+. Electron also provides OS dark-mode hooks through `nativeTheme`. citeturn18view2turn18view1turn18view0turn13search2turn13search6

The concrete layout should be this: a **custom title bar** across the top with the app name, file name, and standard Windows controls; a **large central viewport** that dominates the window; a **compact right-side control column** or slide-out inspector for lighting and visualization toggles; and a **small bottom-left viewport overlay** for polycount / draw stats. A good v1 control set is: open file, reset camera, fit model, background/environment toggle, light preset, exposure/intensity sliders, wireframe toggle, grid toggle, axes toggle, backface culling toggle if desired, and a simple animation play/pause control only when the loaded asset actually exposes clips. `OrbitControls` is the natural camera interaction model for this kind of utility viewer and is an official three.js addon. citeturn32search17turn28view0

For the bottom-left metric, be careful with naming. three.js exposes `WebGLRenderer.info.render.triangles` and `calls`, but those are **rendered primitives per frame**, not necessarily the static authored polygon count of the asset. If you show the three.js runtime counter, label it as **“Drawn tris”** or **“Rendered tris”**. If you want the label to read **“Polycount”**, compute that separately by traversing the loaded geometry once and summing indexed or non-indexed triangle counts. This distinction will save you support headaches later, because users often assume “polycount” means mesh topology rather than frame-dependent rendering output. citeturn40search0

## Solution architecture

The app should live in your local root folder exactly as:

```text
AssetViewer
```

Architecturally, the codebase should be split into **Electron main process**, **preload bridge**, and **renderer app**. Electron’s process model and IPC documentation map directly to this design: the main process owns the native window, menus, file dialogs, single-instance behavior, and any privileged filesystem work; the preload script exposes a narrow allowlisted API surface; the renderer is a pure UI + three.js application that never gets direct unrestricted Node access. For anything CPU-heavy or failure-prone, such as large glTF validation or optional asset introspection, Electron’s documented `utilityProcess` / multi-process model is the right place to isolate work. citeturn12search7turn12search19turn12search18turn14search2

The renderer should be built as a **plain TypeScript + Vite app**, not React, unless your team already has strong React conventions and wants them for maintainability. A viewer like this does not need a framework-heavy component tree to succeed. Vite is a good fit because it is built for modern frontend bundling, and its `public` directory behavior is especially convenient for copying decoder/transcoder binaries and other static assets into the final build unchanged. If you use current Vite 8-era tooling, note that the official Vite announcement documents a Node.js requirement of **20.19+ or 22.12+**. citeturn8search21turn8search6turn8search1turn8search15turn8search10

The folder layout I would hand to the team is:

```text
AssetViewer
├─ build\
│  ├─ icon.ico
│  ├─ installerHeader.bmp
│  ├─ installerSidebar.bmp
│  └─ license.txt
├─ docs\
│  ├─ product-spec.md
│  ├─ ui-spec.md
│  ├─ architecture.md
│  ├─ rendering-pipeline.md
│  ├─ desktop-packaging.md
│  ├─ qa-release.md
│  └─ reference-repos.md
├─ public\
│  ├─ draco\
│  ├─ basis\
│  ├─ env\
│  └─ icons\
├─ src\
│  ├─ main\
│  │  ├─ index.ts
│  │  ├─ createWindow.ts
│  │  ├─ menu.ts
│  │  ├─ protocol.ts
│  │  ├─ fileOpen.ts
│  │  ├─ portablePaths.ts
│  │  └─ singleInstance.ts
│  ├─ preload\
│  │  └─ index.ts
│  └─ renderer\
│     ├─ index.html
│     ├─ main.ts
│     ├─ styles\
│     │  ├─ tokens.css
│     │  ├─ app.css
│     │  └─ win11.css
│     ├─ app\
│     │  ├─ shell\
│     │  ├─ state\
│     │  ├─ ui\
│     │  ├─ services\
│     │  └─ commands\
│     └─ viewer\
│        ├─ ViewerApp.ts
│        ├─ loaders\
│        ├─ scene\
│        ├─ controls\
│        ├─ stats\
│        └─ dispose\
├─ electron-builder.yml
├─ package.json
├─ tsconfig.json
├─ tsconfig.electron.json
└─ vite.config.ts
```

This split keeps the renderer independent enough that you could later move it into a WebView2 host if needed, while the Electron-specific code stays confined to `src/main` and `src/preload`. Vite’s `public` asset handling is a good place for the Draco and Basis/KTX2 decoder payloads because those files need to survive copying without import-time transformation. citeturn8search1turn8search15turn28view0turn31search1turn31search11

Security should be locked down from the first commit. Electron’s documented defaults and guidance support this directly: keep `nodeIntegration: false`, `sandbox: true`, `contextIsolation: true`, and expose only a small typed preload API. Do **not** load your UI shell on `file://` if you can avoid it. Electron’s own security checklist warns that pages running on `file://` have unilateral access to every file on the machine under XSS conditions, and recommends a custom protocol instead. The app shell should therefore load from a custom internal scheme such as `assetviewer://app/index.html`, with that protocol serving only the bundled UI files you explicitly allow. User-selected model files should come in through IPC or a tightly constrained loader path, not by navigating the main UI window to arbitrary disk file URLs. citeturn23search0turn23search1turn23search2turn22search2turn12search2turn14search1

## Asset pipeline and viewport implementation

Use the official three.js addon import paths consistently. The current docs for `GLTFLoader`, `FBXLoader`, `OBJLoader`, `MTLLoader`, and `OrbitControls` all show the `three/addons/...` import style, and you should standardize on that rather than mixing legacy paths. That keeps the project aligned with current upstream documentation and simplifies developer onboarding. citeturn28view0turn29view0turn29view2turn38search0turn32search17

The file-open pipeline should be implemented around a **normalized asset session** abstraction. For `.glb`, you can read bytes from disk in the main process, pass an `ArrayBuffer` to the renderer, and call `GLTFLoader.parseAsync(buffer, '')` because GLB embeds everything internally. For `.gltf`, `GLTFLoader.parseAsync(data, path)` accepts a **base URL path** for external sidecar resources such as `.bin` and textures. `FBXLoader.parse` similarly accepts raw `ArrayBuffer` data plus a base path, and `OBJLoader.parse` supports raw OBJ text. If you need OBJ materials, `MTLLoader` can parse or load the companion `.mtl`, and `OBJLoader.setMaterials()` binds the resulting material creator to the OBJ load. citeturn28view0turn29view0turn29view2turn38search0

The most robust implementation pattern for local desktop assets is to use a dedicated `LoadingManager` and its documented `setURLModifier()` hook. three.js explicitly documents that `setURLModifier()` can override resource loading for **ZIP files, drag-and-drop APIs, and Data URIs**, which is exactly what you need for portable desktop file viewing. In practice, that means when a user opens an asset, you gather the selected model and any sibling resources you need, map those to blob URLs or controlled local URLs, and let the normal three.js loaders resolve references through the manager. This is the cleanest way to support `.gltf` with external textures, `.obj + .mtl + textures`, and some FBX texture reference cases without rewriting the loaders. It also gives you a single place to reject illegal references, such as HTTP URLs or parent-folder traversal outside the chosen asset root. citeturn26search0turn28view0turn29view0turn38search0

For glTF specifically, wire in optional support for **Draco**, **Meshopt**, and **KTX2 / Basis** from the start, even if some of your early test assets do not need them. `GLTFLoader` documents explicit support for Draco mesh compression, Meshopt compression, and KTX2 compressed textures through `setDRACOLoader`, `setMeshoptDecoder`, and `setKTX2Loader`. `DRACOLoader` documents `setDecoderPath()`, and `KTX2Loader` documents the use of a transcoder path and runtime format detection. That is valuable because many “real-world” GLB files used in interactive tools are already optimized or compressed. If you omit these now, you will get support tickets later that look like “this GLB works elsewhere but not in your viewer.” citeturn28view0turn31search1turn31search0turn31search11turn7search15

I strongly recommend the following viewer feature package for the first implementation: Orbit camera, fit-to-model, reset camera, optional animation playback, one neutral physically based environment, one studio environment, a simple light rig preset switch, wireframe overlay, grid toggle, axes toggle, and a background color / environment intensity control. Keep post-processing out unless you later prove you need it. A simple viewer should render with `WebGLRenderer`, not a composer stack. That will make `renderer.info` more trustworthy, keep startup Behavior simpler, and reduce the number of moving parts your workers have to debug. This recommendation is an engineering judgement, but it is consistent with the officially documented runtime stats model exposed by `WebGLRenderer.info`. citeturn40search0

Model unloading needs explicit discipline. `GLTFLoader` warns that image bitmaps are not automatically garbage-collected when no longer referenced and require special disposal handling. So the viewer must have a `disposeModel()` routine that traverses the scene, disposes geometries, materials, and textures, revokes blob/object URLs created for the asset session, clears animation mixers, and drops references held in application state. If the user opens a second file while the first is still loading, you should cancel in-flight requests via the `LoadingManager` abort path where supported, then dispose the previous session before attaching the new one. citeturn30view0turn26search0

For QA and developer tooling, you should use **glTF-Sample-Assets** as your primary official fixture corpus, because Khronos describes that repository as a curated collection of models demonstrating glTF features and capabilities. Khronos also provides an official **glTF-Validator**, which validates glTF 2.0 assets and emits JSON reports including found issues and asset stats. That validator is an excellent **development and QA tool**, and optionally a power-user diagnostics feature in the app. Its scope is glTF only, which is another reason to make glTF your first-class path rather than pretending all formats are equally reliable. Also note that the older **glTF-Sample-Models** repository is archived, so the newer Sample Assets repo should be the canonical source for future test coverage. citeturn33search0turn33search1turn33search16

## Packaging and distribution for portable Windows 11

For development bootstrapping, standardize on Node 22 LTS or another version meeting Vite’s documented current requirements, then scaffold the renderer under `AssetViewer`. Vite’s current getting-started flow supports `npm create vite@latest`, and its build system cleanly separates development and production bundles. citeturn8search21turn8search19turn8search10

The build output strategy should produce **two Windows artifacts**, even if the portable EXE is your main product. Artifact one is the **portable EXE**, because that directly matches your no-installation requirement. Artifact two is an **optional NSIS installer**, not because every user should need it, but because Windows-level conveniences such as file associations are officially supported by electron-builder for **NSIS and MSI**, not for the portable target. That means if you want Explorer-friendly double-click association for `.glb`, `.gltf`, `.fbx`, and `.obj`, a secondary installer channel is the clean solution. You can still keep the portable EXE as the default public download. citeturn19view0turn22search0turn22search3

The app should also behave well in portable mode. electron-builder documents portable-specific environment variables such as `PORTABLE_EXECUTABLE_DIR`, and Electron documents that `userData` and `sessionData` paths can be overridden with `app.setPath()`, with the note that `sessionData` should be overridden **before** the `ready` event if you want to move Chromium caches. So if the viewer is running as a portable app, create a sibling folder near the EXE and explicitly redirect both persistent settings and browser/session cache there. That gives you a genuinely portable “carry the whole app + its preferences in one folder” experience instead of silently scattering state into `%APPDATA%`. citeturn19view0turn21view0turn21view1turn21view2

A practical `electron-builder.yml` for this project would look roughly like this:

```yaml
appId: com.yourcompany.assetviewer
productName: AssetViewer

directories:
  output: release
  buildResources: build

files:
  - dist/**
  - dist-electron/**
  - package.json

asar: true

win:
  target:
    - portable
    - nsis
  icon: build/icon.ico

nsis:
  oneClick: true

fileAssociations:
  - ext: [glb, gltf, fbx, obj]
    name: AssetViewer Model
    description: Open 3D model files with AssetViewer
```

Use the `fileAssociations` section only for the installer track, because that is where electron-builder documents support on Windows. Keep the `appId` stable over the life of the product; electron-builder’s NSIS documentation explains that a deterministic GUID is generated from `appId` and that changing it later breaks upgrade identity. The same documentation also calls out the importance of setting the Windows Application User Model ID in the main process. citeturn22search1turn22search0turn19view0

You should also implement proper single-instance and open-file behavior. Electron documents `app.requestSingleInstanceLock()` and the `'second-instance'` event, which includes the second instance’s command-line arguments. Use that so that if the app is already running and the user opens a file with it again, the existing instance receives the file path and loads the asset instead of launching a second window. File menu support should use Electron’s native `dialog.showOpenDialog`, and a Windows application menu is straightforward with `Menu.setApplicationMenu`. citeturn12search1turn13search0turn13search1turn13search13

Do not ignore code signing. Microsoft documents that Microsoft Store-distributed apps are not subject to SmartScreen download warnings because they are signed by Microsoft, and for outside-the-Store distribution Microsoft explicitly positions signing as the right path for SmartScreen / Smart App Control trust. electron-builder supports Windows signing and also exposes signing controls in its Windows config. In practical terms, ship unsigned builds internally if necessary, but before external distribution you should sign both the portable EXE and the installer, or users will eventually run into reputation warnings. citeturn11search2turn11search10turn11search3turn11search6

## Project documentation and workstream split

Since you explicitly said multiple Markdown files are acceptable and may be easier for workers, I recommend **separating this project into role-oriented docs from the start**. That will reduce ambiguity much more effectively than one giant README.

Use these exact files:

```text
AssetViewer\docs\product-spec.md
AssetViewer\docs\ui-spec.md
AssetViewer\docs\architecture.md
AssetViewer\docs\rendering-pipeline.md
AssetViewer\docs\desktop-packaging.md
AssetViewer\docs\qa-release.md
AssetViewer\docs\reference-repos.md
```

Each file should have a very specific owner and purpose. `product-spec.md` defines the viewer scope, supported file types, and what is out of scope. `ui-spec.md` captures the Windows 11 dark/retro/minimal UI description and component behavior. `architecture.md` defines Electron process boundaries, preload APIs, IPC channels, and folder structure. `rendering-pipeline.md` documents loader setup, asset-session handling, scene lifecycle, stats, and disposal rules. `desktop-packaging.md` owns portable mode, `electron-builder` config, signing, and artifact policy. `qa-release.md` owns fixture suites, smoke tests, performance expectations, and release gates. `reference-repos.md` stores the exact upstream repos and source paths that developers should consult. This document split is a project-management recommendation, but it is grounded in the fact that each of these upstream tools has its own official docs and reference implementations. citeturn10search12turn33search12turn33search1turn33search0turn36search0turn9search0turn35search0

The most useful reference repositories and exact paths for your workers are:

```text
https://github.com/mrdoob/three.js
  /examples/jsm/loaders/GLTFLoader.js
  /examples/jsm/loaders/FBXLoader.js
  /examples/jsm/loaders/OBJLoader.js
  /examples/jsm/loaders/MTLLoader.js
  /examples/jsm/loaders/DRACOLoader.js
  /examples/jsm/loaders/KTX2Loader.js
  /examples/jsm/libs/draco/
  /examples/jsm/libs/basis/

https://github.com/electron/electron

https://github.com/electron-userland/electron-builder

https://github.com/KhronosGroup/glTF
  /specification/2.0/

https://github.com/KhronosGroup/glTF-Validator
  /node/module.mjs

https://github.com/KhronosGroup/glTF-Sample-Assets

https://github.com/KhronosGroup/glTF-Sample-Viewer

https://github.com/donmccurdy/three-gltf-viewer

https://github.com/donmccurdy/glTF-Transform
```

These are the highest-value sources because they cover the runtime engine, desktop shell, packaging, file-format specification, validation tooling, test assets, and a proven three.js-based viewer reference. The official Khronos Sample Viewer is particularly useful as a feature reference for lighting, tone mapping, validation, and statistics; Don McCurdy’s `three-gltf-viewer` is useful as a code-pattern reference for a focused viewer app; and `glTF-Transform` is useful for **development-time** optimization and quick fixes, not necessarily for runtime shipping. The licensing picture is also favorable for a proprietary desktop tool: three.js is MIT-licensed, Electron is MIT-licensed, glTF-Validator is Apache 2.0, and glTF-Transform is MIT. citeturn34search17turn34search2turn10search16turn35search1turn36search1turn34search5turn34search11

The implementation workstream should be executed in this order. First, lock the shell: single window, custom title bar, dark theme, menu, drag/drop guards, file-open dialog, single-instance behavior, and portable-path handling. Second, lock the viewport skeleton: renderer, camera, controls, resize behavior, fit-to-model, and empty-state/drop prompt. Third, lock glTF/GLB loading with disposal and stats. Fourth, add FBX. Fifth, add OBJ plus MTL. Sixth, add lighting presets and visualization toggles. Seventh, add packaging and signing. Eighth, harden with fixture-based QA. That sequencing is the fastest way to get to a useful viewer without spreading effort across too many parallel technical fronts. citeturn12search1turn13search0turn26search0turn28view0turn29view0turn29view2turn38search0

## Open questions and limitations

The largest unresolved product question is whether **“OBJ support”** means “bare OBJ geometry only” or “full OBJ + MTL + external texture folder support.” Officially, three.js supports the companion MTL flow, and I recommend including it, but if you omit it, users will perceive “OBJ support” as broken when textured models load gray. citeturn38search0turn29view2

The biggest deployment tradeoff is that **portable EXE** and **full Windows file association convenience** are not the same thing. Portable is excellent for zip distribution and zero-install use, but if you want polished Explorer integration, an optional installer channel is still the right engineering answer. citeturn19view0turn22search0turn22search3

The major technical limitation is that **FBX is the least predictable supported format** of the set. three.js documents version expectations for FBX and notes unsupported areas. So the app absolutely can support FBX, but your QA posture should be “best-effort compatibility,” not “FBX parity with glTF.” That is precisely why the architecture should favor glTF/GLB internally and in test coverage. citeturn29view0turn33search14turn28view0

If you want the shortest path to a good product with the fewest surprises, the final recommendation is straightforward: **build AssetViewer in the repository root as an Electron desktop app with a plain TypeScript/Vite renderer using three.js, ship the portable EXE as the primary artifact, keep glTF/GLB as the gold path, and treat FBX/OBJ as compatibility loaders with clear QA boundaries.** That plan aligns the product requirements with the official capabilities of the rendering stack and the desktop packaging stack better than the available alternatives. citeturn9search0turn19view0turn28view0turn29view0turn29view2turn37view0