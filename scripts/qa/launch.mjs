// QA: start the built app (dist + dist-electron, run by the repo's Electron)
// with a debugging port and a throwaway profile, so a check never touches the
// owner's own settings and can be killed and relaunched at will.
//
//   import { launch } from './launch.mjs'
//   const app = await launch({ profile: 'C:/tmp/av-qa', port: 9341 })
//   ... connect(app.port) from cdpDriver.mjs ...
//   await app.kill()
//
// `profile` is used through PORTABLE_EXECUTABLE_DIR: settings.json lands in
// <profile>/data/<app name>/, Chromium's own data in <profile>/session-data.
// The flags are the ones the 0.5.1 QA notes found necessary (an occluded
// window otherwise stops rendering and screenshots hang).
import { spawn, execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

export async function launch({ profile, port = 9341, args = [], uncapped = false, exe = null } = {}) {
  if (!profile) throw new Error('launch: a profile folder is required')
  // `exe`: a packaged build (release/win-unpacked/AssetViewer.exe) instead of
  // the repo's Electron running dist/.
  const flags = [
    ...(exe ? [] : ['.']),
    `--remote-debugging-port=${port}`,
    '--disable-features=CalculateNativeWinOcclusion',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    ...(uncapped ? ['--disable-frame-rate-limit', '--disable-gpu-vsync'] : []),
    ...args,
  ]
  const child = spawn(exe ?? join(root, 'node_modules', 'electron', 'dist', 'electron.exe'), flags, {
    cwd: root,
    env: { ...process.env, PORTABLE_EXECUTABLE_DIR: profile },
    stdio: 'ignore',
    detached: false,
  })
  const exited = new Promise((resolve) => child.once('exit', resolve))
  return {
    port,
    pid: child.pid,
    exited,
    /** Kill the whole process tree, the way Task Manager's "End task" does. */
    async kill() {
      try {
        execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
      } catch {
        // Already gone.
      }
      await exited
    },
  }
}
