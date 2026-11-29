// Bake-at-export: apply the viewport's orientation correction to a THROWAWAY
// clone of the asset. Exporters run on the baked clone, so exported files
// match the viewport exactly and the live scene graph is never mutated.
//
// The rotation is applied on a wrapper root; the asset clone itself stays at
// identity. That keeps world-space correctness for scene-graph exporters (GLB,
// USD, FBX) AND local-space correctness for geometry-dumping exporters (STL,
// OBJ), since vertex data is untouched — only the wrapper's matrix carries
// the rotation, and every three exporter walks world matrices.
import * as THREE from 'three'

export function bakeOrientation(object: THREE.Object3D, quaternion: THREE.Quaternion): THREE.Object3D {
  const clone = object.clone(true)

  const root = new THREE.Group()
  root.quaternion.copy(quaternion)
  root.add(clone)
  root.updateMatrixWorld(true)
  return root
}
