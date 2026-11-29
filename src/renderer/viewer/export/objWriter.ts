// First-party OBJ writer (0.3.3). three.js's OBJExporter emits no `usemtl`
// and no material groups, so DCC imports (Maya) arrive with faces unassigned
// to any material — the MTL exists but nothing references it. This writer:
//   - emits `o`/`usemtl` sections per mesh/material-span,
//   - emits faces as v/vt/vn with correct 1-based cumulative indexing,
//   - bakes world transforms into positions/normals (inverse-transpose for
//     normals via normal matrix),
//   - regenerates an MTL with Kd/Ke/Ns/d plus map_Kd, map_Ke, norm (normal),
//     map_bump, map_Pm (metalness), map_Pr (roughness) — matching what
//     collectTextureExports pulls out of the model.
import * as THREE from 'three'

export interface ObjScenePackage {
  obj: string
  /** '' when the scene has no materials (no MTL should be written). */
  mtl: string
  /** Textures the OBJ/MTL actually reference — package writers prune orphans with this. */
  referencedTextures: Set<THREE.Texture>
}

interface TextureRef {
  relativePath: string
}

/** Sanitize a material/node name for OBJ/MTL and texture file names (shared). */
export function sanitizeName(name: string): string {
  return name.replace(/[^\w.-]+/g, '_') || 'material'
}

/**
 * UV/texture orientation contract (EXP-1 step 4): PNGs are written unflipped;
 * OBJ `vt` (and the FBX/USDC st writers, when they land) must emit v' = 1 − v
 * for textures with flipY === false (glTF-style, top-origin) and v as-is for
 * flipY === true (three-native, bottom-origin). Authority within a material is
 * the base color map (first slot in this order); disagreement is warned, never
 * guessed. Duplicated here (not imported from exportUtils) to avoid a cycle —
 * keep the two lists in sync.
 */
const VT_SLOT_ORDER: string[] = [
  'map',
  'emissiveMap',
  'normalMap',
  'aoMap',
  'metalnessMap',
  'roughnessMap',
  'bumpMap',
  'alphaMap',
  'lightMap',
]

function vtAuthority(
  materials: THREE.Material[],
  onWarning?: (message: string) => void
): { flipY: boolean } {
  let authority: boolean | null = null
  for (const material of materials) {
    const m = material as THREE.MeshStandardMaterial
    const seen = new Set<boolean>()
    for (const key of VT_SLOT_ORDER) {
      const texture = m[key as keyof THREE.MeshStandardMaterial] as THREE.Texture | undefined
      if (!texture || (texture as { isCompressedTexture?: boolean }).isCompressedTexture === true) continue
      if (authority === null) authority = texture.flipY
      seen.add(texture.flipY)
    }
    if (seen.size > 1) {
      onWarning?.(
        `Material '${m.name || 'unnamed'}': texture maps disagree on flipY; ` +
          'UV orientation follows the base color map'
      )
    }
  }
  // No textures → three-native bottom-origin (old behavior, untextured case).
  return { flipY: authority ?? true }
}

export function buildObjScenePackage(
  root: THREE.Object3D,
  textures?: Map<THREE.Texture, TextureRef>,
  options?: { onWarning?: (message: string) => void }
): ObjScenePackage {
  root.updateMatrixWorld(true)

  // Consistent material naming between OBJ sections and the MTL.
  const mtlNames = new Map<THREE.Material, string>()
  const usedNames = new Set<string>()
  const nameOf = (mat: THREE.Material): string => {
    let n = mtlNames.get(mat)
    if (!n) {
      const base = sanitizeName(mat.name)
      n = usedNames.has(base) ? `${base}${usedNames.size}` : base
      usedNames.add(n)
      mtlNames.set(mat, n)
    }
    return n
  }

  const lines: string[] = ['# Exported by AssetViewer 0.3.3']

  let vOffset = 0
  let vtOffset = 0
  let vnOffset = 0
  let meshIndex = 0

  const vertex = new THREE.Vector3()
  const normal = new THREE.Vector3()
  const normalMatrix = new THREE.Matrix3()

  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return
    const geometry = child.geometry as THREE.BufferGeometry
    const positions = geometry.getAttribute('position')
    if (!positions || positions.count === 0) return
    meshIndex++

    const worldMatrix = child.matrixWorld
    normalMatrix.getNormalMatrix(worldMatrix)

    const normals = geometry.getAttribute('normal')
    const uvs = geometry.getAttribute('uv')
    const index = geometry.getIndex()

    const label = child.name ? sanitizeName(child.name) : `mesh_${meshIndex}`
    lines.push(`o ${label}`)

    for (let i = 0; i < positions.count; i++) {
      vertex.fromBufferAttribute(positions, i).applyMatrix4(worldMatrix)
      lines.push(`v ${vertex.x.toFixed(7)} ${vertex.y.toFixed(7)} ${vertex.z.toFixed(7)}`)
    }

    if (normals) {
      for (let i = 0; i < normals.count; i++) {
        normal.fromBufferAttribute(normals, i).applyMatrix3(normalMatrix)
        if (!Number.isFinite(normal.x) || normal.lengthSq() === 0) {
          normal.set(0, 0, 1)
        } else {
          normal.normalize()
        }
        lines.push(`vn ${normal.x.toFixed(6)} ${normal.y.toFixed(6)} ${normal.z.toFixed(6)}`)
      }
    }

    // Material spans: three.js subsets multi-material meshes with groups.
    // Single-material (or ungrouped) geometry is one span over everything.
    const materials = Array.isArray(child.material) ? child.material : [child.material]

    if (uvs) {
      const auth = vtAuthority(
        materials.filter((m): m is THREE.Material => Boolean(m)),
        options?.onWarning
      )
      for (let i = 0; i < uvs.count; i++) {
        const y = uvs.getY(i)
        const v = auth.flipY ? y : 1 - y
        lines.push(`vt ${uvs.getX(i).toFixed(6)} ${v.toFixed(6)}`)
      }
    }

    const total =
      index != null ? index.count : positions.count
    const spans =
      geometry.groups.length > 0
        ? geometry.groups.map((g) => ({ start: g.start, count: g.count, materialIndex: g.materialIndex }))
        : [{ start: 0, count: total, materialIndex: 0 }]

    const faceOf = (iA: number, iB: number, iC: number): string => {
      const a = iA + 1 + vOffset
      const b = iB + 1 + vOffset
      const c = iC + 1 + vOffset
      if (uvs && normals) {
        const at = iA + 1 + vtOffset
        const bt = iB + 1 + vtOffset
        const ct = iC + 1 + vtOffset
        const an = iA + 1 + vnOffset
        const bn = iB + 1 + vnOffset
        const cn = iC + 1 + vnOffset
        return `f ${a}/${at}/${an} ${b}/${bt}/${bn} ${c}/${ct}/${cn}`
      }
      if (normals) {
        const an = iA + 1 + vnOffset
        const bn = iB + 1 + vnOffset
        const cn = iC + 1 + vnOffset
        return `f ${a}//${an} ${b}//${bn} ${c}//${cn}`
      }
      if (uvs) {
        const at = iA + 1 + vtOffset
        const bt = iB + 1 + vtOffset
        const ct = iC + 1 + vtOffset
        return `f ${a}/${at} ${b}/${bt} ${c}/${ct}`
      }
      return `f ${a} ${b} ${c}`
    }

    for (const span of spans) {
      if (span.count === 0) continue
      // three types groups' materialIndex as number | undefined (@types/three
      // BufferGeometry.d.ts:57); treat undefined as "no material" (same as the
      // previous runtime behavior of materials[undefined] → undefined).
      const mat = span.materialIndex === undefined ? undefined : materials[span.materialIndex]
      if (mat) lines.push(`usemtl ${nameOf(mat)}`)
      const end = Math.min(span.start + span.count, total)
      for (let k = span.start; k + 2 < end; k += 3) {
        const iA = index != null ? index.getX(k) : k
        const iB = index != null ? index.getX(k + 1) : k + 1
        const iC = index != null ? index.getX(k + 2) : k + 2
        if (iA >= positions.count || iB >= positions.count || iC >= positions.count) continue
        lines.push(faceOf(iA, iB, iC))
      }
    }

    vOffset += positions.count
    if (normals) vnOffset += normals.count
    if (uvs) vtOffset += uvs.count
  })

  // MTL — built from the materials actually referenced by the OBJ sections.
  const referenced = new Set<THREE.Material>()
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return
    const mats = Array.isArray(child.material) ? child.material : [child.material]
    for (const mat of mats) if (mat) referenced.add(mat)
  })

  const mtlBuild = referenced.size > 0 ? buildMtl([...referenced], mtlNames, textures) : null
  const mtl = mtlBuild?.text ?? ''

  return { obj: lines.join('\n') + '\n', mtl, referencedTextures: mtlBuild?.referenced ?? new Set() }
}

function buildMtl(
  materials: THREE.Material[],
  names: Map<THREE.Material, string>,
  textures?: Map<THREE.Texture, TextureRef>
): { text: string; referenced: Set<THREE.Texture> } {
  const out: string[] = []
  const referenced = new Set<THREE.Texture>()
  // Decision 4 as amended (2026-10-09): OBJ follows the Maya rule 1 unit = 1 cm.
  out.push('# Units: 1 unit = 1 cm (Maya convention)')
  const texPath = (texture: THREE.Texture | null | undefined): string | null => {
    if (!texture || !textures) return null
    return textures.get(texture)?.relativePath.replace(/\\/g, '/') ?? null
  }
  /** Push an MTL line and mark the texture as referenced (no orphan sidecars). */
  const emit = (
    texture: THREE.Texture | null | undefined,
    line: (path: string) => string
  ): void => {
    const p = texPath(texture)
    if (p && texture) {
      out.push(line(p))
      referenced.add(texture)
    }
  }

  for (const material of materials) {
    const m = material as THREE.MeshStandardMaterial
    const name = names.get(material)
    if (!name) continue
    out.push(`newmtl ${name}`)

    const color = m.color ?? new THREE.Color(0.8, 0.8, 0.8)
    out.push(`Ka 0.000000 0.000000 0.000000`)
    out.push(`Kd ${color.r.toFixed(6)} ${color.g.toFixed(6)} ${color.b.toFixed(6)}`)
    const emissive = m.emissive ?? new THREE.Color(0, 0, 0)
    out.push(`Ke ${emissive.r.toFixed(6)} ${emissive.g.toFixed(6)} ${emissive.b.toFixed(6)}`)
    out.push(`Ks 0.000000 0.000000 0.000000`)
    out.push(`Ns ${(((1 - (m.roughness ?? 0.5)) * 1000)).toFixed(3)}`)
    out.push(`d ${(m.opacity ?? 1).toFixed(6)}`)
    out.push(`illum 2`)

    emit(m.map, (p) => `map_Kd ${p}`)
    emit(m.emissiveMap, (p) => `map_Ke ${p}`)
    // Normal map: `norm` is what Maya's own OBJ flow understands; `map_Nm` is
    // the modern interchange keyword (Blender et al.). Same file, two aliases.
    emit(m.normalMap, (p) => `norm ${p}\nmap_Nm ${p}`)
    // Grayscale bump only when there is no dedicated normal map.
    if (!m.normalMap) emit(m.bumpMap, (p) => `map_bump -bm 1.000000 ${p}`)
    // AO: `map_Ka` — the ambient slot is what most OBJ importers accept for
    // an occlusion map in lieu of a standard `map_ao` keyword.
    emit((m as { aoMap?: THREE.Texture }).aoMap, (p) => `map_Ka ${p}`)
    if ((m.metalness ?? 0) > 0) emit(m.metalnessMap, (p) => `map_Pm ${p}`)
    emit(m.roughnessMap, (p) => `map_Pr ${p}`)
    // Alpha mask: `map_d` accompanies the scalar `d`.
    emit((m as { alphaMap?: THREE.Texture }).alphaMap, (p) => `map_d ${p}`)

    out.push('')
  }

  return { text: out.join('\n'), referenced }
}
