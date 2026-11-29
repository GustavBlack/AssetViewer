import * as THREE from 'three'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { USDZExporter } from 'three/addons/exporters/USDZExporter.js'
import { strFromU8, unzipSync } from 'three/addons/libs/fflate.module.js'
import {
  buildObjPackage,
  collectTextureExports,
  prepareModelForExport,
  zipEntriesToFileMap,
  type SkippedTexture,
} from './exportUtils'
import { exportSTL } from './export/stl'
import { exportPLY } from './export/ply'
import { FBXExporter } from './export/fbx/FBXExporter'
import { USDCExporter } from './export/usdc/USDCExporter'

import type { ExportFormat, ExportOptions } from './export/format'

export type { ExportFormat, ExportOptions }

export interface ExportPackageFile {
  relativePath: string
  content: string | Uint8Array
}

export interface ExportResult {
  format: ExportFormat
  /** Single-file export (GLB, USDZ). */
  data?: Uint8Array | string
  /** Folder export with sidecars (USD, OBJ, FBX fallback). */
  package?: {
    folderName: string
    files: ExportPackageFile[]
    primaryPath: string
  }
  notice?: string
}

function cloneExportRoot(model: THREE.Object3D): THREE.Group {
  const root = new THREE.Group()
  root.add(model.clone(true))
  return root
}

function toPackageFiles(
  fileMap: Record<string, string | Uint8Array>
): ExportPackageFile[] {
  return Object.entries(fileMap).map(([relativePath, content]) => ({
    relativePath,
    content,
  }))
}

function findPrimaryUsdPath(files: ExportPackageFile[]): string {
  const scene = files.find(
    (f) =>
      f.relativePath.endsWith('.usda') &&
      !f.relativePath.includes('geometries/')
  )
  if (scene) return scene.relativePath
  const anyUsd = files.find(
    (f) => f.relativePath.endsWith('.usda') || f.relativePath.endsWith('.usd')
  )
  return anyUsd?.relativePath ?? 'model.usda'
}

export async function exportModel(
  model: THREE.Object3D,
  format: ExportFormat,
  folderName = 'export',
  options?: ExportOptions
): Promise<ExportResult> {
  const exportRoot = cloneExportRoot(model)

  switch (format) {
    case 'glb':
      return { format, data: await exportGlb(exportRoot) }
    case 'obj':
      return exportObjPackage(exportRoot, folderName)
    case 'fbx':
      return exportFbx(exportRoot, folderName, options)
    case 'usd':
      return exportUsdPackage(exportRoot, folderName)
    case 'usdc':
      return exportUsdc(exportRoot, folderName)
    case 'usdz':
      return { format, data: await exportUsdz(exportRoot) }
    case 'stl':
      return { format, data: exportSTL(exportRoot) }
    case 'ply':
      return { format, data: new Uint8Array(await exportPLY(exportRoot)) }
    default:
      throw new Error(`Unsupported export format: ${format}`)
  }
}

async function exportGlb(root: THREE.Object3D): Promise<Uint8Array> {
  prepareModelForExport(root)
  const exporter = new GLTFExporter()
  const result = await exporter.parseAsync(root, { binary: true, onlyVisible: true })
  if (typeof result === 'string') {
    throw new Error('Expected binary GLB export')
  }
  return new Uint8Array(result as ArrayBuffer)
}

async function exportObjPackage(
  root: THREE.Object3D,
  folderName: string
): Promise<ExportResult> {
  prepareModelForExport(root)
  const skipped: SkippedTexture[] = []
  const warnings: string[] = []
  const textures = await collectTextureExports(
    root,
    'textures',
    (s) => skipped.push(s),
    undefined,
    (w) => warnings.push(w)
  )
  let fileMap: Record<string, string | Uint8Array>
  try {
    fileMap = buildObjPackage(root, textures)
  } catch (err) {
    if (err instanceof RangeError) {
      throw new Error(
        'OBJ export failed: model is too large for a single text file. Try GLB or USDZ instead.'
      )
    }
    throw err
  }
  const files = toPackageFiles(fileMap)

  // Honest-export notices (EXP-1): compressed/no-image skips and flipY
  // disagreements are surfaced, never silent.
  const notices: string[] = []
  const compressed = skipped.filter((s) => s.reason === 'compressed-texture').length
  const noImage = skipped.filter((s) => s.reason === 'no-image').length
  if (compressed > 0) {
    notices.push(`${compressed} compressed texture(s) could not be transferred; use GLB/USDZ for lossless PBR`)
  }
  if (noImage > 0) {
    notices.push(`${noImage} texture(s) had no decodable image data and were skipped`)
  }
  notices.push(...warnings)

  return {
    format: 'obj',
    package: {
      folderName,
      files,
      primaryPath: 'model.obj',
    },
    notice: notices.length > 0 ? notices.join(' ') : undefined,
  }
}

async function exportFbx(
  root: THREE.Object3D,
  folderName: string,
  options?: ExportOptions
): Promise<ExportResult> {
  prepareModelForExport(root)
  const embedTextures = options?.embedTextures !== false
  const skipped: SkippedTexture[] = []
  const warnings: string[] = []
  // EXP-1: the app resolves textures to PNG bytes (DOM canvas); the addon only
  // sees { name, bytes }. Compressed/no-image skips arrive through onSkip.
  const textureMap = await collectTextureExports(
    root,
    'textures',
    (s) => skipped.push(s),
    undefined,
    (w) => warnings.push(w)
  )
  const resolveTexture = (texture: THREE.Texture) => {
    const entry = textureMap.get(texture)
    return entry ? { name: entry.relativePath.replace(/^textures\//, ''), bytes: entry.data } : undefined
  }

  const exporter = new FBXExporter()
  const buffer = await exporter.parseAsync(root, {
    embedTextures,
    resolveTexture,
    onWarning: (w) => warnings.push(w),
  })

  const notices: string[] = []
  const compressed = skipped.filter((s) => s.reason === 'compressed-texture').length
  const noImage = skipped.filter((s) => s.reason === 'no-image').length
  if (compressed > 0) {
    notices.push(`${compressed} compressed texture(s) could not be transferred; use GLB/USDZ for lossless PBR`)
  }
  if (noImage > 0) {
    notices.push(`${noImage} texture(s) had no decodable image data and were skipped`)
  }
  notices.push(...warnings)

  if (embedTextures) {
    return {
      format: 'fbx',
      data: new Uint8Array(buffer),
      notice: notices.length > 0 ? notices.join(' ') : undefined,
    }
  }

  // Package mode: model.fbx + textures/ from the collected map.
  const files: ExportPackageFile[] = [
    { relativePath: 'model.fbx', content: new Uint8Array(buffer) },
  ]
  for (const entry of textureMap.values()) {
    const name = entry.relativePath.replace(/^textures\//, '')
    files.push({ relativePath: `textures/${name}`, content: entry.data })
  }
  return {
    format: 'fbx',
    package: {
      folderName,
      files,
      primaryPath: 'model.fbx',
    },
    notice: notices.length > 0 ? notices.join(' ') : undefined,
  }
}

async function exportUsdz(root: THREE.Object3D): Promise<Uint8Array> {
  prepareModelForExport(root)
  const exporter = new USDZExporter()
  const zipBuffer = await exporter.parseAsync(root, { onlyVisible: true } as Parameters<typeof exporter.parseAsync>[1])
  return new Uint8Array(zipBuffer)
}

/**
 * USDC-3: a real crate export. Textures are external to a USDC layer, so a
 * scene that actually references one becomes a package (`model.usdc` +
 * `textures/`); everything else — untextured or vertex-colored scenes, the
 * common case — is a single `model.usdc` file.
 */
async function exportUsdc(root: THREE.Object3D, folderName: string): Promise<ExportResult> {
  prepareModelForExport(root)
  const skipped: SkippedTexture[] = []
  const warnings: string[] = []
  const textureMap = await collectTextureExports(
    root,
    'textures',
    (s) => skipped.push(s),
    undefined,
    (w) => warnings.push(w)
  )

  // Whatever the serializer actually resolved is what the layer references —
  // and therefore the single source of truth for the package decision below.
  const referenced = new Map<string, Uint8Array>()
  const resolveTexture = (texture: THREE.Texture) => {
    const entry = textureMap.get(texture)
    if (!entry) return undefined
    referenced.set(entry.relativePath, entry.data)
    return {
      name: entry.relativePath.replace(/^textures\//, ''),
      bytes: entry.data,
    }
  }

  const buffer = await new USDCExporter().parseAsync(root, {
    resolveTexture,
    onWarning: (w) => warnings.push(w),
  })

  const notices: string[] = []
  const compressed = skipped.filter((s) => s.reason === 'compressed-texture').length
  const noImage = skipped.filter((s) => s.reason === 'no-image').length
  if (compressed > 0) {
    notices.push(`${compressed} compressed texture(s) could not be transferred; use GLB/USDZ for lossless PBR`)
  }
  if (noImage > 0) {
    notices.push(`${noImage} texture(s) had no decodable image data and were skipped`)
  }
  notices.push(...warnings)
  const notice = notices.length > 0 ? notices.join(' ') : undefined

  if (referenced.size === 0) {
    return { format: 'usdc', data: new Uint8Array(buffer), notice }
  }

  const files: ExportPackageFile[] = [
    { relativePath: 'model.usdc', content: new Uint8Array(buffer) },
  ]
  for (const [relativePath, data] of referenced) {
    files.push({ relativePath, content: data })
  }

  return {
    format: 'usdc',
    package: { folderName, files, primaryPath: 'model.usdc' },
    notice,
  }
}

async function exportUsdPackage(
  root: THREE.Object3D,
  folderName: string
): Promise<ExportResult> {
  const zipBuffer = await exportUsdz(root)
  const zip = unzipSync(zipBuffer)
  const fileMap = zipEntriesToFileMap(zip, strFromU8)

  if (!Object.keys(fileMap).some((name) => name.endsWith('.usda') || name.endsWith('.usd'))) {
    throw new Error('USD export did not produce a scene file')
  }

  const files = toPackageFiles(fileMap)

  return {
    format: 'usd',
    package: {
      folderName,
      files,
      primaryPath: findPrimaryUsdPath(files),
    },
    notice: 'Saved as a USD folder with geometries/ and textures/ — open model.usda from the export folder.',
  }
}

export function exportFormatLabel(format: ExportFormat): string {
  switch (format) {
    case 'glb':
      return 'GLB'
    case 'obj':
      return 'OBJ'
    case 'fbx':
      return 'FBX'
    case 'usd':
      return 'USD'
    case 'usdc':
      return 'USDC'
    case 'usdz':
      return 'USDZ'
    case 'stl':
      return 'STL'
    case 'ply':
      return 'PLY'
    default:
      return 'UNKNOWN'
  }
}
