// PLY exporter — binary mesh export via PLYExporter, plus a dedicated ASCII
// writer for point clouds (PLYExporter only traverses meshes, not Points).
import * as THREE from 'three'
import { PLYExporter } from 'three/addons/exporters/PLYExporter.js'

function sceneHasPoints(root: THREE.Object3D): boolean {
  let has = false
  root.traverse((child) => {
    if (child instanceof THREE.Points) has = true
  })
  return has
}

export interface PlyExportOptions {
  /** Per-point keep filter — "export what you see": active filters applied. */
  filter?: (index: number) => boolean
  /** Status sink for the exported point-count note. */
  onStatus?: (note: string) => void
}

/** ASCII PLY writer for THREE.Points — vertices + optional vertex colors.
 * Accepts an optional keep-filter (M4: "export what you see" — the exporter
 * respects active classification/elevation/crop filters) and reports the
 * exported point count through onStatus. */
function writePointCloudPly(
  root: THREE.Object3D,
  options: PlyExportOptions = {}
): ArrayBuffer {
  const positions: number[] = []
  const colors: number[] = []
  root.traverse((child) => {
    if (!(child instanceof THREE.Points)) return
    const pos = child.geometry.getAttribute('position')
    const col = child.geometry.getAttribute('color')
    if (!pos) return
    for (let i = 0; i < pos.count; i++) {
      if (options.filter && !options.filter(i)) continue
      positions.push(pos.getX(i), pos.getY(i), pos.getZ(i))
      if (col) {
        colors.push(col.getX(i) * 255, col.getY(i) * 255, col.getZ(i) * 255)
      }
    }
  })

  options.onStatus?.(
    `Exported ${positions.length / 3} points (filtered view as displayed).`
  )

  const hasColor = colors.length > 0
  const header = [
    'ply',
    'format ascii 1.0',
    `element vertex ${positions.length / 3}`,
    'property float x',
    'property float y',
    'property float z',
    ...(hasColor ? ['property uchar red', 'property uchar green', 'property uchar blue'] : []),
    'end_header',
  ].join('\n') + '\n'

  const lines: string[] = []
  for (let i = 0; i < positions.length; i += 3) {
    const base = `${positions[i]} ${positions[i + 1]} ${positions[i + 2]}`
    if (hasColor) {
      lines.push(`${base} ${Math.round(colors[i])} ${Math.round(colors[i + 1])} ${Math.round(colors[i + 2])}`)
    } else {
      lines.push(base)
    }
  }
  return new TextEncoder().encode(header + lines.join('\n') + '\n').buffer
}

export function exportPLY(root: THREE.Object3D, options: PlyExportOptions = {}): Promise<ArrayBuffer> {
  if (sceneHasPoints(root)) {
    return Promise.resolve(writePointCloudPly(root, options))
  }

  return new Promise((resolve, reject) => {
    try {
      const exporter = new PLYExporter()
      exporter.parse(
        root,
        (result) => {
          if (result instanceof ArrayBuffer) resolve(result)
          else if (typeof result === 'string') resolve(new TextEncoder().encode(result).buffer)
          else reject(new Error('PLY export produced an unexpected result'))
        },
        { binary: true }
      )
    } catch (err) {
      reject(err as Error)
    }
  })
}
