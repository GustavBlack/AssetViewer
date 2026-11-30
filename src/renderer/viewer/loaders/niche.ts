// Niche format loaders (M6) — DXF, VRML, VTK, AMF, OFF.
// VRML/VTK/AMF use three's built-in addon loaders; DXF uses dxf-parser
// (line/polyline entities → LineSegments); OFF is a small custom ASCII parser.
import * as THREE from 'three'
import { VRMLLoader } from 'three/addons/loaders/VRMLLoader.js'
import { VTKLoader } from 'three/addons/loaders/VTKLoader.js'
import { AMFLoader } from 'three/addons/loaders/AMFLoader.js'
import type { LoaderDefinition } from './loaderRegistry'
import { LoadError } from '../../app/formats/loadErrors'

export const dxfLoader: LoaderDefinition = {
  id: 'dxf',
  extensions: ['dxf'],
  kind: 'mesh',
  async load(sourcePath, _ext, deps) {
    const buffer = await deps.readSourceBuffer(sourcePath)
    const text = new TextDecoder().decode(buffer)
    let parsed: { entities?: Array<{ type: string; vertices?: Array<{ x: number; y: number; z?: number }>; shape?: unknown }> }
    try {
      const { default: DxfParser } = await import('dxf-parser')
      parsed = new DxfParser().parseSync(text)
    } catch (err) {
      throw new LoadError(
        'decode-failed',
        'The DXF file could not be parsed.',
        err instanceof Error ? err.message : undefined
      )
    }
    const group = new THREE.Group()
    const material = new THREE.LineBasicMaterial({ color: 0x222222 })
    for (const entity of parsed.entities ?? []) {
      if (entity.type !== 'LINE' && entity.type !== 'POLYLINE' && entity.type !== 'LWPOLYLINE') continue
      const pts = (entity.vertices ?? []).map((v) => new THREE.Vector3(v.x, v.y, v.z ?? 0))
      if (pts.length < 2) continue
      group.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), material))
    }
    if (group.children.length === 0) {
      throw new LoadError('decode-failed', 'The DXF file contains no line or polyline entities.')
    }
    return { object: group, kind: 'mesh', metadata: { sourceFormat: 'dxf' } }
  },
}

export const vrmlLoader: LoaderDefinition = {
  id: 'vrml',
  extensions: ['wrl', 'vrml'],
  kind: 'scene',
  async load(sourcePath, _ext, deps) {
    const buffer = await deps.readSourceBuffer(sourcePath)
    try {
      const object = new VRMLLoader(deps.manager).parse(new TextDecoder().decode(buffer))
      return { object, kind: 'scene', metadata: { sourceFormat: 'vrml' } }
    } catch (err) {
      throw new LoadError(
        'decode-failed',
        'The VRML file could not be parsed.',
        err instanceof Error ? err.message : undefined
      )
    }
  },
}

export const vtkLoader: LoaderDefinition = {
  id: 'vtk',
  extensions: ['vtk'],
  kind: 'mesh',
  async load(sourcePath, _ext, deps) {
    const buffer = await deps.readSourceBuffer(sourcePath)
    try {
      // VTKLoader.parse returns a BufferGeometry, not an Object3D.
      const geometry = new VTKLoader(deps.manager).parse(buffer)
      const group = new THREE.Group()
      group.add(
        new THREE.Mesh(
          geometry,
          new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0.05 })
        )
      )
      return { object: group, kind: 'mesh', metadata: { sourceFormat: 'vtk' } }
    } catch (err) {
      throw new LoadError(
        'decode-failed',
        'The VTK file could not be parsed.',
        err instanceof Error ? err.message : undefined
      )
    }
  },
}

export const amfLoader: LoaderDefinition = {
  id: 'amf',
  extensions: ['amf'],
  kind: 'mesh',
  async load(sourcePath, _ext, deps) {
    const buffer = await deps.readSourceBuffer(sourcePath)
    try {
      // AMFLoader.parse is synchronous and takes the raw ArrayBuffer.
      const object = new AMFLoader(deps.manager).parse(buffer)
      return { object, kind: 'mesh', metadata: { sourceFormat: 'amf' } }
    } catch (err) {
      throw new LoadError(
        'decode-failed',
        'The AMF file could not be parsed.',
        err instanceof Error ? err.message : undefined
      )
    }
  },
}

/** Parse ASCII OFF (Object File Format): vertices + triangle faces. */
export function parseOff(text: string): THREE.BufferGeometry {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'))
  if (lines[0] !== 'OFF') {
    throw new LoadError('sniff-mismatch', 'Not an OFF file (missing OFF header).')
  }
  const counts = lines[1].split(/\s+/).map(Number)
  const [vertexCount, faceCount] = counts
  const positions: number[] = []
  const indices: number[] = []
  for (let i = 0; i < vertexCount; i++) {
    const [x, y, z] = lines[2 + i].split(/\s+/).map(Number)
    positions.push(x, y, z)
  }
  for (let i = 0; i < faceCount; i++) {
    const parts = lines[2 + vertexCount + i].split(/\s+/).map(Number)
    const n = parts[0]
    for (let k = 1; k < n - 1; k++) {
      indices.push(parts[1], parts[1 + k], parts[2 + k])
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

export const offLoader: LoaderDefinition = {
  id: 'off',
  extensions: ['off'],
  kind: 'mesh',
  async load(sourcePath, _ext, deps) {
    const buffer = await deps.readSourceBuffer(sourcePath)
    const geometry = parseOff(new TextDecoder().decode(buffer))
    const group = new THREE.Group()
    group.add(
      new THREE.Mesh(
        geometry,
        new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0.05 })
      )
    )
    return { object: group, kind: 'mesh', metadata: { sourceFormat: 'off' } }
  },
}
