// Pure validators for IPC arguments — no Electron import, unit-tested in Node.
//
// Every renderer-supplied path, extension and family id passes through one of
// these before it reaches the filesystem or `reg.exe`.

import * as path from 'path'

/** True when `target` is `root` itself or sits below it. */
export function isPathInside(root: string, target: string): boolean {
  const rootNorm = path.resolve(root)
  const targetNorm = path.resolve(target)
  if (targetNorm === rootNorm) return true
  return targetNorm.startsWith(rootNorm + path.sep)
}

/**
 * A relative path that stays inside its root: no absolute path, no drive
 * letter, no UNC prefix, no `..` segment, no NUL.
 */
export function isSafeRelativePath(rel: unknown): rel is string {
  if (typeof rel !== 'string' || rel.length === 0 || rel.length > 1024) return false
  if (rel.includes('\0')) return false
  if (path.isAbsolute(rel)) return false
  if (/^[a-zA-Z]:/.test(rel)) return false
  if (rel.startsWith('\\\\') || rel.startsWith('//')) return false
  const parts = rel.split(/[\\/]+/)
  return parts.every((part) => part !== '' && part !== '.' && part !== '..')
}

/** A single file or folder name, with no path separators or reserved characters. */
export function isSafeName(name: unknown): name is string {
  if (typeof name !== 'string' || name.length === 0 || name.length > 255) return false
  if (name === '.' || name === '..') return false
  return !/[\\/:*?"<>|\0]/.test(name)
}

/** Resolve a package file path and return null when it escapes `destRoot`. */
export function resolvePackagePath(destRoot: string, relativePath: unknown): string | null {
  if (!isSafeRelativePath(relativePath)) return null
  const out = path.resolve(destRoot, relativePath)
  return isPathInside(destRoot, out) ? out : null
}

/** True when `ext` (without the dot) is in the allowlist. */
export function isAllowedExtension(ext: unknown, allowed: readonly string[]): ext is string {
  return typeof ext === 'string' && allowed.includes(ext.toLowerCase())
}

/** True when `id` is a known family id. */
export function isAllowedFamilyId(id: unknown, allowed: readonly string[]): id is string {
  return typeof id === 'string' && allowed.includes(id)
}

/** Cap for USD root text sent to `renderer:list-usd-sidecars`. */
export const MAX_USD_ROOT_TEXT_BYTES = 4 * 1024 * 1024

/** Cap for the number of files in one export package. */
export const MAX_EXPORT_PACKAGE_FILES = 4096
