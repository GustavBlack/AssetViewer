# Contributing

Thanks for taking a look at AssetViewer. This is a Windows desktop app built with
Electron, TypeScript, Vite and Three.js.

## Before you start

- Node 22 LTS and npm.
- `npm install` in the repository root.
- The app is developed and tested on Windows; the CI job runs on `windows-latest`.

## Checks

Run these before opening a pull request:

```bash
npm test
npm run typecheck
npm run typecheck:addons
```

`npm test` runs the unit tests with `tsx --test`. `typecheck` covers the Electron
main/preload code; `typecheck:addons` covers the renderer addons and their tests.

## Format changes

Every format is gated by content, not just by extension. A new format needs:

1. An entry in `src/renderer/app/formats/formatRegistry.ts` (extensions, category,
   budget, lazy-WASM metadata if any).
2. A sniff case in `src/renderer/app/formats/sniff.ts`, unless the format has no
   reliable magic and the parser owns validation.
3. A loader registered in `src/renderer/viewer/loaders/index.ts`.
4. The matching extension in `electron-builder.yml` `fileAssociations`.
5. `tests/registrationMatrix.test.ts` passing — it enforces registry ↔ loaders ↔
   YAML agreement.

## Pull requests

- Keep one change per pull request and describe what it changes and why.
- Include the checks you ran and anything you could not verify.
- Do not include personal paths, machine names, secrets, confidential model files,
  or AI attribution lines.
- New fixtures go in `test-assets/fixtures/` and must have provenance recorded in
  its `README.md`.

## Licence

AssetViewer is released under the BSD 3-Clause Licence (see `LICENSE`). By
contributing, you agree that your contribution is licensed under the same terms.
Third-party components and their notices are listed in `THIRD-PARTY-NOTICES.md`.
