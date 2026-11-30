// QA (0.5.1): the Settings window — tabs, keyboard, focus, the shortcut guard,
// the navigation switches and the file-association list.
//
//   npx electron . --remote-debugging-port=9334 --disable-features=CalculateNativeWinOcclusion
//   node scripts/qa/checkSettings.mjs [port]
//
// It never presses "Add selected" (that writes file associations to the
// registry) and never presses "Copy" (that overwrites the clipboard). It does
// flip the gamepad switches, and puts them back as it found them.
// Synthetic input only: the real-keyboard pass in the plan still applies.
import { connect } from './cdpDriver.mjs'

const c = await connect(Number(process.argv[2] ?? 9334))
await c.sleep(1500)
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok })
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail ? '  — ' + detail : ''))
}
const js = (expr) => c.evalJs(`(() => { ${expr} })()`)
const active = () => js(`const el = document.activeElement; return el ? (el.id || el.className || el.tagName) : ''`)
const isOpen = () => js(`return !document.getElementById('settings-overlay').hidden`)
const selectedTab = () => js(`return document.querySelector('.settings-tab[aria-selected="true"]')?.id`)
const stored = () => js(`return localStorage.getItem('assetviewer.settings.v1')`)
const openFromGear = async () => {
  await js(`const g = document.getElementById('status-settings'); g.focus(); g.click()`)
  await c.sleep(250)
}
const aria = (id) => js(`return document.getElementById(${JSON.stringify(id)}).getAttribute('aria-checked')`)
const text = (id) => js(`return document.getElementById(${JSON.stringify(id)}).textContent.trim()`)
const click = (id) => js(`document.getElementById(${JSON.stringify(id)}).click()`)

for (const size of [{ width: 1400, height: 939 }, { width: 900, height: 600 }]) {
  await c.send('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 1, mobile: false })
  await c.evalJs(`window.dispatchEvent(new Event('resize'))`)
  await c.sleep(300)
  await openFromGear()
  const box = JSON.parse(await js(`const m = document.querySelector('.settings-modal'); const r = m.getBoundingClientRect();
    return JSON.stringify({ w: Math.round(r.width), top: r.top, bottom: r.bottom, vw: innerWidth, vh: innerHeight, scrollX: m.scrollWidth > m.clientWidth })`))
  check(`${size.width}x${size.height}: window is 460 px wide and inside the viewport`, box.w === 460 && box.top >= 0 && box.bottom <= box.vh && !box.scrollX, JSON.stringify(box))
  await c.key('Escape', 'Escape', 0, 27)
  await c.sleep(150)
}
await c.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 600, deviceScaleFactor: 1, mobile: false })
await c.evalJs(`window.dispatchEvent(new Event('resize'))`)

// --- Dialog, tabs, keyboard ---
await openFromGear()
check('gear opens the window as a modal dialog', (await isOpen()) && (await js(`const m = document.querySelector('.settings-modal'); return m.getAttribute('role') === 'dialog' && m.getAttribute('aria-modal') === 'true' && !!document.getElementById(m.getAttribute('aria-labelledby'))`)))
check('it opens on Navigation with focus on that tab', (await selectedTab()) === 'settings-tab-nav' && (await active()) === 'settings-tab-nav', await active())
await c.key('ArrowRight', 'ArrowRight', 0, 39)
check('Right arrow moves to Viewer', (await selectedTab()) === 'settings-tab-viewer' && (await active()) === 'settings-tab-viewer')
await c.key('ArrowRight', 'ArrowRight', 0, 39)
check('Right arrow moves to File associations', (await selectedTab()) === 'settings-tab-assoc' && (await active()) === 'settings-tab-assoc')
await c.key('End', 'End', 0, 35)
check('End moves to About', (await selectedTab()) === 'settings-tab-about')
await c.key('ArrowRight', 'ArrowRight', 0, 39)
check('Right arrow wraps to Navigation', (await selectedTab()) === 'settings-tab-nav')
check('one section is visible at a time', (await js(`return [...document.querySelectorAll('.settings-pane')].filter(p => !p.hidden).map(p => p.id).join(',')`)) === 'settings-pane-nav')

// --- Viewport shortcuts are off behind the window ---
const before = await js(`return ['vis-grid','vis-wireframe','vis-axes'].map(id => document.getElementById(id).checked).join(',')`)
for (const [k, code, vk] of [['g', 'KeyG', 71], ['w', 'KeyW', 87], ['a', 'KeyA', 65], ['2', 'Digit2', 50]]) await c.key(k, code, 0, vk)
await c.sleep(150)
const after = await js(`return ['vis-grid','vis-wireframe','vis-axes'].map(id => document.getElementById(id).checked).join(',')`)
check('G / W / A / 2 do nothing while the window is open', before === after && (await isOpen()), `${before} -> ${after}`)

// --- Focus trap ---
await js(`document.getElementById('settings-close').focus()`)
await c.key('Tab', 'Tab', 0, 9)
check('Tab from the last control wraps to the first', (await active()) === 'settings-tab-nav', await active())
await c.key('Tab', 'Tab', 8, 9)
check('Shift+Tab from the first control wraps to the last', (await active()) === 'settings-close', await active())

// --- Navigation switches (restored afterwards) ---
const original = { stored: await stored(), enabled: await aria('nav-gamepad-enabled'), invert: await aria('nav-gamepad-invert-y') }
const invertDisabled = () => js(`return document.getElementById('nav-gamepad-invert-y').disabled`)
check('Invert look Y is disabled exactly when gamepad navigation is off', (await invertDisabled()) === (original.enabled !== 'true'))
const statusBefore = await text('nav-gamepad-status')
await click('nav-gamepad-enabled')
await c.sleep(200)
const flipped = await aria('nav-gamepad-enabled')
check('the gamepad switch flips, updates the note and the Invert switch', flipped !== original.enabled && (await text('nav-gamepad-status')) !== statusBefore && (await invertDisabled()) === (flipped !== 'true'), `${statusBefore} -> ${await text('nav-gamepad-status')}`)
check('the change is persisted', (await stored()) !== original.stored || original.stored === null)
if ((await aria('nav-gamepad-enabled')) !== 'true') await click('nav-gamepad-enabled')
await click('nav-gamepad-invert-y')
check('Invert look Y flips while gamepad navigation is on', (await aria('nav-gamepad-invert-y')) !== original.invert)
await click('nav-reset')
await c.sleep(200)
check('Reset turns both off and says so', (await aria('nav-gamepad-enabled')) === 'false' && (await aria('nav-gamepad-invert-y')) === 'false' && (await text('nav-gamepad-status')) === 'Gamepad navigation is off.' && (await invertDisabled()))
// Put the user's settings back exactly as they were.
if (original.enabled === 'true' || original.invert === 'true') {
  await click('nav-gamepad-enabled')
  if (original.invert === 'true') await click('nav-gamepad-invert-y')
  if (original.enabled !== 'true') await click('nav-gamepad-enabled')
}
await c.sleep(200)
check('navigation settings are back as found', (await aria('nav-gamepad-enabled')) === original.enabled && (await aria('nav-gamepad-invert-y')) === original.invert, `stored now ${await stored()}`)

// --- File associations (read-only: never applies) ---
await click('settings-tab-assoc')
await c.waitFor(`document.querySelectorAll('#assoc-list .assoc-row').length > 0 || document.querySelector('#assoc-list .settings-error, #assoc-list .settings-empty')`, 15000)
const assoc = JSON.parse(await js(`const rows = [...document.querySelectorAll('#assoc-list .assoc-row')];
  return JSON.stringify({ groups: [...document.querySelectorAll('.assoc-group-title')].map(g => g.textContent), rows: rows.length,
    states: rows.map(r => r.querySelector('.assoc-state').textContent),
    ownedOk: rows.filter(r => r.querySelector('.assoc-state').classList.contains('is-owned')).every(r => r.querySelector('input').checked && r.querySelector('input').disabled),
    othersUnchecked: rows.filter(r => !r.querySelector('.assoc-state').classList.contains('is-owned')).every(r => !r.querySelector('input').checked && !r.querySelector('input').disabled),
    chips: rows.every(r => r.querySelectorAll('.ext-chip').length > 0) })`))
check('families are grouped Mesh / Scene / CAD / Point cloud / Splat', assoc.groups.join('/') === 'Mesh/Scene/CAD/Point cloud/Splat', assoc.groups.join('/'))
check('all 20 families are listed with their extensions', assoc.rows === 20 && assoc.chips, `${assoc.rows} rows`)
check('owned rows are ticked and locked; the rest start unticked', assoc.ownedOk && assoc.othersUnchecked, [...new Set(assoc.states)].join(', '))
const applyDisabled = () => js(`return document.getElementById('assoc-apply').disabled`)
check('nothing pending: "Nothing to add." and the button is disabled', (await text('assoc-status')) === 'Nothing to add.' && (await applyDisabled()))
const pinned = JSON.parse(await js(`const list = document.getElementById('settings-pane-assoc'); list.scrollTop = list.scrollHeight;
  const bar = document.getElementById('assoc-actions').getBoundingClientRect(), m = document.querySelector('.settings-modal').getBoundingClientRect();
  return JSON.stringify({ scrolls: list.scrollHeight > list.clientHeight, barInside: bar.bottom <= m.bottom && bar.top >= m.top, scrolled: list.scrollTop > 0 })`))
check('the list scrolls while the summary and button stay in view', pinned.scrolls && pinned.barInside && pinned.scrolled, JSON.stringify(pinned))
const freeRows = await js(`return document.querySelectorAll('#assoc-list .assoc-row input:not(:disabled)').length`)
if (freeRows > 0) {
  await js(`document.querySelector('#assoc-list .assoc-row input:not(:disabled)').click()`)
  check('ticking one family enables the button and counts it', /^1 type to add\./.test(await text('assoc-status')) && !(await applyDisabled()), await text('assoc-status'))
  await click('assoc-clear')
  check('Clear empties the selection', (await text('assoc-status')) === 'Nothing to add.' && (await applyDisabled()))
  await click('assoc-select-all')
  const all = await text('assoc-status')
  check('Select all counts every family that is not owned', all.startsWith(`${freeRows} type`) && !(await applyDisabled()), all)
  const others = assoc.states.filter((s) => s === 'Other app').length
  if (others > 0) check('taking types from another app is called out', /will be taken from another app/.test(all) && (await js(`return document.getElementById('assoc-status').classList.contains('is-warn')`)), all)
  else check('no takeover warning when no type belongs to another app', !/another app/.test(all), all)
  await click('assoc-clear')
} else {
  console.log('SKIP  selection checks: every family is already owned on this machine')
}
// Re-apply owned: a toggle that queues the owned types; nothing is written until Add selected.
const owned = assoc.states.filter((s) => s === 'Owned').length
const reapplyDisabled = await js(`return document.getElementById('assoc-reapply').disabled`)
check('Re-apply owned is available exactly when a type is owned', reapplyDisabled === (owned === 0), `${owned} owned`)
if (owned > 0) {
  await click('assoc-reapply')
  check('Re-apply owned queues the owned types', new RegExp(`^${owned} type`).test(await text('assoc-status')) && /to re-apply to this copy\.$/.test(await text('assoc-status')) && !(await applyDisabled()), await text('assoc-status'))
  await click('assoc-clear')
}
check('the selection is left empty', (await text('assoc-status')) === 'Nothing to add.')

// --- About ---
await click('settings-tab-about')
await c.sleep(400)
check('About shows the version and the executable path', /^\d+\.\d+\.\d+/.test(await text('about-version')) && (await text('about-exe')).length > 3, `${await text('about-version')} | ${await text('about-mode')}`)

// --- Closing ---
await c.key('Escape', 'Escape', 0, 27)
await c.sleep(150)
check('Escape closes it and focus returns to the gear button', !(await isOpen()) && (await active()) === 'status-settings', await active())
await c.key('g', 'KeyG', 0, 71)
await c.sleep(100)
const gridNow = await js(`return document.getElementById('vis-grid').checked`)
await c.key('g', 'KeyG', 0, 71)
check('shortcuts work again once it is closed', String(gridNow) !== before.split(',')[0])
await openFromGear()
await c.mouse('mouseMoved', 8, 300)
await c.mouse('mousePressed', 8, 300, { button: 'left', buttons: 1, clickCount: 1 })
await c.mouse('mouseReleased', 8, 300, { button: 'left', buttons: 0, clickCount: 1 })
await c.sleep(150)
check('a click on the backdrop closes it', !(await isOpen()))
await openFromGear()
const inside = JSON.parse(await js(`const r = document.querySelector('.settings-modal').getBoundingClientRect(); return JSON.stringify({ x: r.left + r.width / 2, y: r.top + 20 })`))
await c.mouse('mousePressed', inside.x, inside.y, { button: 'left', buttons: 1, clickCount: 1 })
await c.mouse('mouseReleased', 8, 300, { button: 'left', buttons: 0, clickCount: 1 })
await c.sleep(150)
check('a press that starts inside and ends on the backdrop does not close it', await isOpen())
await click('settings-close')
check('Close closes it', !(await isOpen()))

await c.send('Emulation.clearDeviceMetricsOverride')
const failed = results.filter((r) => !r.ok).length
console.log('console errors:', JSON.stringify(c.errors))
console.log(`${results.length - failed}/${results.length} checks passed`)
c.close()
process.exit(failed || c.errors.length ? 1 : 0)
