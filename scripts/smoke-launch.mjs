// Smoke: launch the packaged exe, confirm the process starts, then kill it.
import { spawn } from 'node:child_process'
const proc = spawn('release/win-unpacked/AssetViewer.exe', [], { cwd: process.cwd() })
proc.stdout.on('data', () => {})
proc.stderr.on('data', (d) => { if (`${d}`.trim()) console.log('stderr:', `${d}`.trim().slice(0, 200)) })
setTimeout(() => {
  const alive = proc.exitCode === null && !proc.killed
  try { proc.kill() } catch {}
  console.log('launched:', proc.pid !== undefined, '| running after 12s:', alive)
  process.exit(0)
}, 12000)
