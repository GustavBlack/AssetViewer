// 0.6.0 planning spike — NOT shipped. Answers, on real hardware:
//   1. Can the sandboxed renderer on assetviewer:// read a 3Dconnexion device
//      through WebHID with no user gesture and no native module?
//   2. What does the device's HID descriptor look like (collections, reports)?
//   3. With --show: what arrives while the cap moves — HID reports, and any
//      wheel / key events the 3DxWare driver injects into an unknown app; and
//      does the device also show up in the Gamepad API?
//
// Run from the repo root (uses the repo's Electron):
//   node_modules\electron\dist\electron.exe plannedUpdates\0.6.0\spike
//   node_modules\electron\dist\electron.exe plannedUpdates\0.6.0\spike --show
// Output: plannedUpdates/0.6.0/spike/out.log (overwritten each run).
const { app, BrowserWindow, protocol, session } = require('electron')
const path = require('path')
const fs = require('fs')

const SHOW = process.argv.includes('--show')
const RUN_MS = Number(process.env.SPIKE_MS || (SHOW ? 45000 : 7000))
const LOG = path.join(__dirname, 'out.log')
fs.writeFileSync(LOG, '')
const log = (line) => fs.appendFileSync(LOG, line + '\n')

// Same privileges as src/main/protocol.ts gives the app shell.
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'assetviewer',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
  },
])
app.setPath('userData', path.join(app.getPath('temp'), 'assetviewer-hidspike'))

// 3Dconnexion: all of 0x256F; under Logitech's 0x046D only the 0xC6xx block.
const is3dx = (d) => !!d && (d.vendorId === 0x256f || (d.vendorId === 0x046d && (d.productId & 0xff00) === 0xc600))

app.whenReady().then(async () => {
  protocol.handle('assetviewer', () =>
    new Response(fs.readFileSync(path.join(__dirname, 'page.html')), { headers: { 'content-type': 'text/html' } })
  )
  const ses = session.defaultSession
  ses.setPermissionCheckHandler((_wc, permission) => permission === 'hid')
  ses.setDevicePermissionHandler((details) => {
    const ok = details.deviceType === 'hid' && is3dx(details.device)
    if (ok) log(`[main] devicePermission granted vid=0x${details.device.vendorId.toString(16)} pid=0x${details.device.productId.toString(16)} origin=${details.origin}`)
    return ok
  })
  log(`[main] electron=${process.versions.electron} chrome=${process.versions.chrome} show=${SHOW}`)
  const win = new BrowserWindow({
    show: SHOW,
    width: 900,
    height: 600,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  })
  win.webContents.on('console-message', (_e, _level, message) => {
    if (message.startsWith('[page]')) log(message)
  })
  await win.loadURL('assetviewer://app/index.html')
  setTimeout(() => app.quit(), RUN_MS)
})
