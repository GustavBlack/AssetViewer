// SPDX-License-Identifier: MIT
//
// FBXExporter — first-party binary FBX 7.4 (7400) writer, written addon-style
// (parseAsync(object, options) → ArrayBuffer, mirroring three's exporters).
// Implemented from public format documentation; validated against three.js
// FBXLoader and the repo's DCC-written fixture. No code from GPL sources
// (Blender exporter) or the Autodesk SDK — see plannedUpdates/0.4.0/plan.md
// (Component strategy + license-hygiene risk).
import * as THREE from 'three'
import { buildBinaryFbx, node, type FbxNodeValue } from './container.js'
import {
  collectMaterials,
  collectMaterialBindings,
  serializeMaterials,
} from './materials.js'
import {
  definitionsNode,
  isMeshObject,
  oo,
  serializeScene,
  skeletonNodes,
} from './sceneSerializer.js'
import type { FBXExportOptions } from './types'

const FBX_VERSION = 7400

export class FBXExporter {
  async parseAsync(object: THREE.Object3D, options: FBXExportOptions = {}): Promise<ArrayBuffer> {
    const root = new THREE.Group()
    root.add(object)
    root.updateMatrixWorld(true)

    const onWarning = (message: string): void => {
      options.onWarning?.(message)
    }

    const scene = serializeScene(root.children[0] ?? new THREE.Group(), onWarning)

    // Materials + textures (FBX-3). resolveTexture is injected (EXP-1
    // collectTextureExports in the app layer); without it, textures warn+drop.
    const resolve = options.resolveTexture ?? (() => undefined)
    const materials = collectMaterials(root)
    const bindings = collectMaterialBindings(root, resolve, onWarning)
    const materialGraph = serializeMaterials(materials, bindings, {
      embedTextures: options.embedTextures !== false,
      startId: 5000000,
    })

    // Material → model OO edges, in traversal order. This is what DCC writers
    // emit (Blender's exporter: `OO <materialId> <modelId>`), and what the FBX
    // SDK requires: a material connected with OP is not assigned to the mesh at
    // all — Maya 2023 reported 0 assigned shaders and 0 file textures for our
    // files while Blender and three's loader bound them from the same bytes.
    // OP stays for property edges only (texture → material, video → texture).
    // Multi-material meshes emit one edge per material in material-array order:
    // the LayerElementMaterial ByPolygon indices index the connected materials
    // in exactly that order (three's loader pairs them the same way).
    const materialEdges: FbxNodeValue[] = []
    // Bindings' materials ↔ mesh traversal pairing: collectMaterials walks the
    // same tree, so rebuild the per-mesh material lists in meshModelIds order.
    // This must mirror serializeScene's walk exactly — same pre-order, same
    // "a mesh with no vertices contributes no model" rule, and no stopping at
    // meshes (they can parent other objects).
    const perMeshMaterials: THREE.Material[][] = []
    const walkMeshes = (object: THREE.Object3D): void => {
      if (isMeshObject(object) && object.geometry.getAttribute('position')?.count) {
        const list = Array.isArray(object.material) ? object.material : [object.material]
        perMeshMaterials.push(list.filter((m): m is THREE.Material => Boolean(m)))
      }
      for (const child of object.children) walkMeshes(child)
    }
    for (const child of root.children) walkMeshes(child)

    if (perMeshMaterials.length === scene.meshModelIds.length) {
      for (let i = 0; i < perMeshMaterials.length; i++) {
        for (const material of perMeshMaterials[i]) {
          const materialId = materialGraph.materialIds.get(material)
          if (materialId !== undefined) {
            materialEdges.push(oo(materialId, scene.meshModelIds[i]!))
          }
        }
      }
    }

    const { header, footer } = skeletonNodes({
      unitScaleFactor: options.unitScale ?? 1,
      id: 1,
    })

    const definitionsCounts = new Map(scene.definitionsCounts)
    if (materials.length > 0) definitionsCounts.set('Material', materials.length)
    const textureCount = new Set(bindings.map((b) => b.fileName)).size
    if (textureCount > 0) {
      definitionsCounts.set('Texture', textureCount)
      definitionsCounts.set('Video', textureCount)
    }

    const topLevel: FbxNodeValue[] = [
      ...header,
      definitionsNode(definitionsCounts),
      node('Objects', [], [...scene.objects, ...materialGraph.objects]),
      node('Connections', [], [...scene.connections, ...materialGraph.connections, ...materialEdges]),
      ...footer,
    ]

    return buildBinaryFbx(topLevel, FBX_VERSION)
  }
}
