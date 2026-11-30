// PLY loader — mesh or point-cloud, dispatched by the PLY header classifier.
// Gaussian-splat PLY routes to the splat pipeline (0.3.0) — never through the
// standard PLY loader.
import * as THREE from 'three'
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js'
import { classifyPly } from './plyClassify'
import { plySplatBounds } from '../sceneBounds'
import type { LoaderDefinition } from './loaderRegistry'

/** Hard in-memory cap for 0.2.0 point clouds (octree streaming lands in 0.3.0). */
const MAX_POINTS = 5_000_000

function hasColorAttribute(geometry: THREE.BufferGeometry): boolean {
  return Boolean(geometry.getAttribute('color'))
}

/**
 * r185: PLYLoader honours the file's data types, so `float64`/`double` fields
 * arrive as Float64Array attributes. WebGL vertex attributes must be Float32;
 * convert the ones the renderer uploads.
 */
function toFloat32Attributes(geometry: THREE.BufferGeometry): void {
  for (const name of ['position', 'normal', 'uv', 'color']) {
    const attribute = geometry.getAttribute(name)
    if (attribute && attribute.array instanceof Float64Array) {
      geometry.setAttribute(
        name,
        new THREE.Float32BufferAttribute(Array.from(attribute.array), attribute.itemSize)
      )
    }
  }
}

export const plyLoader: LoaderDefinition = {
  id: 'ply',
  extensions: ['ply'],
  kind: 'point-cloud',
  async load(sourcePath, _ext, deps) {
    const arrayBuffer = await deps.readSourceBuffer(sourcePath)
    const classification = classifyPly(arrayBuffer)

    if (classification === 'splat') {
      // Gaussian-splat PLY renders through the splat pipeline. The buffer is
      // handed to @mkkellogg/gaussian-splats-3d raw — it parses PLY natively
      // (SceneFormat.Ply), so no .splat-record validation applies here.
      const group = new THREE.Group()
      group.name = 'gaussian-splat'
      group.userData.splatData = {
        kind: 'gaussian-splat',
        buffer: arrayBuffer,
        sourceFormat: 'ply',
        // NAV-0: data-space bounds from the PLY's own vertex layout, so the
        // viewer's scene bounds (and per-load camera limits) cover splats.
        bounds: plySplatBounds(arrayBuffer),
      }
      return { object: group, kind: 'gaussian-splat' }
    }

    const geometry = new PLYLoader(deps.manager).parse(arrayBuffer)
    toFloat32Attributes(geometry)

    // Face-less (or zero-face) PLY → point cloud.
    if (classification === 'point-cloud' || !geometry.index) {
      const pos = geometry.getAttribute('position')
      const count = pos ? pos.count : 0
      if (count > MAX_POINTS) {
        throw new Error(
          `This point cloud has ${count.toLocaleString()} points. AssetViewer 0.2.0 supports ` +
            `up to ${MAX_POINTS.toLocaleString()} in memory — streaming for larger clouds arrives in 0.3.0.`
        )
      }
      const material = new THREE.PointsMaterial({
        size: 2,
        sizeAttenuation: true,
        vertexColors: hasColorAttribute(geometry),
      })
      const group = new THREE.Group()
      group.add(new THREE.Points(geometry, material))
      return { object: group, kind: 'point-cloud' }
    }

    // Triangle mesh.
    const material = new THREE.MeshStandardMaterial({
      vertexColors: hasColorAttribute(geometry),
      roughness: 0.85,
      metalness: 0.05,
    })
    const group = new THREE.Group()
    group.add(new THREE.Mesh(geometry, material))
    return { object: group, kind: 'mesh' }
  },
}
