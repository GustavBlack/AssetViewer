// STL exporter — geometry only. ASCII by default (max compatibility for 3D
// printing / CAD tooling); binary available via options.
import * as THREE from 'three'
import { STLExporter } from 'three/addons/exporters/STLExporter.js'

export function exportSTL(root: THREE.Object3D): string {
  const exporter = new STLExporter()
  return exporter.parse(root, { binary: false }) as string
}
