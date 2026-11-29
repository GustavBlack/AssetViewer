// QA (0.6.0, plan D5): frame rate of the two background-blur methods against
// the unblurred environment background, uncapped, plus a screenshot of each.
//
//   npx vite build
//   node scripts/qa/measureBackgroundBlur.mjs <asset> [outDir] [profileDir]
//
// The asset is passed on the command line (large files are too big to drop
// over CDP). Numbers are frames per second counted over 3 s per mode.
import { mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { connect } from './cdpDriver.mjs'
import { launch } from './launch.mjs'

const asset = process.argv[2]
if (!asset) {
  console.error('usage: node scripts/qa/measureBackgroundBlur.mjs <asset> [outDir] [profileDir]')
  process.exit(2)
}
const outDir = resolve(process.argv[3] ?? join(tmpdir(), 'assetviewer-qa-blur'))
const profile = process.argv[4] ?? join(tmpdir(), 'assetviewer-qa-blur-profile')
rmSync(profile, { recursive: true, force: true })
mkdirSync(profile, { recursive: true })
mkdirSync(outDir, { recursive: true })

const app = await launch({ profile, port: 9342, uncapped: true, args: ['--qa', resolve(asset)] })
const cdp = await connect(9342)
await cdp.waitFor(`document.getElementById('status-model-info').textContent.includes('Triangles')`, 60000)
await cdp.sleep(1500)

const FPS = `new Promise((done) => {
  let frames = 0
  const start = performance.now()
  const tick = () => {
    frames++
    const elapsed = performance.now() - start
    if (elapsed < 3000) requestAnimationFrame(tick)
    else done((frames * 1000) / elapsed)
  }
  requestAnimationFrame(tick)
})`

const set = (expr) => cdp.evalJs(`(() => { const { viewer } = window.__assetViewer; ${expr} })()`)
const info = await cdp.evalJs(`document.getElementById('status-model-info').textContent`)
const size = await cdp.evalJs(`(() => { const c = document.getElementById('canvas'); return c.width + 'x' + c.height })()`)
console.log(`asset: ${asset}\n${info}\ncanvas: ${size}\n`)

await set(`viewer.setEnvironmentAsBackground(true)`)
const modes = [
  ['solid colour (reference)', `viewer.setEnvironmentAsBackground(false)`],
  ['environment, no blur', `viewer.setEnvironmentAsBackground(true); viewer.setBackgroundBlur(false)`],
  ['blur: pmrem', `viewer.setEnvironmentAsBackground(true); viewer.setBackgroundBlurMethod('pmrem'); viewer.setBackgroundBlur(true)`],
  ['blur: gaussian', `viewer.setEnvironmentAsBackground(true); viewer.setBackgroundBlurMethod('gaussian'); viewer.setBackgroundBlur(true)`],
]
const rows = []
for (const [name, expr] of modes) {
  await set(expr)
  await cdp.sleep(600)
  // Two runs; the second is reported (the first warms shaders and caches).
  await cdp.evalJs(FPS)
  const fps = await cdp.evalJs(FPS)
  const file = join(outDir, name.replace(/[^a-z0-9]+/gi, '-').replace(/-+$/, '') + '.png')
  await cdp.shot(file)
  rows.push({ name, fps })
  console.log(`${name.padEnd(28)} ${fps.toFixed(0).padStart(6)} fps   ${file}`)
}
const base = rows[1].fps
console.log('')
for (const row of rows.slice(2)) console.log(`${row.name}: ${((row.fps / base) * 100).toFixed(0)}% of the unblurred environment`)
if (cdp.errors.length) console.log('\nrenderer errors:\n' + cdp.errors.join('\n'))
await app.kill()
