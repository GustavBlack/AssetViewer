// QA (0.5.0): the transform gizmo moves the object and never the camera, in
// Orbit and in Traverse. Start the app as for checkAnimationUi.mjs, then:
//
//   node scripts/qa/checkTransformGizmo.mjs [port]
import { createRequire } from 'node:module'
import { connect } from './cdpDriver.mjs'
const require = createRequire(import.meta.url)
const sharp = require('sharp')
const S = new URL('../../test-assets/out/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const c = await connect(Number(process.argv[2] ?? 9334))
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok })
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail ? '  — ' + detail : ''))
}
const rect = async (sel) => JSON.parse(await c.evalJs(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return JSON.stringify({ x: r.left, y: r.top, w: r.width, h: r.height }) })()`))
const park = () => c.mouse('mouseMoved', 700, 60)

/** Raw RGBA of the 3D view (CSS px, scale 1). */
async function grab() {
  await park()
  await c.sleep(250)
  const cv = await rect('#canvas')
  const clip = { x: cv.x, y: cv.y + 80, width: cv.w, height: cv.h - 140, scale: 1 }
  const r = await c.send('Page.captureScreenshot', { format: 'png', clip })
  const { data, info } = await sharp(Buffer.from(r.data, 'base64')).raw().ensureAlpha().toBuffer({ resolveWithObject: true })
  const k = info.width / clip.width
  return { data, info, clip, k }
}
function diff(a, b) {
  let n = 0
  for (let i = 0; i < a.data.length; i += 4) {
    if (Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]) > 24) n++
  }
  return n
}
/** Centroid + far end of the gizmo's red (X) arrow, in CSS client px. */
function redArrow(img) {
  const pts = []
  for (let y = 0; y < img.info.height; y++) {
    for (let x = 0; x < img.info.width; x++) {
      const i = (y * img.info.width + x) * 4
      if (img.data[i] > 200 && img.data[i + 1] < 40 && img.data[i + 2] < 40) pts.push([x, y])
    }
  }
  if (pts.length < 20) return null
  // The shaft + head form the biggest cluster; take the median point and the point farthest from the blue/green origin side.
  const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length
  const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length
  // keep the main cluster near the median (drops the small opposite-side arrowhead)
  const near = pts.filter((p) => Math.hypot(p[0] - cx, p[1] - cy) < 90 * img.k)
  const mx = near.reduce((s, p) => s + p[0], 0) / near.length
  const my = near.reduce((s, p) => s + p[1], 0) / near.length
  const toCss = (p) => ({ x: img.clip.x + p[0] / img.k, y: img.clip.y + p[1] / img.k })
  return { mid: toCss([mx, my]), count: pts.length }
}

await c.waitFor(`document.getElementById('status-text').textContent === 'Ready' && (document.getElementById('status-model-info').textContent || '').includes('Vertices: 36')`)
await c.sleep(800)
await c.shot(S + 'w1-fit-direction.png')
await c.key(' ', 'Space', 0, 32) // pause so frames are comparable
await c.sleep(200)

for (const mode of ['orbit', 'traverse']) {
  if (mode === 'traverse') {
    await c.evalJs(`document.getElementById('ctrl-traverse').click()`)
    await c.sleep(300)
    check('traverse mode active', (await c.evalJs(`document.getElementById('nav-mode-status').textContent`)).startsWith('Traverse'))
  }
  await c.key('1', 'Digit1', 0, 49)
  await c.sleep(200)
  const plain = await grab()
  await c.key('2', 'Digit2', 0, 50)
  await c.sleep(300)
  const withGizmo = await grab()
  const arrow = redArrow(withGizmo)
  check(`[${mode}] Move gizmo is drawn`, arrow !== null && diff(plain, withGizmo) > 200, arrow ? `red px ${arrow.count} at ${arrow.mid.x.toFixed(0)},${arrow.mid.y.toFixed(0)}` : 'no red arrow found')
  if (!arrow) continue

  // Drag the X arrow.
  await c.drag(arrow.mid.x, arrow.mid.y, arrow.mid.x + 110, arrow.mid.y - 10, { steps: 14 })
  await c.sleep(250)
  const moved = await grab()
  check(`[${mode}] dragging the gizmo moves the object`, diff(withGizmo, moved) > 1500, `changed px ${diff(withGizmo, moved)}`)
  if (mode === 'orbit') await c.shot(S + 'w2-moved.png')

  // Reset the transform: the frame must match the pre-drag frame exactly → the camera never moved.
  await c.evalJs(`document.getElementById('tool-reset-transform').click()`)
  await c.sleep(250)
  const restored = await grab()
  check(`[${mode}] the gizmo drag did not move the camera`, diff(withGizmo, restored) < 60, `residual px ${diff(withGizmo, restored)}`)

  // A drag on empty space still navigates.
  const cv = await rect('#canvas')
  await c.drag(cv.x + 120, cv.y + 300, cv.x + 240, cv.y + 340, { steps: 10 })
  await c.sleep(500)
  const navigated = await grab()
  check(`[${mode}] dragging empty space still moves the camera`, diff(restored, navigated) > 1500, `changed px ${diff(restored, navigated)}`)
}

// rotate + scale gizmos render
await c.evalJs(`document.getElementById('ctrl-traverse').click()`)
await c.sleep(200)
await c.key('f', 'KeyF', 0, 70)
await c.sleep(300)
await c.key('3', 'Digit3', 0, 51)
await c.sleep(300)
await park()
await c.shot(S + 'w3-rotate.png')
await c.key('4', 'Digit4', 0, 52)
await c.sleep(300)
await park()
await c.shot(S + 'w4-scale.png')

console.log('console errors:', JSON.stringify(c.errors))
const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
c.close()
process.exit(failed.length ? 1 : 0)
