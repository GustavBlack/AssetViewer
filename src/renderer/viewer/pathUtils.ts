/** Renderer-side path helpers for Windows and POSIX paths. */
export function getDirName(filePath: string): string {
  const idx = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'))
  return idx >= 0 ? filePath.slice(0, idx) : ''
}

export function getBaseName(filePath: string): string {
  const idx = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'))
  return idx >= 0 ? filePath.slice(idx + 1) : filePath
}

export function getExtension(filePath: string): string {
  const base = getBaseName(filePath)
  const dot = base.lastIndexOf('.')
  return dot >= 0 ? base.slice(dot + 1).toLowerCase() : ''
}

export function replaceExtension(filePath: string, ext: string): string {
  const base = getBaseName(filePath)
  const dot = base.lastIndexOf('.')
  const stem = dot >= 0 ? base.slice(0, dot) : base
  const dir = getDirName(filePath)
  const name = `${stem}.${ext}`
  return dir ? `${dir}\\${name}` : name
}

/** Virtual URL served by the main-process model:// protocol. */
export function modelAssetUrl(relativePath: string): string {
  const normalized = relativePath.replace(/\\/g, '/')
  return `model://asset/${encodeURI(normalized)}`
}

export const MODEL_ASSET_BASE = 'model://asset/'

/** Join a directory and a relative path (OBJ mtllib, textures, etc.). */
export function joinDirFile(dir: string, relative: string): string {
  const rel = relative.replace(/\\/g, '/')
  if (!dir) return rel
  const sep = dir.includes('\\') ? '\\' : '/'
  return `${dir}${sep}${rel.replace(/\//g, sep)}`
}

/** True for Windows drive paths (X:\..) or POSIX absolute paths (/..). */
export function isAbsolutePath(p: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith('/') || p.startsWith('\\')
}

/**
 * Make an (possibly absolute) asset path relative to the model directory so it
 * can be served through model://asset/. Falls back to the file's basename when
 * the path lives outside the model folder.
 */
export function toModelRelativePath(modelDir: string, assetPath: string): string {
  const normalizedAsset = assetPath.replace(/\\/g, '/').trim()
  if (!isAbsolutePath(normalizedAsset)) {
    return normalizedAsset
  }

  const dir = modelDir.replace(/\\/g, '/').replace(/\/+$/, '')
  const lowerAsset = normalizedAsset.toLowerCase()
  const lowerDir = dir.toLowerCase()

  if (dir && lowerAsset.startsWith(lowerDir + '/')) {
    return normalizedAsset.slice(dir.length + 1)
  }

  return getBaseName(normalizedAsset)
}
