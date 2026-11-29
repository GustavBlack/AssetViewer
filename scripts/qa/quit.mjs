// QA: close the running instance through its own window-close IPC.
import { connect } from './cdpDriver.mjs'
try {
  const c = await connect(Number(process.argv[2] ?? 9334))
  await c.evalJs(`window.electronAPI.send('window:close', null)`).catch(() => {})
  await c.sleep(800)
  c.close()
  console.log('closed')
} catch (err) {
  console.log('not running:', String(err).slice(0, 80))
}
process.exit(0)
