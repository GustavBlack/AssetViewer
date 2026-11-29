// QA (0.6.0): SpaceMouse capture in the built app.
//
//   npx vite build
//   node scripts/qa/checkSpaceMouse.mjs [profileDir]
//
// Cap motion is fed into the controller as HID reports (the same call the
// device's own listener makes), so this runs with or without hardware; when a
// real SpaceMouse is plugged in, enumeration and opening through WebHID are
// checked too. Do not touch the device while it runs.
//
// What it cannot show is how the real cap feels, or what the 3DxWare driver
// adds on top — that needs a person at the device (see the changelog).
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { connect } from './cdpDriver.mjs'
import { launch } from './launch.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const profile = process.argv[2] ?? join(tmpdir(), 'assetviewer-qa-spacemouse')
const port = 9346
const asset = join(root, 'test-assets', 'fixtures', 'textured-cube.glb')
rmSync(profile, { recursive: true, force: true })
mkdirSync(profile, { recursive: true })

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`)
}

function readSettings() {
  const data = join(profile, 'data')
  for (const dir of readdirSync(data)) {
    const file = join(data, dir, 'settings.json')
    if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'))
  }
  return null
}

async function start() {
  const app = await launch({ profile, port, args: ['--qa', asset] })
  const cdp = await connect(port)
  // HID input is ignored while the window is not focused; a QA window may not be.
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await cdp.waitFor(`document.getElementById('status-model-info').textContent.includes('Triangles')`, 60000)
  await cdp.sleep(1200)
  return { app, cdp }
}

let { app, cdp } = await start()
const js = (body) => cdp.evalJs(`(async () => { const v = window.__assetViewer.viewer; const sm = v.spaceMouse; ${body} })()`)

const POSE = `(() => { const v = window.__assetViewer.viewer; const p = v.camera.position; const d = v.camera.getWorldDirection(new p.constructor()); return [p.x, p.y, p.z, d.x, d.y, d.z] })()`
const pose = () => cdp.evalJs(POSE)
const same = (a, b, eps = 1e-6) => a.every((n, i) => Math.abs(n - b[i]) <= eps)
const hud = () => cdp.evalJs(`(() => { const h = document.getElementById('spacemouse-hud'); return { capture: h.dataset.capture, visible: h.classList.contains('visible'), text: h.textContent, opacity: getComputedStyle(h).opacity } })()`)
const mode = () => js(`return { base: v.getNavigationMode(), active: v.navigation.activeName, capturing: v.isSpaceMouseCapturing(), status: document.getElementById('nav-mode-status').textContent }`)

/** Hold a deflection: one report every 16 ms, like the device. Axes in device counts. */
const hold = (axes) => js(`
  clearInterval(window.__smFeed)
  const send = () => sm.feed(1, new DataView(new Int16Array(${JSON.stringify(axes)}).buffer), performance.now())
  send()
  window.__smFeed = setInterval(send, 16)
`)
/** Let go: the device sends one all-zero report and goes quiet. */
const letGo = () => js(`
  clearInterval(window.__smFeed)
  sm.feed(1, new DataView(new Int16Array(6).buffer), performance.now())
`)

// ---- device -----------------------------------------------------------------
// Opening a real device takes a moment after the page has loaded.
for (let i = 0; i < 20 && !(await js(`return sm.deviceName`)); i++) await cdp.sleep(150)
const device = await js(`return { enabled: sm.enabled, name: sm.deviceName, hid: (await navigator.hid.getDevices()).map((d) => d.productName + ' ' + d.vendorId.toString(16) + ':' + d.productId.toString(16)) }`)
check('SpaceMouse navigation is on by default', device.enabled === true)
console.log(`      WebHID sees: ${device.hid.length ? device.hid.join(', ') : '(no 3Dconnexion device)'}`)
if (device.name) {
  check('a plugged-in SpaceMouse is enumerated and opened with no prompt', device.hid.length >= 1, device.name)
} else {
  console.log('      no hardware: using the virtual device for the rest')
  await js(`sm.attachVirtualDevice()`)
}
check('only 3Dconnexion devices are visible to the page', device.hid.every((d) => /256f:|046d:c6/.test(d)), device.hid.join(', '))
let h = await hud()
check('HUD idle: data-capture="false", not shown', h.capture === 'false' && !h.visible && h.opacity === '0', JSON.stringify(h))
check('HUD reads "Space Mouse"', h.text === 'Space Mouse')

// ---- A. Orbit-capture -------------------------------------------------------
const before = await pose()
await hold([0, 0, 0, 0, 0, 220]) // twist
await cdp.sleep(350)
h = await hud()
let m = await mode()
check('Orbit: deflecting captures — HUD shown', h.capture === 'true' && h.visible, JSON.stringify(h))
check('Orbit: the SpaceMouse mode is active, the UI still says Orbit', m.active === 'spacemouse' && m.base === 'orbit' && m.capturing && m.status === 'Orbit', JSON.stringify(m))
const during = await pose()
check('Orbit: the camera turns about the pivot', !same(before, during, 1e-3))
await letGo()
await cdp.sleep(330) // eased out, still inside the rest time
const settled = await pose()
h = await hud()
check('Orbit: still captured while the cap has only just come to rest', h.capture === 'true')
await cdp.sleep(500)
h = await hud()
m = await mode()
check('Orbit: released after the rest time — HUD hidden', h.capture === 'false' && !h.visible, JSON.stringify(h))
check('Orbit: Orbit has the camera again', m.active === 'orbit' && !m.capturing)
check('Orbit: no jump on release (position and direction)', same(settled, await pose()), `${settled.map((n) => n.toFixed(5))} → ${(await pose()).map((n) => n.toFixed(5))}`)
await cdp.sleep(300)
check('Orbit: steady afterwards', same(settled, await pose()))

// ---- B. the mouse takes the camera back --------------------------------------
const rect = await cdp.evalJs(`(() => { const r = document.getElementById('canvas').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] })()`)
const [cx, cy] = rect
await hold([150, 0, 0, 0, 0, 0]) // push right: pan
await cdp.sleep(300)
check('takeover: captured before the press', (await hud()).capture === 'true')
// Record the camera every frame across the press: the cap is still panning
// when the mouse goes down, so "no jump" means the frame the capture ends on
// moves no further than the frames before it, and does not turn.
await js(`
  window.__smFrames = []
  const record = () => {
    const p = v.camera.position
    const d = v.camera.getWorldDirection(new p.constructor())
    window.__smFrames.push([p.x, p.y, p.z, d.x, d.y, d.z, v.isSpaceMouseCapturing() ? 1 : 0])
    if (window.__smFrames.length < 400) requestAnimationFrame(record)
  }
  requestAnimationFrame(record)
`)
await cdp.sleep(150)
await cdp.mouse('mouseMoved', cx, cy)
await cdp.mouse('mousePressed', cx, cy, { button: 'left', buttons: 1, clickCount: 1 })
m = await mode()
h = await hud()
check('takeover: a press in the viewport ends the capture at once', m.active === 'orbit' && h.capture === 'false', JSON.stringify(m))
await cdp.sleep(150)
const atPress = await pose()
const framesLog = await cdp.evalJs(`(() => { const f = window.__smFrames; window.__smFrames = new Array(400); return f })()`)
const endIndex = framesLog.findIndex((f, i) => i > 0 && framesLog[i - 1][6] === 1 && f[6] === 0)
const step = (i) => Math.hypot(framesLog[i][0] - framesLog[i - 1][0], framesLog[i][1] - framesLog[i - 1][1], framesLog[i][2] - framesLog[i - 1][2])
const turn = (i) => Math.hypot(framesLog[i][3] - framesLog[i - 1][3], framesLog[i][4] - framesLog[i - 1][4], framesLog[i][5] - framesLog[i - 1][5])
const typical = endIndex > 6 ? Math.max(...[1, 2, 3, 4, 5].map((k) => step(endIndex - k))) : 0
check('takeover: no jump on the frame the capture ends',
  endIndex > 6 && step(endIndex) <= typical * 1.5 + 1e-9 && turn(endIndex) < 1e-9,
  endIndex > 6 ? `moved ${step(endIndex).toExponential(2)} (frames before: up to ${typical.toExponential(2)}), turned ${turn(endIndex).toExponential(2)}` : 'the end of the capture was not recorded')
check('takeover: steady while the button is held still', endIndex > 0 && step(framesLog.length - 1) < 1e-9 && same(atPress, await pose()))
for (let i = 1; i <= 8; i++) {
  await cdp.mouse('mouseMoved', cx + i * 12, cy + i * 4, { button: 'left', buttons: 1 })
  await cdp.sleep(16)
}
check('takeover: the same press drags Orbit', !same(atPress, await pose(), 1e-3))
await cdp.mouse('mouseReleased', cx + 96, cy + 32, { button: 'left', buttons: 0, clickCount: 1 })
await cdp.sleep(400)
check('takeover: a cap still deflected does not grab the camera back', (await hud()).capture === 'false')
await letGo()
await cdp.sleep(500)
await hold([150, 0, 0, 0, 0, 0])
await cdp.sleep(250)
check('takeover: after resting, the cap captures again', (await hud()).capture === 'true')
await letGo()
await cdp.sleep(900)

// ---- C. Fly-capture (from Traverse) ------------------------------------------
await cdp.evalJs(`document.getElementById('ctrl-traverse').click()`)
m = await mode()
check('Traverse selected', m.base === 'traverse' && m.active === 'traverse')
const flyStart = await pose()
await hold([0, -250, 0, 0, 0, 0]) // push away: fly forward
await cdp.sleep(450)
m = await mode()
h = await hud()
check('Traverse: deflecting captures; the UI still says Traverse', m.active === 'spacemouse' && m.base === 'traverse' && h.capture === 'true' && m.status === 'Traverse (UE)', JSON.stringify(m))
const flying = await pose()
const moved = [flying[0] - flyStart[0], flying[1] - flyStart[1], flying[2] - flyStart[2]]
const along = moved[0] * flyStart[3] + moved[1] * flyStart[4] + moved[2] * flyStart[5]
check('Traverse: pushing away flies forward along the view', along > 0.01 && Math.abs(Math.hypot(...moved) - along) < 1e-3, `moved ${Math.hypot(...moved).toFixed(4)}, along view ${along.toFixed(4)}`)
check('Traverse: the view direction is unchanged by a straight push', same(flyStart.slice(3), flying.slice(3), 1e-6))
await letGo()
await cdp.sleep(1400) // coast to rest, then the rest time
const flyEnd = await pose()
m = await mode()
check('Traverse: released back to Traverse', m.active === 'traverse' && !m.capturing && (await hud()).capture === 'false', JSON.stringify(m))
await cdp.sleep(300)
check('Traverse: no jump and steady after release', same(flyEnd, await pose()))
await hold([0, 0, 0, 0, 0, -200])
await cdp.sleep(300)
await cdp.evalJs(`document.getElementById('ctrl-traverse').click()`) // explicit switch during capture
m = await mode()
check('an explicit mode switch during a capture ends it and switches', m.active === 'orbit' && m.base === 'orbit' && !m.capturing && (await hud()).capture === 'false', JSON.stringify(m))
await letGo()
await cdp.sleep(700)

// ---- D. wheel guard -----------------------------------------------------------
const distance = () => js(`return v.camera.position.distanceTo(v.controls.target)`)
await cdp.mouse('mouseMoved', cx, cy)
const d0 = await distance()
await hold([0, 0, 0, 14, 0, 0]) // a tilt inside the deadzone: no capture, but the driver would emulate a wheel
await cdp.sleep(120)
await cdp.wheel(cx, cy, -300)
await cdp.sleep(250)
check('wheel guard: a wheel event while the cap is off rest does nothing', Math.abs((await distance()) - d0) < 1e-9 && (await hud()).capture === 'false')
await letGo()
await cdp.sleep(600)
await cdp.wheel(cx, cy, -300)
await cdp.sleep(400)
check('wheel guard: a real wheel works once the cap has rested', Math.abs((await distance()) - d0) > 1e-3)

// ---- E. the setting ----------------------------------------------------------
await cdp.evalJs(`document.getElementById('status-settings').click()`)
const statusOn = await cdp.evalJs(`document.getElementById('nav-spacemouse-status').textContent`)
check('Settings shows the device', /Connected: |No SpaceMouse connected/.test(statusOn), statusOn)

// ---- E1. sensitivity (with the Settings window open) --------------------------
const sliders = () => cdp.evalJs(`[...document.querySelectorAll('#nav-spacemouse-tuning input[data-tuning]')].map((i) => ({ name: i.dataset.tuning, value: Number(i.value), text: document.getElementById(i.id + '-val').textContent, disabled: i.disabled }))`)
/** Move a slider the way a drag does: input events, then change on release. */
const slide = (id, value) => cdp.evalJs(`(() => { const s = document.getElementById(${JSON.stringify(id)}); s.value = ${JSON.stringify(String(value))}; s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); return s.value })()`)
const tuning = () => js(`return sm.getTuning()`)
/** Turn rate about the vertical axis, rad/s, over 400 ms of a held twist. */
const turnRate = () => js(`
  const yaw = () => { const d = v.camera.getWorldDirection(new v.camera.position.constructor()); return Math.atan2(-d.x, -d.z) }
  const a = yaw(); const t0 = performance.now()
  await new Promise((r) => setTimeout(r, 400))
  let delta = yaw() - a
  while (delta > Math.PI) delta -= 2 * Math.PI
  while (delta < -Math.PI) delta += 2 * Math.PI
  return Math.abs(delta) / ((performance.now() - t0) / 1000)
`)
let s = await sliders()
check('sensitivity: seven sliders, at their defaults',
  s.length === 7 && s.every((x) => !x.disabled) &&
  s.filter((x) => x.name !== 'curve').every((x) => x.value === 0 && x.text === '1.00×') &&
  s.find((x) => x.name === 'curve').text === '1.50', JSON.stringify(s))

await hold([0, 0, 0, 0, 0, 245]) // twist held at full travel
await cdp.sleep(400)
check('sensitivity: the cap drives the camera while the Settings window is open', (await hud()).capture === 'true')
const rate1 = await turnRate()
check('sensitivity: full travel turns at the configured rate (1.6 rad/s)', Math.abs(rate1 - 1.6) < 0.25, rate1.toFixed(3))
await slide('nav-sm-speed', 0.3) // log10: ×2, moved while the cap is held
let t = await tuning()
const rate2 = await turnRate()
check('sensitivity: Speed ×2 is in effect at once and doubles the turn rate', t.speed === 2 && Math.abs(rate2 / rate1 - 2) < 0.3, `${rate1.toFixed(3)} → ${rate2.toFixed(3)} rad/s`)
check('sensitivity: Speed is written through', readSettings().spaceMouseSpeed === 2, String(readSettings().spaceMouseSpeed))
await slide('nav-sm-turn', -0.3) // Twist ×0.5
t = await tuning()
const rate3 = await turnRate()
check('sensitivity: Twist ×0.5 halves it again', t.turn === 0.5 && Math.abs(rate3 / rate1 - 1) < 0.2, `${rate3.toFixed(3)} rad/s`)
await slide('nav-sm-up', 0.5)
await slide('nav-sm-curve', 2)
const stored = readSettings()
check('sensitivity: every slider is stored under its own key',
  stored.spaceMouseSpeedTurn === 0.5 && stored.spaceMouseSpeedUp === 3.16 && stored.spaceMouseCurve === 2,
  JSON.stringify({ turn: stored.spaceMouseSpeedTurn, up: stored.spaceMouseSpeedUp, curve: stored.spaceMouseCurve }))
await cdp.evalJs(`document.getElementById('nav-sm-speed').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`)
s = await sliders()
check('sensitivity: a double-click puts a slider back', (await tuning()).speed === 1 && readSettings().spaceMouseSpeed === 1 && s.find((x) => x.name === 'speed').text === '1.00×')
await letGo()
await cdp.sleep(700)
await cdp.evalJs(`document.getElementById('nav-reset').click()`)
t = await tuning()
s = await sliders()
check('sensitivity: Reset navigation settings restores all seven',
  t.speed === 1 && t.curve === 1.5 && t.right === 1 && t.up === 1 && t.forward === 1 && t.turn === 1 && t.tilt === 1 &&
  readSettings().spaceMouseSpeedUp === 1 && s.find((x) => x.name === 'up').text === '1.00×', JSON.stringify(t))
// Left changed for the relaunch below.
await slide('nav-sm-speed', 0.4)
await slide('nav-sm-curve', 2.25)

await cdp.evalJs(`document.getElementById('nav-spacemouse-enabled').click()`)
await cdp.sleep(400)
check('setting off: the sensitivity sliders are disabled', (await sliders()).every((x) => x.disabled))
const off = await js(`return { enabled: sm.enabled, name: sm.deviceName, hid: (await navigator.hid.getDevices()).length, status: document.getElementById('nav-spacemouse-status').textContent }`)
check('setting off: controller disabled, device closed', off.enabled === false && off.name === null, JSON.stringify(off))
check('setting off: the page can see no HID device at all (main refuses)', off.hid === 0)
check('setting off: written through', readSettings().spaceMouseEnabled === false)
await js(`sm.feed(1, new DataView(new Int16Array([300, 0, 0, 0, 0, 0]).buffer), performance.now())`)
await cdp.sleep(250)
check('setting off: cap input does nothing', (await hud()).capture === 'false')
await cdp.evalJs(`document.getElementById('settings-close').click()`)
check('no renderer errors', cdp.errors.length === 0, cdp.errors.join(' | '))
await app.kill()

// ---- F. off survives a relaunch: nothing is opened ----------------------------
;({ app, cdp } = await start())
const relaunched = await cdp.evalJs(`(async () => { const sm = window.__assetViewer.viewer.spaceMouse; return { enabled: sm.enabled, name: sm.deviceName, hid: (await navigator.hid.getDevices()).length } })()`)
check('relaunch with the setting off: no HID device is enumerated or opened', relaunched.enabled === false && relaunched.name === null && relaunched.hid === 0, JSON.stringify(relaunched))
const restored = await cdp.evalJs(`window.__assetViewer.viewer.spaceMouse.getTuning()`)
check('relaunch: the sensitivity is restored', restored.speed === 2.51 && restored.curve === 2.25 && restored.up === 1, JSON.stringify(restored))
await app.kill()

const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} passed`)
process.exit(failed.length === 0 ? 0 : 1)
