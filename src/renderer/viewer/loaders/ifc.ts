// IFC loader — web-ifc (MPL-2.0) wasm, lazy-fetched on first load (plan M5).
// Best-effort geometry extraction: walls, slabs, and all tessellated elements.
import * as THREE from 'three'
import type { LoaderDefinition } from './loaderRegistry'
import { LoadError } from '../../app/formats/loadErrors'

type IfcApiModule = {
  SetWasmPath(path: string, absolute?: boolean): void
  OpenModel(data: Uint8Array): number
  CloseModel(model: number): void
  GetAllMeshes(model: number): number[]
  GetGeometry(
    model: number,
    mesh: number
  ): {
    GetVertexData(): { ptr: number; size: number }
    GetIndexData(): { ptr: number; size: number }
  }
  GetVertexArray(ptr: number, size: number): Float32Array
  GetIndexArray(ptr: number, size: number): Uint32Array
}

let ifcPromise: Promise<IfcApiModule> | null = null

async function getIfc(): Promise<IfcApiModule> {
  if (!ifcPromise) {
    ifcPromise = import('web-ifc').then(async (mod) => {
      const api = new mod.IfcAPI() as unknown as IfcApiModule
      api.SetWasmPath('/web-ifc/')
      await (api as unknown as { Init(): Promise<void> }).Init()
      return api
    })
  }
  return ifcPromise
}

export const ifcLoader: LoaderDefinition = {
  id: 'ifc',
  extensions: ['ifc'],
  kind: 'cad',
  async load(sourcePath, _ext, deps) {
    const buffer = await deps.readSourceBuffer(sourcePath)
    let group: THREE.Group
    try {
      const api = await getIfc()
      const model = api.OpenModel(new Uint8Array(buffer))
      if (model < 0) {
        throw new LoadError('decode-failed', 'The IFC file could not be opened.')
      }
      group = new THREE.Group()
      try {
        for (const meshId of api.GetAllMeshes(model)) {
          const geo = api.GetGeometry(model, meshId)
          const verts = api.GetVertexArray(geo.GetVertexData().ptr, geo.GetVertexData().size)
          const idx = api.GetIndexArray(geo.GetIndexData().ptr, geo.GetIndexData().size)
          const geometry = new THREE.BufferGeometry()
          // web-ifc vertex layout: 6 floats per vertex (pos 3 + normal 3)
          const positions = new Float32Array((verts.length / 6) * 3)
          const normals = new Float32Array((verts.length / 6) * 3)
          for (let i = 0, j = 0; i < verts.length; i += 6, j += 3) {
            positions[j] = verts[i]
            positions[j + 1] = verts[i + 1]
            positions[j + 2] = verts[i + 2]
            normals[j] = verts[i + 3]
            normals[j + 1] = verts[i + 4]
            normals[j + 2] = verts[i + 5]
          }
          geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
          geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3))
          geometry.setIndex(new THREE.BufferAttribute(idx, 1))
          group.add(
            new THREE.Mesh(
              geometry,
              new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0 })
            )
          )
        }
      } finally {
        api.CloseModel(model)
      }
    } catch (err) {
      if (err instanceof LoadError) throw err
      throw new LoadError(
        'engine-unavailable',
        'The IFC engine could not process this file.',
        err instanceof Error ? err.message : undefined
      )
    }
    if (group.children.length === 0) {
      throw new LoadError('decode-failed', 'The IFC file contains no geometry.')
    }
    return {
      object: group,
      kind: 'cad',
      metadata: { tessellatedFromCad: true, sourceFormat: 'ifc' },
    }
  },
}
