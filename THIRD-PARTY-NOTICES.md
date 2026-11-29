# Third-party notices

AssetViewer is licensed under the BSD 3-Clause License (see `LICENSE`). It
bundles the third-party components below. Each is distributed under its own
licence; this file satisfies the notice and reproduction conditions of all of
them. Nothing here changes the terms of the licences — read the linked texts.

## Runtime dependencies

| Component | Version | Licence | Source |
|---|---|---|---|
| three.js | 0.170.0 | MIT | https://github.com/mrdoob/three.js — Copyright © 2010–2024 three.js authors |
| Electron | 33.4.11 | MIT | https://github.com/electron/electron — Copyright Electron contributors |
| @loaders.gl/core, /las and siblings | 4.4.5 | MIT | https://github.com/visgl/loaders.gl — Copyright (c) 2018–2022 Visible |
| @mkkellogg/gaussian-splats-3d | 0.4.7 | MIT | https://github.com/mkkellogg/GaussianSplats3D — Copyright (c) 2023 Mark Kellogg |
| dxf-parser | 1.1.2 | MIT | https://github.com/gdsestimating/dxf-parser — Copyright (c) 2015 GDS Storefront Estimating |
| meshoptimizer | 1.2.0 (runtime decoder) | MIT | https://github.com/zeux/meshoptimizer — Copyright (c) 2016–2026 Arseny Kapoulkine |
| occt-import-js | 0.0.23 | LGPL-2.1 | https://github.com/kovacsv/occt-import-js — OpenCASCADE Technology © Open Cascade |
| web-ifc | 0.0.77 | MPL-2.0 | https://github.com/ThatOpen/engine_web-ifc — That Open Company |

Full licence texts for every component below are in `THIRD-PARTY-LICENSES/`
(index in its `README.md`).

### LGPL-2.1 — occt-import-js

The `occt-import-js.wasm` engine in `public/occt/` is dynamically loaded at
runtime and is not linked into the application binary; the LGPL's source
availability terms therefore do not attach to AssetViewer itself. Its licence
text ships with this repository at `THIRD-PARTY-LICENSES/occt-import-js.txt`
and must accompany any distribution that includes the wasm.

### MPL-2.0 — web-ifc

The `web-ifc.wasm` engine in `public/web-ifc/` is used unmodified. MPL-2.0 is
file-level copyleft only; the application's own sources are unaffected. Its
licence text ships at `THIRD-PARTY-LICENSES/web-ifc.txt` and must accompany any
distribution that includes the wasm.

## Bundled engines and data (via three.js / vendored)

| Component | Licence | Notes |
|---|---|---|
| Draco decoder (`public/draco/`) | Apache-2.0 | https://github.com/google/draco — Copyright 2017 Google |
| Basis Universal transcoder (`public/basis/`) | Apache-2.0 | https://github.com/BinomialLLC/basis_universal — Copyright (c) 2018–2021 Moderate, LLC |
| rhino3dm wasm (`public/rhino3dm/`) | MIT (via three.js samples; upstream Rhino.Commons SDK terms may apply to the CAD kernel it wraps) | staged from three r170 `examples/jsm/libs/rhino3dm` |
| Vendored USD parsers (`src/renderer/viewer/loaders/usd/`) | MIT | vendored from mrdoob/three.js r185, PR #32704 + follow-ups; provenance in file headers |

The Apache-2.0 text for Draco and Basis is in `THIRD-PARTY-LICENSES/apache-2.0.txt`;
the rhino3dm MIT text is in `THIRD-PARTY-LICENSES/rhino3dm.txt`.

## Environment maps

The HDR environment maps in `public/env/` are from
[Poly Haven](https://polyhaven.com/) and are released under CC0 1.0. They are
included as runtime assets; no attribution is required, but the source is
recorded here for provenance.

| File | Poly Haven asset |
|---|---|
| `blue_photo_studio_1k.hdr` | Blue Photo Studio |
| `brown_photostudio_02_1k.hdr` | Brown Photostudio 02 |
| `ferndale_studio_01_1k.hdr` | Ferndale Studio 01 |
| `ferndale_studio_07_1k.hdr` | Ferndale Studio 07 |
| `ferndale_studio_08_1k.hdr` | Ferndale Studio 08 |
| `ferndale_studio_12_1k.hdr` | Ferndale Studio 12 |
| `monochrome_studio_02_1k.hdr` | Monochrome Studio 02 |
| `neon_photostudio_1k.hdr` | Neon Photostudio |
| `studio_small_06_1k.hdr` | Studio Small 06 |

## Test fixtures

The fixtures in `test-assets/fixtures/` are a mix of first-party generated files
and third-party samples. Sources and licences are listed in
`test-assets/fixtures/README.md`. The Khronos `Box.gltf` sample is CC-BY 4.0
(donated by Cesium). The 3MF Consortium `vertexcolors.3mf` sample is BSD-2-Clause
(text in `THIRD-PARTY-LICENSES/3mf-samples.txt`); `cube_gears.3mf` is CC-BY-SA by
Emmett Lalish (Thingiverse thing:213946).

## Fonts

Saira Condensed, Inter and JetBrains Mono — all SIL Open Font License 1.1.
Licence texts ship in `public/fonts/LICENSE-*.txt` (mirrored into builds).

## Licence texts

Full texts are in `THIRD-PARTY-LICENSES/` (index in its `README.md`). Font
licence texts are in `public/fonts/`.
