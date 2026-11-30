// QA (0.5.0): import → outliner → select → scrub → Ctrl+slide → zoom →
// normalization → remove → static asset, on the running app.
//
//   npx electron . --remote-debugging-port=9334 test-assets/fixtures/anim-cube-f0.fbx
//   node scripts/qa/checkAnimationUi.mjs [port]
//
// Screenshots land in test-assets/out/.
import { connect } from './cdpDriver.mjs'
const S = new URL('../../test-assets/out/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const F = new URL('../../test-assets/fixtures/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const c = await connect(Number(process.argv[2] ?? 9334))
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok })
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail ? '  — ' + detail : ''))
}
const ui = async () =>
  JSON.parse(
    await c.evalJs(`JSON.stringify({
      title: document.getElementById('titlebar-filename').textContent,
      status: document.getElementById('status-model-info').textContent,
      timelineHidden: document.getElementById('timeline').hidden,
      outlinerHidden: document.getElementById('panel-outliner').hidden,
      outlinerCollapsed: document.getElementById('panel-outliner').classList.contains('collapsed'),
      rows: [...document.querySelectorAll('.outliner-row')].map(r => r.querySelector('.outliner-name').textContent + (r.classList.contains('selected') ? '*' : '') + (r.querySelector('.outliner-anim') ? '~' : '')),
      frame: Number(document.getElementById('timeline-frame').textContent),
      range: document.getElementById('timeline-range').textContent,
      playing: document.getElementById('timeline-play').classList.contains('playing'),
      loop: document.getElementById('timeline-loop').classList.contains('active'),
      tools: [...document.querySelectorAll('.tool-btn[data-tool]')].map(b => b.dataset.tool + (b.classList.contains('active') ? '*' : '') + (b.disabled ? '(off)' : '')).join(' '),
      resetHidden: document.getElementById('tool-reset-transform').hidden,
      toast: document.getElementById('gamepad-toast').hidden ? '' : document.getElementById('gamepad-toast').textContent,
      hint: document.getElementById('export-hint').textContent,
      track: (() => { const r = document.getElementById('timeline-track').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } })(),
      canvas: (() => { const r = document.getElementById('canvas').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } })(),
    })`)
  )
const ready = (text) => c.waitFor(`(document.getElementById('status-model-info')?.textContent ?? '').includes(${JSON.stringify(text)}) && document.getElementById('status-text').textContent === 'Ready'`)
const click = (sel) => c.evalJs(`document.querySelector(${JSON.stringify(sel)}).click()`)
/** Hash of the 3D canvas pixels (drawing buffer is not preserved, so go through a screenshot clip). */
const viewHash = async () => {
  const u = await ui()
  const r = await c.send('Page.captureScreenshot', { format: 'png', clip: { x: u.canvas.x + 60, y: u.canvas.y + 90, width: u.canvas.w - 120, height: u.canvas.h - 200, scale: 0.25 } })
  let h = 0
  for (let i = 0; i < r.data.length; i++) h = (h * 31 + r.data.charCodeAt(i)) | 0
  return h
}

// ---- 1. single animated FBX --------------------------------------------------------
await ready('Vertices: 36')
// The startup cube also has 36 vertices; wait for the fixture itself.
await c.waitFor(`document.getElementById('titlebar-filename').textContent === 'anim-cube-f0.fbx'`)
await c.sleep(600)
let u = await ui()
check('single FBX: timeline visible, outliner visible', !u.timelineHidden && !u.outlinerHidden, u.range)
check('single FBX: plays on load, loop on', u.playing && u.loop)
const f0 = u.frame
await c.sleep(500)
check('single FBX: frame readout advances', (await ui()).frame !== f0)
await c.shot(S + 'v1-single-fbx.png')

// pause with Space, scrub with a plain drag, no selection
await c.key(' ', 'Space', 0, 32)
await c.sleep(150)
u = await ui()
check('Space pauses playback', !u.playing)
const ty = u.track.y + u.track.h / 2
const h1 = await viewHash()
await c.drag(u.track.x + u.track.w * 0.2, ty, u.track.x + u.track.w * 0.75, ty)
await c.sleep(200)
const u2 = await ui()
const h2 = await viewHash()
check('plain drag scrubs the playhead', u2.frame !== u.frame && u2.frame > 30, `frame ${u.frame} → ${u2.frame}`)
check('scrubbing changes the rendered pose', h1 !== h2)

// loop toggle
await click('#timeline-loop')
check('loop toggle turns off', !(await ui()).loop)
await click('#timeline-play')
await c.sleep(2600)
u = await ui()
check('loop off: playback stops on the last frame', !u.playing && u.frame === 48, `frame ${u.frame}`)
await click('#timeline-loop')
await click('#timeline-play')
await c.sleep(2600)
u = await ui()
check('loop on: playback keeps running past the end', u.playing)
await click('#timeline-play')

// transform a single object (implicit target)
await c.key('2', 'Digit2', 0, 50)
await c.sleep(200)
u = await ui()
check('single object: Move tool active with reset shown', u.tools.includes('translate*') && !u.resetHidden, u.tools)
await c.shot(S + 'v2-single-move-gizmo.png')

// ---- 2. add an animated GLB through the add-to-scene drop band ---------------------
const dropInfo = await c.drop([F + 'anim-ball-f0.glb'], { addZone: true })
await ready('2 objects')
await c.sleep(500)
u = await ui()
check('add band visible + hot while dragging over it', dropInfo.includes('"zoneVisible":true') && dropInfo.includes('"hot":true'), dropInfo)
check('two objects: outliner opens automatically', !u.outlinerHidden && !u.outlinerCollapsed && u.rows.length === 2, u.rows.join(' | '))
check('two objects: title and status reflect the scene', u.title.includes('+1') && u.status.startsWith('2 objects'), `${u.title} / ${u.status}`)
check('both rows flagged as animated', u.rows.every((r) => r.endsWith('~')))
check('no zone while nothing is selected (multi → no implicit target)', u.resetHidden, u.tools)
await c.shot(S + 'v3-two-objects-no-selection.png')

// scrubbing with no selection still drives the whole scene
const h3 = await viewHash()
await c.drag(u.track.x + u.track.w * 0.7, ty, u.track.x + u.track.w * 0.3, ty)
await c.sleep(200)
check('global scrub with no selection changes the scene', (await viewHash()) !== h3)

// select the GLB in the outliner → zone appears
await c.evalJs(`document.querySelectorAll('.outliner-row')[1].click()`)
await c.sleep(250)
u = await ui()
check('outliner click selects the object', u.rows[1].includes('*'), u.rows.join(' | '))
check('selected object becomes the transform target', !u.resetHidden)
await c.shot(S + 'v4-selected-zone.png')

// Ctrl+drag the zone → slides only that object
const beforeRange = u.range
const zx = u.track.x + u.track.w * 0.3
await c.drag(zx, ty, zx + u.track.w * 0.25, ty, { modifiers: 2 })
await c.sleep(250)
u = await ui()
check('Ctrl+drag on the zone slides the animation (range grows)', u.range !== beforeRange, `${beforeRange} → ${u.range}`)
await c.shot(S + 'v5-slid-zone.png')

// plain drag over the zone still scrubs (does not slide)
const rangeAfterSlide = u.range
const fr = u.frame
await c.drag(zx, ty, zx + 120, ty)
await c.sleep(200)
u = await ui()
check('plain drag over the zone scrubs, never slides', u.range === rangeAfterSlide && u.frame !== fr)

// wheel zoom anchored at cursor: zoom out, slide further
await c.wheel(u.track.x + u.track.w * 0.5, ty, 240)
await c.wheel(u.track.x + u.track.w * 0.5, ty, 240)
await c.wheel(u.track.x + u.track.w * 0.5, ty, 240)
await c.sleep(200)
await c.shot(S + 'v6-zoomed-out.png')

// deselect → zone gone
await c.key('Escape', 'Escape', 0, 27)
await c.sleep(200)
u = await ui()
check('Escape clears the selection', u.rows.every((r) => !r.includes('*')), u.rows.join(' | '))
await c.shot(S + 'v7-deselected.png')

// transform the FBX individually
await c.evalJs(`document.querySelectorAll('.outliner-row')[0].click()`)
await c.key('3', 'Digit3', 0, 51)
await c.sleep(250)
u = await ui()
check('Rotate tool on the selected FBX', u.tools.includes('rotate*') && u.rows[0].includes('*'))
await c.shot(S + 'v8-rotate-selected.png')

// ---- 3. normalization: add the frame-1001 FBX and the frame-8000 GLB --------------
await c.drop([F + 'anim-cone-f1001.fbx', F + 'anim-torus-f8000.glb'], { addZone: true })
await ready('4 objects')
await c.sleep(500)
u = await ui()
check('four objects listed', u.rows.length === 4, u.rows.join(' | '))
check('starts 0/1001/8000 are rebased to the earliest start', u.range.includes('rebased') && u.range.startsWith('0–'), u.range)
await c.key('1', 'Digit1', 0, 49)
await c.key('f', 'KeyF', 0, 70)
await c.sleep(400)
await c.shot(S + 'v9-four-objects-rebased.png')

// remove objects down to one → outliner stays visible (0.6.0: any non-empty scene)
for (let i = 0; i < 3; i++) {
  await c.evalJs(`document.querySelector('.outliner-row:last-child .outliner-remove').click()`)
  await c.sleep(250)
}
u = await ui()
check('back to one object: outliner visible, timeline still shown', !u.outlinerHidden && !u.timelineHidden, u.status)

// ---- 4. non-animated single asset: no timeline, outliner still visible ------------
await c.drop([F + 'cube.obj'])
await ready('OBJ')
await c.sleep(500)
u = await ui()
check('static asset: no timeline, outliner visible', u.timelineHidden && !u.outlinerHidden, u.status)
check('static asset: plain title', !u.title.includes('+'), u.title)
await c.shot(S + 'v10-static-obj.png')

// ---- 5. animated asset again, then Ctrl+W closes everything ------------------------
await c.drop([F + 'anim-two-actions.glb'])
await ready('GLB')
await c.sleep(500)
u = await ui()
check('GLB with two clips: one bundled block on the timeline', !u.timelineHidden && u.range.startsWith('0–48'), u.range)
await c.key('w', 'KeyW', 2, 87)
await c.sleep(400)
u = await ui()
const emptyShown = await c.evalJs(`!document.getElementById('empty-state').classList.contains('hidden')`)
check('Ctrl+W: scene closed, timeline and outliner gone', emptyShown && u.timelineHidden && u.outlinerHidden)
check('empty scene: transform tools disabled, Select active', u.tools === 'select* translate(off) rotate(off) scale(off)', u.tools)

console.log('console errors:', JSON.stringify(c.errors))
const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
c.close()
process.exit(failed.length ? 1 : 0)
