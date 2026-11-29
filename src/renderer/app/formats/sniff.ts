// Magic-byte sniffing — "extension is a hint, content is the verdict".
// All sniffs are pure byte functions, fully unit-testable without Electron.
// A mismatch produces LoadError('sniff-mismatch') at the gate, with the real
// detected type named when known.

/** Known magic signatures, in detection order. */
interface MagicEntry {
  formatLabel: string
  test: (bytes: Uint8Array) => boolean
}

const text = (bytes: Uint8Array, max = 4096): string => {
  const slice = bytes.subarray(0, Math.min(bytes.length, max))
  try {
    // 0.3.3: windows-1252 decodes U+FEFF (UTF-8 BOM) to \uFEFF too, so strip
    // it here — every text sniff below assumes visible-text starts the head.
    const decoded = new TextDecoder('utf-8', { fatal: false }).decode(slice)
    return decoded.replace(/^\uFEFF/, '')
  } catch {
    return ''
  }
}

const startsWith = (bytes: Uint8Array, magic: string, offset = 0): boolean => {
  if (bytes.length < offset + magic.length) return false
  for (let i = 0; i < magic.length; i++) {
    if (bytes[offset + i] !== magic.charCodeAt(i)) return false
  }
  return true
}

/** AMF may be zipped (entry in local header area) or plain XML. */
const isAmf = (bytes: Uint8Array): boolean => {
  if (startsWith(bytes, 'PK\x03\x04')) {
    return text(bytes, 65536).includes('<amf')
  }
  return text(bytes, 256).includes('<amf')
}

const MAGIC: MagicEntry[] = [
  { formatLabel: 'glTF Binary (GLB)', test: (b) => startsWith(b, 'glTF') },
  { formatLabel: 'ZIP archive (3MF/AMF)', test: (b) => startsWith(b, 'PK\x03\x04') },
  { formatLabel: 'LAS lidar point cloud', test: (b) => startsWith(b, 'LASF') },
  {
    formatLabel: 'FBX (binary)',
    test: (b) => startsWith(b, 'Kaydara FBX Binary'),
  },
  { formatLabel: 'VTK dataset', test: (b) => text(b).startsWith('# vtk') },
  { formatLabel: 'VRML scene', test: (b) => text(b).startsWith('#VRML') },
  {
    formatLabel: 'OFF mesh',
    test: (b) => text(b, 8).startsWith('OFF') || text(b, 8).startsWith('COFF'),
  },
  { formatLabel: 'PLY', test: (b) => text(b).trimStart().startsWith('ply') },
  { formatLabel: 'Collada (DAE)', test: (b) => text(b).includes('<COLLADA') },
  { formatLabel: 'IFC (BIM)', test: (b) => /ISO-10303-21[\s\S]*IFC/i.test(text(b, 2048)) },
  {
    formatLabel: 'STEP',
    test: (b) => text(b).includes('ISO-10303'),
  },
  { formatLabel: 'IGES', test: (b) => text(b, 200).includes('S      1') },
  { formatLabel: 'AMF', test: (b) => isAmf(b) },
  {
    formatLabel: 'DXF drawing',
    test: (b) => text(b, 256).includes('SECTION'),
  },
  { formatLabel: 'FBX (ASCII)', test: (b) => text(b, 64).includes('; FBX') },
]

/** Best-effort identification of a file's real type (for mismatch messages). */
export function detect(bytes: Uint8Array): string | undefined {
  for (const entry of MAGIC) {
    if (entry.test(bytes)) return entry.formatLabel
  }
  return undefined
}

export interface SniffResult {
  ok: boolean
  /** What the content actually looks like, when detectable. */
  detected?: string
  reason?: string
}

/**
 * Verify that the file content matches what the extension promises.
 * Permissive for formats without reliable magic (OBJ, USD*, binary STL):
 * those pass the gate and their parsers own validation.
 */
export function sniffFile(ext: string, bytes: Uint8Array): SniffResult {
  const e = ext.toLowerCase()
  const head = text(bytes)

  switch (e) {
    case 'glb':
      return startsWith(bytes, 'glTF')
        ? { ok: true }
        : { ok: false, detected: detect(bytes), reason: 'GLB files must start with the glTF magic.' }

    case 'gltf':
      return head.trimStart().startsWith('{')
        ? { ok: true }
        : { ok: false, detected: detect(bytes), reason: 'glTF files must be JSON text.' }

    case 'ply':
      return head.trimStart().startsWith('ply')
        ? { ok: true }
        : { ok: false, detected: detect(bytes), reason: 'PLY files must start with the ply magic.' }

    case 'stl': {
      // ASCII STL starts with "solid"; binary STL is headerless — accept if
      // either the magic is present OR the content matches no known format.
      const t = text(bytes, 64)
      if (t.trimStart().startsWith('solid') || !detect(bytes)) return { ok: true }
      return { ok: false, detected: detect(bytes), reason: 'Not a valid STL file.' }
    }

    case '3mf':
      if (startsWith(bytes, 'PK\x03\x04')) {
        const dir = text(bytes, 65536)
        if (dir.includes('3dmodel.model') || dir.includes('3D/')) return { ok: true }
        return {
          ok: false,
          detected: 'ZIP archive',
          reason: 'This zip is not a 3MF package (missing 3D/3dmodel.model).',
        }
      }
      return { ok: false, detected: detect(bytes), reason: '3MF files are zip packages.' }

    case 'dae':
      return head.includes('<COLLADA')
        ? { ok: true }
        : { ok: false, detected: detect(bytes), reason: 'Collada files must contain a <COLLADA> root.' }

    case '3ds':
      // 3DS chunks begin 0x4D 0x4D (MM little-endian). No text magic.
      return bytes.length >= 2 && bytes[0] === 0x4d && bytes[1] === 0x4d
        ? { ok: true }
        : { ok: false, detected: detect(bytes), reason: 'Not a valid 3DS file.' }

    case 'fbx':
      return startsWith(bytes, 'Kaydara FBX Binary') || text(bytes, 64).includes('; FBX')
        ? { ok: true }
        : { ok: false, detected: detect(bytes), reason: 'Not a valid FBX file.' }

    case 'las':
    case 'laz':
      return startsWith(bytes, 'LASF')
        ? { ok: true }
        : { ok: false, detected: detect(bytes), reason: 'LAS/LAZ files must start with the LASF magic.' }

    case 'step':
    case 'stp':
      return head.includes('ISO-10303')
        ? { ok: true }
        : { ok: false, detected: detect(bytes), reason: 'STEP files must contain the ISO-10303 header.' }

    case 'iges':
    case 'igs':
      return text(bytes, 200).includes('S      1')
        ? { ok: true }
        : { ok: false, detected: detect(bytes), reason: 'IGES files must start with the S1 record.' }

    case 'ifc':
      return /ISO-10303-21/i.test(head) && head.toUpperCase().includes('IFC')
        ? { ok: true }
        : { ok: false, detected: detect(bytes), reason: 'IFC files must contain the ISO-10303-21 IFC header.' }

    case 'dxf':
      return text(bytes, 256).includes('SECTION')
        ? { ok: true }
        : { ok: false, detected: detect(bytes), reason: 'Not a valid DXF file.' }

    case 'vrml':
    case 'wrl':
      return text(bytes, 64).startsWith('#VRML')
        ? { ok: true }
        : { ok: false, detected: detect(bytes), reason: 'VRML files must start with #VRML.' }

    case 'vtk':
      return text(bytes, 64).startsWith('# vtk')
        ? { ok: true }
        : { ok: false, detected: detect(bytes), reason: 'VTK files must start with "# vtk".' }

    case 'off':
      return text(bytes, 8).startsWith('OFF') || text(bytes, 8).startsWith('COFF')
        ? { ok: true }
        : { ok: false, detected: detect(bytes), reason: 'OFF files must start with the OFF magic.' }

    case 'amf':
      return isAmf(bytes)
        ? { ok: true }
        : { ok: false, detected: detect(bytes), reason: 'AMF files must contain an <amf> root (plain or zipped).' }

    case 'splat':
      // Headerless binary: no magic exists. Size validation happens in the
      // parser (32 bytes per splat); the gate only requires non-trivial size.
      return bytes.length >= 32
        ? { ok: true }
        : { ok: false, reason: 'Not a valid splat file (too small).' }

    // Formats without reliable magic — the parser owns validation.
    case 'obj':
    case 'usd':
    case 'usda':
    case 'usdc':
    case 'usdz':
      return { ok: true }

    default:
      return { ok: false, reason: `Unknown format: .${ext}` }
  }
}
