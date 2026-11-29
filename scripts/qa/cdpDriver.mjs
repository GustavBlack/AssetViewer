// QA: minimal CDP driver for a running AssetViewer started with
// --remote-debugging-port. Synthetic input only — see plannedUpdates/0.4.1
// (Lessons) for why real-mouse checks still matter for viewport input.
import { readFileSync, writeFileSync } from 'node:fs'

export async function connect(port = 9334) {
  let target = null
  for (let i = 0; i < 60 && !target; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
      target = list.find((t) => t.type === 'page' && !t.url.startsWith('devtools://'))
    } catch {}
    if (!target) await new Promise((r) => setTimeout(r, 500))
  }
  if (!target) throw new Error('no page target')
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  let id = 0
  const pending = new Map()
  const errors = []
  /** CDP events by method name (0.6.0: the screencast in checkPreferences). */
  const eventHandlers = new Map()
  const on = (method, handler) => eventHandlers.set(method, handler)
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data)
    if (msg.method && eventHandlers.has(msg.method)) eventHandlers.get(msg.method)(msg.params)
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result)
    } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      errors.push((msg.params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 400))
    } else if (msg.method === 'Runtime.exceptionThrown') {
      errors.push('EXC: ' + (msg.params.exceptionDetails?.exception?.description ?? msg.params.exceptionDetails?.text ?? '').slice(0, 400))
    }
  }
  await new Promise((res, rej) => {
    ws.onopen = res
    ws.onerror = rej
  })
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const mid = ++id
      pending.set(mid, { resolve, reject })
      ws.send(JSON.stringify({ id: mid, method, params }))
    })
  await send('Runtime.enable')
  await send('Page.enable')
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const evalJs = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
    if (r.exceptionDetails) throw new Error('eval failed: ' + JSON.stringify(r.exceptionDetails).slice(0, 600))
    return r.result.value
  }
  const shot = async (file) => {
    const r = await send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(file, Buffer.from(r.data, 'base64'))
    return file
  }
  const mouse = (type, x, y, opts = {}) =>
    send('Input.dispatchMouseEvent', { type, x, y, button: 'none', buttons: 0, clickCount: 0, ...opts })
  const drag = async (x0, y0, x1, y1, { button = 'left', modifiers = 0, steps = 12 } = {}) => {
    const buttons = button === 'left' ? 1 : button === 'middle' ? 4 : 2
    await mouse('mouseMoved', x0, y0, { modifiers })
    await mouse('mousePressed', x0, y0, { button, buttons, clickCount: 1, modifiers })
    for (let i = 1; i <= steps; i++) {
      await mouse('mouseMoved', x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps, { button, buttons, modifiers })
      await sleep(16)
    }
    await mouse('mouseReleased', x1, y1, { button, buttons: 0, clickCount: 1, modifiers })
  }
  const wheel = (x, y, deltaY, modifiers = 0) =>
    send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY, modifiers })
  const key = async (key, code, modifiers = 0, keyCode = 0) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, modifiers, windowsVirtualKeyCode: keyCode, text: key.length === 1 ? key : undefined })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, modifiers, windowsVirtualKeyCode: keyCode })
  }
  /** Synthetic file drop (no disk path → in-memory load). addZone drops on the "add to scene" band. */
  const drop = async (paths, { addZone = false } = {}) => {
    const files = paths.map((p) => ({ name: p.split(/[\\/]/).pop(), b64: readFileSync(p).toString('base64') }))
    return evalJs(`(async () => {
      const files = ${JSON.stringify(files)}
      const dt = new DataTransfer()
      for (const f of files) dt.items.add(new File([Uint8Array.from(atob(f.b64), c => c.charCodeAt(0))], f.name))
      document.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }))
      await new Promise(r => setTimeout(r, 50))
      const zone = document.getElementById('drag-add-zone')
      const zr = zone.getBoundingClientRect()
      const zoneVisible = !zone.hidden && zr.width > 0
      let x = window.innerWidth / 2, y = window.innerHeight / 3
      if (${addZone}) { if (!zoneVisible) return 'ADD_ZONE_NOT_VISIBLE'; x = zr.left + zr.width / 2; y = zr.top + zr.height / 2 }
      document.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: x, clientY: y }))
      const hot = zone.classList.contains('hot')
      document.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: x, clientY: y }))
      return JSON.stringify({ zoneVisible, hot })
    })()`)
  }
  const waitFor = async (expr, timeout = 20000) => {
    const t0 = Date.now()
    while (Date.now() - t0 < timeout) {
      if (await evalJs(expr)) return true
      await sleep(150)
    }
    throw new Error('timeout waiting for: ' + expr)
  }
  return { send, evalJs, shot, mouse, drag, wheel, key, drop, waitFor, sleep, errors, on, close: () => ws.close() }
}
