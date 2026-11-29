// QA (0.5.1): capture the UI states used for before/after comparison of the
// chrome, at 1400x939 and at the 900x600 minimum, plus the layout bounds that
// must not move. Start the app with no file, then:
//
//   npx electron . --remote-debugging-port=9334
//   node scripts/qa/captureUiStates.mjs <out-folder-name> [port]
//
// Output lands in test-assets/out/<out-folder-name>/.
import { mkdirSync, writeFileSync } from 'node:fs'
import { connect } from './cdpDriver.mjs'

const name = process.argv[2]
if (!name) {
  console.error('usage: node scripts/qa/captureUiStates.mjs <out-folder-name> [port]')
  process.exit(1)
}
const toPath = (url) => url.pathname.replace(/^\/([A-Za-z]:)/, '$1')
const OUT = toPath(new URL(`../../test-assets/out/${name}/`, import.meta.url))
const F = toPath(new URL('../../test-assets/fixtures/', import.meta.url))
mkdirSync(OUT, { recursive: true })

const SIZES = [
  { id: '1400x939', width: 1400, height: 939 },
  { id: '900x600', width: 900, height: 600 },
]
const c = await connect(Number(process.argv[3] ?? 9334))

async function setSize({ width, height }) {
  await c.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  await c.evalJs(`window.dispatchEvent(new Event('resize'))`)
  await c.sleep(500)
}

/** Shoot the current state at every size; `prepare` runs after each resize. */
async function shootAll(state, prepare) {
  for (const size of SIZES) {
    await setSize(size)
    if (prepare) await prepare(size)
    await c.mouse('mouseMoved', 300, 300)
    await c.sleep(350)
    await c.shot(`${OUT}${state}-${size.id}.png`)
  }
  console.log('shot  ' + state)
}

const bounds = () =>
  c.evalJs(`JSON.stringify((() => {
    const rect = (el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } }
    const one = (sel) => { const el = document.querySelector(sel); return el ? rect(el) : null }
    return {
      titlebar: one('.titlebar'),
      viewport: one('.viewport'),
      sidebar: one('.sidebar'),
      statusbar: one('.statusbar'),
      panelHeaders: [...document.querySelectorAll('.panel:not([hidden]) .panel-header')].map((el) => ({
        panel: el.dataset.panel, ...rect(el),
      })),
      panelOrder: [...document.querySelectorAll('.sidebar .panel')].map((el) => el.id),
    }
  })())`)

// 1. Empty state
await shootAll('1-empty')

// 2. Loaded model
await c.drop([`${F}textured-cube.glb`])
await c.waitFor(`document.getElementById('empty-state').classList.contains('hidden')`)
await c.waitFor(`document.getElementById('status-text').textContent === 'Ready'`).catch(() => {})
await c.sleep(1200)
const layout = {}
await shootAll('2-loaded', async (size) => {
  await c.evalJs(`document.getElementById('sidebar').scrollTop = 0`)
  layout[size.id] = JSON.parse(await bounds())
})
writeFileSync(`${OUT}bounds.json`, JSON.stringify(layout, null, 2))

// 3. Every sidebar panel open (they start collapsed): top, middle and end of the scroll
const setPanels = (open) =>
  c.evalJs(`document.querySelectorAll('.sidebar .panel:not([hidden])').forEach((p) => p.classList.toggle('collapsed', !${open}))`)
const scrollSidebar = (fraction) =>
  c.evalJs(`(() => { const s = document.getElementById('sidebar'); s.scrollTop = (s.scrollHeight - s.clientHeight) * ${fraction} })()`)
await setPanels(true)
await c.sleep(400)
await shootAll('3a-panels-top', () => scrollSidebar(0))
await shootAll('3b-panels-middle', () => scrollSidebar(0.5))
await shootAll('3c-panels-end', () => scrollSidebar(1))
await scrollSidebar(0)
await setPanels(false)

// 4. Two objects: outliner + animation timeline
await c.drop([`${F}anim-cube-f0.fbx`], { addZone: true })
await c.waitFor(`!document.getElementById('timeline').hidden`, 20000).catch(() => console.log('  (timeline did not appear)'))
await c.sleep(1200)
await c.evalJs(`document.querySelector('.outliner-row')?.click()`)
await shootAll('4-scene-timeline')

// 5. Settings
await c.evalJs(`document.getElementById('status-settings').click()`)
await c.waitFor(`!document.getElementById('settings-overlay').hidden`)
await c.sleep(900)
// 0.5.1: one shot per section tab (0.5.0 had a single scrolling panel).
const tabIds = JSON.parse(await c.evalJs(`JSON.stringify([...document.querySelectorAll('.settings-tab')].map((t) => t.id))`))
if (tabIds.length === 0) await shootAll('5-settings')
for (const id of tabIds) {
  await c.evalJs(`document.getElementById(${JSON.stringify(id)}).click()`)
  await c.sleep(700)
  await shootAll('5-' + id.replace('settings-tab-', 'settings-'))
}
await c.evalJs(`document.getElementById('settings-close').click()`)

// 6. Help
await c.evalJs(`document.getElementById('status-info').click()`)
await c.sleep(300)
await shootAll('6-help')
await c.evalJs(`document.getElementById('help-close').click()`)

// 7. Export confirm (shown directly; the real trigger needs a lossy export)
await c.evalJs(`(() => {
  document.getElementById('confirm-message').textContent =
    'This export drops animation and bakes the orientation into the mesh. The original file is not changed.'
  document.getElementById('confirm-overlay').hidden = false
})()`)
await shootAll('7-confirm')
await c.evalJs(`document.getElementById('confirm-overlay').hidden = true`)

// 8. Drag overlay with the add-to-scene zone
await c.evalJs(`(() => {
  const dt = new DataTransfer()
  dt.items.add(new File([new Uint8Array(4)], 'model.glb'))
  document.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }))
})()`)
await c.sleep(200)
await shootAll('8-drag-overlay')
await c.evalJs(`(() => {
  const overlay = document.getElementById('drag-overlay')
  overlay.classList.remove('visible')
})()`)

await c.send('Emulation.clearDeviceMetricsOverride')
if (c.errors.length) console.log('console errors:\n  ' + c.errors.join('\n  '))
console.log('done -> ' + OUT)
c.close()
process.exit(0)
