// STEP (.step/.stp) + IGES (.iges/.igs) loaders — CAD B-rep via
// occt-import-js (LGPL-2.1, 7.3 MB wasm). The wasm is lazy-fetched at first
// load, keeping startup bundle unaffected (plan M5).
import * as THREE from 'three'
import type { LoaderDefinition } from './loaderRegistry'
import { LoadError } from '../../app/formats/loadErrors'

interface OcctMeshResult {
  success: boolean
  meshes?: Array<{
    attributes: {
      position: { array: number[] }
      normal?: { array: number[] }
    },
    index?: { array: number[] }
    color?: number[]
    brep_faces?: unknown[]
  }>
}

type OcctModule = {
  ReadStepFile(content: Uint8Array, params: Record<string, unknown>): OcctMeshResult
  ReadIgesFile(content: Uint8Array, params: Record<string, unknown>): OcctMeshResult
}

let occtPromise: Promise<OcctModule> | null = null

/** Lazy-fetch the OCCT wasm engine; cached across loads. */
async function getOcct(): Promise<OcctModule> {
  if (!occtPromise) {
    occtPromise = import('occt-import-js').then((mod) => {
      const factory = (mod.default ?? mod) as unknown as (opts?: unknown) => Promise<OcctModule>
      return factory({ locateFile: (f: string) => `/occt/${f}` })
    })
  }
  return occtPromise
}

function meshesToGroup(result: OcctMeshResult, format: string): THREE.Group {
  if (!result.success || !result.meshes?.length) {
    throw new LoadError('decode-failed', `The ${format} file contains no tessellable shapes.`)
  }
  const group = new THREE.Group()
  for (const mesh of result.meshes) {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(mesh.attributes.position.array, 3)
    )
    if (mesh.attributes.normal) {
      geometry.setAttribute(
        'normal',
        new THREE.Float32BufferAttribute(mesh.attributes.normal.array, 3)
      )
    }
    if (mesh.index) geometry.setIndex(mesh.index.array)
    const material = new THREE.MeshStandardMaterial({
      color: mesh.color ? new THREE.Color(mesh.color[0], mesh.color[1], mesh.color[2]) : 0xb0b8c0,
      roughness: 0.6,
      metalness: 0.1,
      flatShading: false,
    })
    group.add(new THREE.Mesh(geometry, material))
  }
  return group
}

async function loadCad(
  sourcePath: string,
  ext: string,
  read: (p: string) => Promise<ArrayBuffer>,
  format: 'step' | 'iges'
): Promise<{ group: THREE.Group }> {
  const buffer = await read(sourcePath)
  try {
    const occt = await getOcct()
    const bytes = new Uint8Array(buffer)
    const params = { linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.001, angularDeflection: 0.5 }
    const result =
      format === 'step'
        ? occt.ReadStepFile(bytes, params)
        : occt.ReadIgesFile(bytes, params)
    return { group: meshesToGroup(result, format.toUpperCase()) }
  } catch (err) {
    if (err instanceof LoadError) throw err
    throw new LoadError(
      'engine-unavailable',
      `The ${format.toUpperCase()} engine could not process this file.`,
      err instanceof Error ? err.message : undefined
    )
  }
}

export const stepLoader: LoaderDefinition = {
  id: 'step',
  extensions: ['step', 'stp'],
  kind: 'cad',
  async load(sourcePath, ext, deps) {
    const { group } = await loadCad(sourcePath, ext, deps.readSourceBuffer, 'step')
    return {
      object: group,
      kind: 'cad',
      metadata: { tessellatedFromCad: true, sourceFormat: ext },
    }
  },
}

export const igesLoader: LoaderDefinition = {
  id: 'iges',
  extensions: ['iges', 'igs'],
  kind: 'cad',
  async load(sourcePath, ext, deps) {
    const { group } = await loadCad(sourcePath, ext, deps.readSourceBuffer, 'iges')
    return {
      object: group,
      kind: 'cad',
      metadata: { tessellatedFromCad: true, sourceFormat: ext },
    }
  },
}
