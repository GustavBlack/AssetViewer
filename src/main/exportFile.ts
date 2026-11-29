import { dialog, BrowserWindow } from 'electron'
import * as path from 'path'
import * as fs from 'fs/promises'
import type { ExportFormat } from '../renderer/viewer/export/format'
import { EXPORT_FILTERS } from './exportFilters'

// Single definition lives in renderer/viewer/export/format.ts (EXP-0);
// re-exported here so `import('./exportFile').ExportFormat` in index.ts keeps working.
export type { ExportFormat }

export async function saveExportFile(
  owner: BrowserWindow,
  format: ExportFormat,
  defaultBaseName: string,
  data: Buffer | Uint8Array | string
): Promise<string | null> {
  const filter = EXPORT_FILTERS[format]
  const result = await dialog.showSaveDialog(owner, {
    title: `Export as ${filter.name}`,
    defaultPath: `${defaultBaseName}.${filter.extensions[0]}`,
    filters: [filter, { name: 'All Files', extensions: ['*'] }],
  })

  if (result.canceled || !result.filePath) {
    return null
  }

  const payload = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data)
  await fs.writeFile(result.filePath, payload)
  return result.filePath
}

export function defaultExportBaseName(sourcePath: string | null, fallback = 'export'): string {
  if (!sourcePath) return fallback
  return path.basename(sourcePath, path.extname(sourcePath)) || fallback
}

export interface ExportPackageFilePayload {
  relativePath: string
  content: Buffer | Uint8Array | string
}

/** Write a folder of relative paths (OBJ+MTL+textures, USD package, etc.). */
export async function saveExportPackage(
  owner: BrowserWindow,
  folderName: string,
  files: ExportPackageFilePayload[]
): Promise<string | null> {
  const result = await dialog.showOpenDialog(owner, {
    title: 'Choose export destination folder',
    buttonLabel: 'Export here',
    properties: ['openDirectory', 'createDirectory'],
  })

  if (result.canceled || !result.filePaths[0]) {
    return null
  }

  const destRoot = path.join(result.filePaths[0], folderName)
  await fs.mkdir(destRoot, { recursive: true })

  for (const file of files) {
    const outPath = path.join(destRoot, file.relativePath)
    await fs.mkdir(path.dirname(outPath), { recursive: true })
    const payload =
      typeof file.content === 'string' ? Buffer.from(file.content, 'utf8') : Buffer.from(file.content)
    await fs.writeFile(outPath, payload)
  }

  return destRoot
}
