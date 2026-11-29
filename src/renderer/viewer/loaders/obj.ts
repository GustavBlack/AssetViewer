// OBJ loader — geometry + companion MTL materials, textures via model://.
import * as THREE from 'three'
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js'
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js'
import {
  MODEL_ASSET_BASE,
  getBaseName,
  getDirName,
  joinDirFile,
  replaceExtension,
  toModelRelativePath,
} from '../pathUtils'
import type { LoaderDefinition } from './loaderRegistry'

function findMtlReference(objText: string, sourcePath: string): string | null {
  const mtllibMatch = objText.match(/^mtllib[ \t]+(.+)$/im)
  if (mtllibMatch) {
    return mtllibMatch[1].trim().split(/[ \t]+/)[0]
  }
  return replaceExtension(getBaseName(sourcePath), 'mtl')
}

/**
 * MTL files exported by DCC tools often reference textures with absolute
 * paths (e.g. X:\proj\textures\foo.png). model://asset/ can only serve files
 * under the model folder, so rewrite each map path to be relative to it.
 */
function rewriteMtlPaths(mtlText: string, modelDir: string): string {
  const mapKeywords = new Set([
    'map_kd', 'map_ka', 'map_ks', 'map_ke', 'map_ns', 'map_d',
    'map_bump', 'bump', 'disp', 'decal', 'norm', 'map_pr', 'map_pm',
  ])

  return mtlText
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trimStart()
      const tokens = trimmed.split(/\s+/)
      const keyword = tokens[0]?.toLowerCase()
      if (!keyword || !mapKeywords.has(keyword) || tokens.length < 2) {
        return line
      }

      // The filename is the final token; options (-s, -o, -bm) precede it.
      const filePath = tokens[tokens.length - 1]
      const rewritten = toModelRelativePath(modelDir, filePath)
      tokens[tokens.length - 1] = rewritten
      return tokens.join(' ')
    })
    .join('\n')
}

export const objLoader: LoaderDefinition = {
  id: 'obj',
  extensions: ['obj'],
  kind: 'mesh',
  async load(sourcePath, _ext, deps) {
    const arrayBuffer = await deps.readSourceBuffer(sourcePath)
    const text = new TextDecoder().decode(arrayBuffer)
    const objLoader = new OBJLoader(deps.manager)
    const mtlName = findMtlReference(text, sourcePath)

    if (mtlName && !sourcePath.startsWith('blob:')) {
      // Sidecar MTLs can only resolve from a real file path (model:// root).
      // blob: sources have no sidecars — attempting the fetch would 404.
      try {
        const mtlLoader = new MTLLoader(deps.manager)
        mtlLoader.setResourcePath(MODEL_ASSET_BASE)
        const modelDir = getDirName(sourcePath)
        const mtlPath = joinDirFile(modelDir, mtlName)
        const mtlBuffer = await deps.readSourceBuffer(mtlPath)

        const materials = mtlLoader.parse(
          rewriteMtlPaths(new TextDecoder().decode(mtlBuffer), modelDir),
          MODEL_ASSET_BASE
        )

        materials.preload()
        objLoader.setMaterials(materials)
      } catch (err) {
        console.warn(`Could not load MTL "${mtlName}" — loading untextured geometry.`, err)
      }
    }

    return { object: objLoader.parse(text), kind: 'mesh' }
  },
}
