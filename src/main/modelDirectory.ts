import * as fs from 'fs/promises'
import * as path from 'path'
import type { Dirent } from 'fs'

/** Per-file cap when packing USD sidecars (avoids Node 2 GiB read limit). */
const MAX_FILE_BYTES = 256 * 1024 * 1024

const USD_SIDECAR_EXT = new Set([
  'usda',
  'usd',
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'bmp',
  'tif',
  'tiff',
  'exr',
  'hdr',
])

function isAllowedSidecar(fileName: string): boolean {
  const ext = path.extname(fileName).slice(1).toLowerCase()
  if (ext === 'usdc') return false
  return USD_SIDECAR_EXT.has(ext)
}

function collectReferencesFromUsdText(text: string): string[] {
  const refs: string[] = []
  const patterns = [
    /@\.\/([^@]+)@/g,
    /(?:prepend\s+)?references\s*=\s*@\.\/([^@]+)@/gi,
    /(?:asset|file)\s*=\s*@\.\/([^@]+)@/gi,
  ]
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      refs.push(match[1].replace(/\\/g, '/'))
    }
  }
  return refs
}

async function readSidecarFile(
  absPath: string,
  relPath: string,
  result: Record<string, ArrayBuffer>
): Promise<void> {
  let stat: Awaited<ReturnType<typeof fs.stat>>
  try {
    stat = await fs.stat(absPath)
  } catch {
    return
  }

  if (!stat.isFile() || stat.size > MAX_FILE_BYTES) {
    return
  }

  const buf = await fs.readFile(absPath)
  result[relPath.replace(/\\/g, '/')] = buf.buffer.slice(
    buf.byteOffset,
    buf.byteOffset + buf.byteLength
  )
}

async function collectSubdirFiles(
  dirPath: string,
  relPrefix: string,
  targets: Set<string>
): Promise<void> {
  let entries: Dirent[]
  try {
    entries = await fs.readdir(dirPath, { withFileTypes: true })
  } catch {
    return
  }

  for (const entry of entries) {
    if (!entry.isFile() || entry.name.startsWith('.')) continue
    if (!isAllowedSidecar(entry.name)) continue
    targets.add(`${relPrefix}/${entry.name}`)
  }
}

/**
 * Collect only USD-related sidecars (geometries/, textures/, referenced paths).
 * Does not walk the entire parent directory (avoids huge unrelated files).
 */
export async function listUsdSidecarFiles(
  dirPath: string,
  rootFileName: string,
  rootText?: string
): Promise<Record<string, ArrayBuffer>> {
  const result: Record<string, ArrayBuffer> = {}
  const targets = new Set<string>()

  if (rootText) {
    for (const ref of collectReferencesFromUsdText(rootText)) {
      targets.add(ref)
    }
  }

  await collectSubdirFiles(path.join(dirPath, 'geometries'), 'geometries', targets)
  await collectSubdirFiles(path.join(dirPath, 'textures'), 'textures', targets)

  // Same-folder companions (e.g. model.usda + local textures)
  let sameDir: Dirent[]
  try {
    sameDir = await fs.readdir(dirPath, { withFileTypes: true })
  } catch {
    sameDir = []
  }

  for (const entry of sameDir) {
    if (!entry.isFile() || entry.name.startsWith('.')) continue
    if (entry.name === rootFileName) continue
    if (!isAllowedSidecar(entry.name)) continue
    targets.add(entry.name)
  }

  for (const rel of targets) {
    if (rel === rootFileName) continue
    const abs = path.join(dirPath, rel)
    const normalized = path.normalize(abs)
    const rootNorm = path.normalize(dirPath)
    if (normalized !== rootNorm && !normalized.startsWith(rootNorm + path.sep)) {
      continue
    }
    await readSidecarFile(abs, rel, result)
  }

  return result
}

/** @deprecated Use listUsdSidecarFiles — kept for compatibility. */
export async function listModelDirectoryFiles(
  dirPath: string
): Promise<Record<string, ArrayBuffer>> {
  return listUsdSidecarFiles(dirPath, 'model.usda')
}
