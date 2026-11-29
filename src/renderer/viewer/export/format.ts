// Single source of truth for export formats (EXP-0). This replaces the copies
// that lived in ModelExporter.ts, main/exportFile.ts and preload/index.ts
// (inline ×3). Consumers re-export the type for backwards compatibility; the
// definition lives only here (registrationMatrix philosophy).
export type ExportFormat = 'glb' | 'obj' | 'fbx' | 'usd' | 'usdc' | 'usdz' | 'stl' | 'ply'

/** Options threaded from the UI into exporters (FBX-4 texture-mode menu). */
export interface ExportOptions {
  /** FBX texture handling: embedded Video content (single file) vs package folder. */
  embedTextures?: boolean
}
