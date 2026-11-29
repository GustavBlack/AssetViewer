// Release assembly — `npm run release` (0.5.0).
//
// Runs the gates, builds the portable exe and the NSIS installer exactly as
// the previous releases did (`build:portable`, `build:nsis`), then collects
// everything a tagged release needs into release/v<version>/:
//
//   AssetViewer Setup <version>.exe (+ .blockmap)   installer — upgrades an
//                                                   existing install in place
//   AssetViewer <version>.exe                       portable build
//   SHA256SUMS.txt                                  checksums of the above
//   latest.yml                                      version manifest in
//                                                   electron-builder's update
//                                                   feed format
//   RELEASE_NOTES.md                                copy of the changelog
//
// The folder name is the tag name (v<version>). Nothing is uploaded or tagged
// from here — publishing stays a deliberate, separate step.
//
//   npm run release                 gates + both builds + assemble
//   npm run release -- --skip-gates skip tests / typechecks
//   npm run release -- --skip-build assemble from the exes already in release/
import { execSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const args = new Set(process.argv.slice(2))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const version = pkg.version
const tag = `v${version}`
const releaseDir = join(root, 'release')
const outDir = join(releaseDir, tag)

function run(command) {
  console.log(`\n> ${command}`)
  execSync(command, { cwd: root, stdio: 'inherit' })
}

function digest(file, algorithm, encoding) {
  return createHash(algorithm).update(readFileSync(file)).digest(encoding)
}

if (!args.has('--skip-gates')) {
  run('npm test')
  run('npm run typecheck')
  run('npm run typecheck:addons')
}

if (!args.has('--skip-build')) {
  run('npm run build:portable')
  run('npm run build:nsis')
}

const installer = `AssetViewer Setup ${version}.exe`
const blockmap = `${installer}.blockmap`
const portable = `AssetViewer ${version}.exe`
for (const name of [installer, blockmap, portable]) {
  if (!existsSync(join(releaseDir, name))) {
    console.error(`\nMissing build output: release/${name}`)
    process.exit(1)
  }
}

mkdirSync(outDir, { recursive: true })
for (const name of [installer, blockmap, portable]) {
  copyFileSync(join(releaseDir, name), join(outDir, name))
}

// Checksums (sha256sum format).
const sums = [installer, blockmap, portable]
  .map((name) => `${digest(join(outDir, name), 'sha256', 'hex')}  ${name}`)
  .join('\n')
writeFileSync(join(outDir, 'SHA256SUMS.txt'), sums + '\n')

// Version manifest in electron-builder's update-feed format. The feed refers
// to the installer by its dash-separated name, as electron-builder does.
const feedName = installer.replace(/ /g, '-')
const sha512 = digest(join(outDir, installer), 'sha512', 'base64')
const size = statSync(join(outDir, installer)).size
writeFileSync(
  join(outDir, 'latest.yml'),
  [
    `version: ${version}`,
    'files:',
    `  - url: ${feedName}`,
    `    sha512: ${sha512}`,
    `    size: ${size}`,
    `path: ${feedName}`,
    `sha512: ${sha512}`,
    `releaseDate: '${new Date().toISOString()}'`,
    '',
  ].join('\n')
)

const changelog = join(root, 'plannedUpdates', version, 'changelog.md')
if (existsSync(changelog)) copyFileSync(changelog, join(outDir, 'RELEASE_NOTES.md'))

console.log(`\nRelease ${tag} assembled in release/${tag}/`)
console.log(sums)
