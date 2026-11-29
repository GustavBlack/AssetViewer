// USDZ texture-export diagnosis probe.
// Usage: node cdp_usdz_check.mjs "<ws-url>"
// Loads textured-cube.glb via synthetic drop, stubs window.electronAPI.exportFile
// to capture the in-page exporter output, clicks the USDZ export button, writes
// the captured .usdz to test-assets/out/textured-cube.usdz, and prints the
// .usda structure for inspection.
import { writeFileSync, mkdirSync } from 'node:fs'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const [, , wsUrl] = process.argv
const fixtureB64 = readFileSync('test-assets/fixtures/textured-cube.glb').toString('base64')

const ws = new WebSocket(wsUrl)
let msgId = 0
const pending = new Map()
const events = []
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++msgId
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
  })
}
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data)
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id)
    pending.delete(msg.id)
    if (msg.error) reject(new Error(JSON.stringify(msg.error)))
    else resolve(msg.result)
  } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
    events.push((msg.params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300))
  } else if (msg.method === 'Runtime.exceptionThrown') {
    events.push('EXC: ' + (msg.params.exceptionDetails?.text ?? ''))
  }
}
await new Promise((res) => (ws.onopen = res))
await send('Runtime.enable')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function evalJs(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
  if (r.exceptionDetails) throw new Error('eval failed: ' + JSON.stringify(r.exceptionDetails).slice(0, 400))
  return r.result.value
}

await sleep(2500)

// 1. Load the textured cube
await evalJs(`(async () => {
  const b64 = ${JSON.stringify(fixtureB64)}
  const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0))
  const file = new File([bin], 'textured-cube.glb', { type: 'model/gltf-binary' })
  const dt = new DataTransfer()
  dt.items.add(file)
  document.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }))
  const t0 = performance.now()
  while (performance.now() - t0 < 15000) {
    if ((document.querySelector('#statusbar-center')?.textContent ?? '').includes('Vertices')) break
    await new Promise(r => setTimeout(r, 250))
  }
  return document.querySelector('#statusbar-center')?.textContent ?? ''
})()`)

// 2. Stub exportFile to capture bytes
await evalJs(`(() => {
  window.__captured = null
  window.__origExportFile = window.electronAPI.exportFile
  window.electronAPI.exportFile = async (payload) => {
    window.__captured = payload
    return { savedPath: join(tmpdir(), 'captured.usdz'), notice: null }
  }
  return true
})()`)

// 3. Click the USDZ export button
await evalJs(`(() => {
  const btn = document.querySelector('#export-actions .export-btn[data-format="usdz"]')
  if (!btn) return 'NO_USDZ_BUTTON'
  btn.click()
  return 'CLICKED'
})()`)

// 4. Wait for capture
let captured = null
for (let i = 0; i < 60; i++) {
  captured = await evalJs(`(() => {
    const c = window.__captured
    if (!c || !c.data) return null
    const u8 = new Uint8Array(c.data)
    return { format: c.format, bytes: u8.length, b64: (() => {
      let s = ''
      for (let j = 0; j < u8.length; j += 0x8000) {
        s += String.fromCharCode.apply(null, u8.subarray(j, j + 0x8000))
      }
      return btoa(s)
    })() }
  })()`)
  if (captured) break
  await sleep(500)
}

const hint = await evalJs(`document.querySelector('#export-hint')?.textContent ?? ''`)

if (!captured) {
  console.log('NO_CAPTURE; hint =', hint)
  console.log('consoleErrors =', JSON.stringify(events))
  ws.close()
  process.exit(1)
}

mkdirSync('test-assets/out', { recursive: true })
writeFileSync('test-assets/out/textured-cube.usdz', Buffer.from(captured.b64, 'base64'))
console.log('USDZ_CAPTURED:', captured.bytes, 'bytes -> test-assets/out/textured-cube.usdz')
console.log('HINT:', hint)
console.log('CONSOLE_ERRORS:', JSON.stringify(events))
ws.close()
process.exit(0)
