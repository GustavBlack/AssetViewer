// First-launch file resolution — pure helper, fully unit-testable.
//
// When Windows launches the app because of a double-click, the model path
// arrives in process.argv AFTER the electron binary and script paths. Flag
// arguments and stale shortcuts must never be treated as models.

import { supportedExtensions } from '../renderer/app/formats/formatRegistry'

const SUPPORTED = new Set(supportedExtensions())

/** Args that identify an executable/script and can therefore carry a path-like suffix. */
const EXECUTABLE_ARG = /\.(exe|cmd|bat|com|ps1|js|mjs|cjs)$/i

/**
 * Pick the first argv entry that looks like an existing model file.
 *
 * @param argv    Full process argv (argv[0] is the electron binary).
 * @param exists  Existence probe — injected so tests never touch the disk.
 */
export function pickModelPathFromArgv(argv: string[], exists: (p: string) => boolean): string | null {
  for (const arg of argv) {
    if (!arg || arg.startsWith('-')) continue // electron/app flags
    if (EXECUTABLE_ARG.test(arg)) continue // electron.exe, index.js, …

    const dot = arg.lastIndexOf('.')
    if (dot < 0) continue // not a dotted path

    const ext = arg.slice(dot + 1).toLowerCase()
    if (!ext || ext.length > 5 || !SUPPORTED.has(ext)) continue
    if (exists(arg)) return arg
  }
  return null
}
