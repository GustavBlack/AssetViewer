// QA (0.6.0): preferences survive a kill, the first frame already shows them,
// a corrupt file heals, Reset restores the defaults.
//
//   npx vite build
//   node scripts/qa/checkPreferences.mjs [profileDir]
//
// Uses a throwaway profile (see launch.mjs); the owner's settings are not read
// or written.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from './cdpDriver.mjs'
import { launch } from './launch.mjs'

const profile = process.argv[2] ?? join(tmpdir(), 'assetviewer-qa-prefs')
const port = 9341
rmSync(profile, { recursive: true, force: true })
mkdirSync(profile, { recursive: true })

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`)
}

function settingsPath() {
  const data = join(profile, 'data')
  if (!existsSync(data)) return null
  for (const dir of readdirSync(data)) {
    const file = join(data, dir, 'settings.json')
    if (existsSync(file)) return file
  }
  return null
}
const readSettings = () => JSON.parse(readFileSync(settingsPath(), 'utf8'))

/** What the controls show and what the viewer state holds. */
const SNAPSHOT = `(() => {
  const el = (id) => document.getElementById(id)
  const panels = {}
  document.querySelectorAll('.panel').forEach((p) => {
    const name = p.querySelector('.panel-header')?.dataset.panel
    if (name) panels[name] = p.classList.contains('collapsed')
  })
  return {
    env: el('light-env').value,
    envBg: el('light-env-bg').checked,
    exposure: el('light-exposure').value,
    intensity: el('light-intensity').value,
    rotation: el('light-rotation').value,
    shaded: el('vis-shaded').checked,
    grid: el('vis-grid').checked,
    gridButton: el('ctrl-grid').classList.contains('active'),
    axes: el('vis-axes').checked,
    wireframe: el('vis-wireframe').checked,
    normals: el('vis-normals').checked,
    background: el('vis-background').value,
    pointSize: el('vis-point-size').value,
    tone: el('render-tone').value,
    shadows: el('render-shadows').value,
    ao: el('render-ao').checked,
    bloom: el('render-bloom').checked,
    panels,
  }
})()`

const setSelect = (id, value) =>
  `(() => { const e = document.getElementById('${id}'); e.value = '${value}'; e.dispatchEvent(new Event('change', { bubbles: true })) })()`
const setCheck = (id, value) =>
  `(() => { const e = document.getElementById('${id}'); if (e.checked !== ${value}) e.click() })()`
const setSlider = (id, value) =>
  `(() => { const e = document.getElementById('${id}'); e.value = '${value}'; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })) })()`
const clickHeader = (name) => `document.querySelector('.panel-header[data-panel="${name}"]').click()`

async function start() {
  const app = await launch({ profile, port, args: ['--qa'] })
  const cdp = await connect(port)
  await cdp.sleep(1200)
  return { app, cdp }
}

// ---- 1. first run: shipped defaults ----------------------------------------
let { app, cdp } = await start()
let snap = await cdp.evalJs(SNAPSHOT)
check('first run: AO off, bloom off, PBR Neutral', snap.ao === false && snap.bloom === false && snap.tone === 'pbr-neutral', JSON.stringify({ ao: snap.ao, bloom: snap.bloom, tone: snap.tone }))
check('first run: grid switch and grid button agree', snap.grid === true && snap.gridButton === true)
check('first run: panels collapsed, outliner open', snap.panels.lighting && snap.panels.rendering && snap.panels.export && snap.panels.outliner === false, JSON.stringify(snap.panels))
check('first run: settings.json written at version 2', settingsPath() !== null && readSettings().version === 2, String(settingsPath()))

// ---- 2. change everything, kill, relaunch ----------------------------------
await cdp.evalJs(setSelect('light-env', 'neon_photostudio_1k'))
await cdp.evalJs(setCheck('light-env-bg', true))
await cdp.evalJs(setSlider('light-exposure', '1.75'))
await cdp.evalJs(setSlider('light-intensity', '0.4'))
await cdp.evalJs(setSlider('light-rotation', '210'))
await cdp.evalJs(setCheck('vis-shaded', false))
await cdp.evalJs(setCheck('vis-axes', true))
await cdp.evalJs(setCheck('vis-wireframe', true))
await cdp.evalJs(setCheck('vis-normals', true))
await cdp.evalJs(`document.getElementById('ctrl-grid').click()`)
await cdp.evalJs(setSelect('vis-background', 'greige'))
await cdp.evalJs(setSlider('vis-point-size', '7.5'))
await cdp.evalJs(setSelect('render-tone', 'cineon'))
await cdp.evalJs(setSelect('render-shadows', 'hard'))
await cdp.evalJs(setCheck('render-ao', true))
await cdp.evalJs(setCheck('render-bloom', true))
await cdp.evalJs(clickHeader('lighting'))
await cdp.evalJs(clickHeader('rendering'))
const changed = await cdp.evalJs(SNAPSHOT)
check('grid button toggles the Grid switch too', changed.grid === false && changed.gridButton === false)

// Kill straight away: every change must already be on disk.
await app.kill()
const onDisk = readSettings()
check('killed right after the last change: the file has every value',
  onDisk.environment === 'neon_photostudio_1k' && onDisk.environmentAsBackground === true && onDisk.exposure === 1.75 &&
  onDisk.intensity === 0.4 && onDisk.rotation === 210 && onDisk.shaded === false && onDisk.axesVisible === true &&
  onDisk.wireframe === true && onDisk.normals === true && onDisk.gridVisible === false && onDisk.background === 'greige' &&
  onDisk.pointSize === 7.5 && onDisk.toneMapping === 'cineon' && onDisk.shadows === 'hard' && onDisk.aoEnabled === true &&
  onDisk.bloomEnabled === true && onDisk.panelsCollapsed.lighting === false && onDisk.panelsCollapsed.rendering === false)

;({ app, cdp } = await start())
snap = await cdp.evalJs(SNAPSHOT)
check('after relaunch the controls show the stored values', JSON.stringify(snap) === JSON.stringify(changed),
  JSON.stringify(snap) === JSON.stringify(changed) ? '' : `got ${JSON.stringify(snap)} want ${JSON.stringify(changed)}`)

// ---- 2b. grid fields: type, scrub, camera untouched -------------------------
await cdp.evalJs(`document.querySelector('.panel-header[data-panel="lighting"]').click()`) // close: make room
await cdp.evalJs(`document.querySelector('.panel-header[data-panel="visualization"]').click()`)
await cdp.sleep(200)
const POSE = `(() => { const v = window.__assetViewer.viewer; const p = v.camera.position, t = v.controls.target; return [p.x, p.y, p.z, t.x, t.y, t.z].map((n) => n.toFixed(6)).join(',') })()`
const GRID = `JSON.stringify(window.__assetViewer.viewer.getGridSpec())`
const center = (id) => cdp.evalJs(`(() => { const r = document.getElementById('${id}').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] })()`)
const fieldValue = (id) => cdp.evalJs(`document.getElementById('${id}').value`)
const poseBefore = await cdp.evalJs(POSE)
check('grid fields show the defaults', (await fieldValue('vis-grid-cells')) === '40' && (await fieldValue('vis-grid-scale')) === '1')

// Scrub: 40 px to the right at 4 px a step = +10.
let [cx, cy] = await center('vis-grid-cells')
await cdp.drag(cx, cy, cx + 40, cy)
check('scrub right: cells 40 → 50', (await fieldValue('vis-grid-cells')) === '50', await fieldValue('vis-grid-cells'))
await cdp.drag(cx, cy, cx, cy + 20)
check('scrub down: cells 50 → 45', (await fieldValue('vis-grid-cells')) === '45', await fieldValue('vis-grid-cells'))
// Shift = coarse (x5): 12 px = 3 steps = +15. Alt = fine (x0.1) on the scale field.
await cdp.drag(cx, cy, cx + 12, cy, { modifiers: 8 })
check('Shift-scrub: cells 45 → 60', (await fieldValue('vis-grid-cells')) === '60', await fieldValue('vis-grid-cells'))
;[cx, cy] = await center('vis-grid-scale')
await cdp.drag(cx, cy, cx + 20, cy)
check('scrub: scale 1 → 1.5', (await fieldValue('vis-grid-scale')) === '1.5', await fieldValue('vis-grid-scale'))
await cdp.drag(cx, cy, cx + 20, cy, { modifiers: 1 })
check('Alt-scrub: scale 1.5 → 1.55', (await fieldValue('vis-grid-scale')) === '1.55', await fieldValue('vis-grid-scale'))

// Click = text entry; Enter commits; invalid text keeps the previous value.
await cdp.mouse('mousePressed', cx, cy, { button: 'left', buttons: 1, clickCount: 1 })
await cdp.mouse('mouseReleased', cx, cy, { button: 'left', buttons: 0, clickCount: 1 })
check('click focuses the field for typing', await cdp.evalJs(`document.activeElement?.id === 'vis-grid-scale'`))
await cdp.evalJs(`document.getElementById('vis-grid-scale').value = '2.5'`)
await cdp.key('Enter', 'Enter', 0, 13)
check('typed 2.5 + Enter commits', (await fieldValue('vis-grid-scale')) === '2.5' && readSettings().gridCellScale === 2.5, JSON.stringify(readSettings().gridCellScale))
await cdp.mouse('mousePressed', cx, cy, { button: 'left', buttons: 1, clickCount: 1 })
await cdp.mouse('mouseReleased', cx, cy, { button: 'left', buttons: 0, clickCount: 1 })
await cdp.evalJs(`document.getElementById('vis-grid-scale').value = 'wide'`)
await cdp.evalJs(`document.getElementById('vis-grid-scale').blur()`)
check('invalid text keeps the previous value', (await fieldValue('vis-grid-scale')) === '2.5')

const grid = JSON.parse(await cdp.evalJs(GRID))
check('the viewer drew 60 cells of 1.25 (75 across)', grid.divisions === 60 && Math.abs(grid.cell - 1.25) < 1e-9 && Math.abs(grid.size - 75) < 1e-9, JSON.stringify(grid))
check('rebuilding the grid did not move the camera', (await cdp.evalJs(POSE)) === poseBefore)
check('grid values are on disk', readSettings().gridCells === 60 && readSettings().gridCellScale === 2.5)
changed.panels.lighting = true
changed.panels.visualization = false

await app.kill()
;({ app, cdp } = await start())
check('grid values survive a relaunch', (await fieldValue('vis-grid-cells')) === '60' && (await fieldValue('vis-grid-scale')) === '2.5')

// ---- 2c. no default-state flash on boot --------------------------------------
// Stored: a light background and no grid. The shipped defaults are a dark
// background with the grid on, so a frame drawn from the defaults would show
// grid lines on dark. The page is reloaded with a screencast running and every
// frame of the boot is inspected: the viewport may be blank (not drawn yet) or
// final, never anything else.
await cdp.evalJs(setSelect('vis-background', 'greige'))
await cdp.evalJs(setCheck('vis-grid', false))
await cdp.evalJs(setCheck('vis-axes', false))
await cdp.evalJs(setCheck('light-env-bg', false)) // a solid colour is what the frames are classified by
await cdp.sleep(300)
{
  const sharp = (await import('sharp')).default
  const box = await cdp.evalJs(`(() => { const r = document.getElementById('canvas').getBoundingClientRect(); const d = window.devicePixelRatio; return [Math.round((r.left + r.width * 0.04) * d), Math.round((r.top + r.height * 0.3) * d), Math.round(r.width * 0.24 * d), Math.round(r.height * 0.4 * d)] })()`) // left of the empty-state prompt, between the toolbar and the polycount label
  const frames = []
  cdp.on('Page.screencastFrame', (params) => {
    frames.push(Buffer.from(params.data, 'base64'))
    cdp.send('Page.screencastFrameAck', { sessionId: params.sessionId }).catch(() => {})
  })
  await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 })
  await cdp.send('Page.reload')
  await cdp.sleep(3000)
  await cdp.send('Page.stopScreencast')
  const kinds = []
  if (process.env.QA_DUMP) { const { writeFileSync } = await import('node:fs'); frames.forEach((f, i) => { if (i % 6 === 0 || i === frames.length - 1) writeFileSync(`${process.env.QA_DUMP}/boot-${String(i).padStart(2, '0')}.png`, f) }); console.log('box', JSON.stringify(box)) }
  for (const frame of frames) {
    const meta = await sharp(frame).metadata()
    // The screencast may be scaled; map the box into the frame.
    const full = await cdp.evalJs(`[Math.round(window.innerWidth * window.devicePixelRatio), Math.round(window.innerHeight * window.devicePixelRatio)]`)
    const sx = meta.width / full[0]
    const sy = meta.height / full[1]
    const region = { left: Math.round(box[0] * sx), top: Math.round(box[1] * sy), width: Math.max(1, Math.round(box[2] * sx)), height: Math.max(1, Math.round(box[3] * sy)) }
    // sharp's stats() reads the original input, so the crop is materialised first.
    const stats = await sharp(await sharp(frame).extract(region).png().toBuffer()).stats()
    const mean = stats.channels.slice(0, 3).map((c) => c.mean)
    const spread = Math.max(...stats.channels.slice(0, 3).map((c) => c.stdev))
    const brightness = (mean[0] + mean[1] + mean[2]) / 3
    // Greige is (236, 233, 226); the blank viewport and the default background are near (16, 16, 16).
    kinds.push(brightness > 200 && spread < 3 ? 'final' : brightness < 40 && spread < 1.5 ? 'blank' : `other(${brightness.toFixed(0)},±${spread.toFixed(1)})`)
  }
  // The first frames can still be the page from before the reload (already
  // the stored look); what matters starts at the first blank frame.
  const firstBlank = kinds.indexOf('blank')
  const boot = firstBlank >= 0 ? kinds.slice(firstBlank) : kinds
  const firstFinal = boot.indexOf('final')
  const others = kinds.filter((k) => k !== 'final' && k !== 'blank')
  check('boot: frames were captured and the stored look is reached', frames.length > 3 && firstFinal >= 0, `${frames.length} frames: ${kinds.map((k) => k[0]).join('')}`)
  check('boot: no frame shows anything but blank or the stored look', others.length === 0, others.length ? [...new Set(others)].join(' ') : `${kinds.filter((k) => k === 'blank').length} blank, then ${kinds.filter((k) => k === 'final').length} final`)
  check('boot: once the stored look is shown it stays', firstFinal >= 0 && boot.slice(firstFinal).every((k) => k === 'final'))
  changed.background = 'greige'
  changed.grid = false
  changed.gridButton = false
  changed.axes = false
  changed.envBg = false
}

// ---- 3. Reset viewer preferences -------------------------------------------
await cdp.evalJs(`document.getElementById('status-settings').click()`)
await cdp.evalJs(`document.getElementById('settings-tab-viewer').click()`)
await cdp.evalJs(`document.getElementById('prefs-reset').click()`)
const confirmShown = await cdp.evalJs(`!document.getElementById('prefs-reset-confirm').hidden`)
check('Reset asks first', confirmShown === true)
await cdp.evalJs(`document.getElementById('prefs-reset-ok').click()`)
await cdp.evalJs(`document.getElementById('settings-close').click()`)
snap = await cdp.evalJs(SNAPSHOT)
check('Reset: AO off, bloom off, PBR Neutral, live', snap.ao === false && snap.bloom === false && snap.tone === 'pbr-neutral' && snap.env === 'studio_small_06_1k' && snap.grid === true && snap.panels.lighting === true, JSON.stringify(snap))
check('Reset: grid fields back to 40 and 1', (await fieldValue('vis-grid-cells')) === '40' && (await fieldValue('vis-grid-scale')) === '1')
check('Reset is written through', readSettings().toneMapping === 'pbr-neutral' && readSettings().aoEnabled === false)
check('no renderer errors so far', cdp.errors.length === 0, cdp.errors.join(' | '))
await app.kill()

// ---- 4. hand-corrupted file -------------------------------------------------
const file = settingsPath()
writeFileSync(file, '{"version": 2, "exposure": 2, "toneMap', 'utf8')
;({ app, cdp } = await start())
snap = await cdp.evalJs(SNAPSHOT)
check('corrupt file: the app starts on defaults', snap.tone === 'pbr-neutral' && snap.exposure === '1')
check('corrupt file: rewritten clean, the bad one kept aside', readSettings().version === 2 && existsSync(`${file}.corrupt`))
await cdp.evalJs(setSelect('render-tone', 'aces'))
await app.kill()
;({ app, cdp } = await start())
snap = await cdp.evalJs(SNAPSHOT)
check('corrupt file: the next change persists', snap.tone === 'aces')
await app.kill()

// ---- 5. v1 → v2 --------------------------------------------------------------
writeFileSync(file, JSON.stringify({ version: 1, gamepadEnabled: true, invertLookY: true }), 'utf8')
;({ app, cdp } = await start())
const migrated = readSettings()
check('v1 file migrates with values intact', migrated.version === 2 && migrated.gamepadEnabled === true && migrated.invertLookY === true && migrated.toneMapping === 'pbr-neutral')
await app.kill()

const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} passed`)
process.exit(failed.length === 0 ? 0 : 1)
