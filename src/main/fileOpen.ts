import { dialog, BrowserWindow } from 'electron'
// Extension lists derive from formatRegistry — the single source of truth.
// (tests/registrationMatrix.test.ts asserts this stays in sync with
// electron-builder.yml and the loader registry.)
import { supportedExtensions } from '../renderer/app/formats/formatRegistry'
import * as path from 'path'

export const SUPPORTED_MODEL_EXTENSIONS = supportedExtensions()

export async function openFileWindow(owner: BrowserWindow): Promise<string | null> {
  const paths = await openFilesWindow(owner, { multiple: false })
  return paths[0] ?? null
}

/**
 * 0.5.0: file dialog that can return several models. `add` only changes the
 * title ("Add to Scene") — the renderer decides replace vs. add.
 */
export async function openFilesWindow(
  owner: BrowserWindow,
  options: { multiple?: boolean; add?: boolean } = {}
): Promise<string[]> {
  const multiple = options.multiple !== false
  const result = await dialog.showOpenDialog(owner, {
    title: options.add ? 'Add to Scene' : 'Open 3D Model',
    properties: multiple ? ['openFile', 'multiSelections'] : ['openFile'],
    filters: [
      {
        name: '3D Models',
        extensions: SUPPORTED_MODEL_EXTENSIONS,
      },
      { name: 'GLB Files', extensions: ['glb'] },
      { name: 'glTF Files', extensions: ['gltf'] },
      { name: 'FBX Files', extensions: ['fbx'] },
      { name: 'OBJ Files', extensions: ['obj'] },
      { name: 'USD Files', extensions: ['usd', 'usda', 'usdc', 'usdz'] },
      { name: 'STL Files', extensions: ['stl'] },
      { name: 'PLY Files', extensions: ['ply'] },
      { name: '3MF Files', extensions: ['3mf'] },
      { name: 'Collada Files', extensions: ['dae'] },
      { name: '3DS Files', extensions: ['3ds'] },
      { name: 'Gaussian Splat Files', extensions: ['splat'] },
      { name: 'LAS Lidar Files', extensions: ['las', 'laz'] },
      { name: 'Rhino 3DM Files', extensions: ['3dm'] },
      { name: 'STEP Files', extensions: ['step', 'stp'] },
      { name: 'IGES Files', extensions: ['iges', 'igs'] },
      { name: 'IFC Files', extensions: ['ifc'] },
      { name: 'DXF Files', extensions: ['dxf'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  })

  if (result.canceled) return []
  return result.filePaths
}

export function getModelName(filePath: string): string {
  return path.basename(filePath)
}

export function getModelExtension(filePath: string): string {
  return path.extname(filePath).toLowerCase().slice(1)
}
