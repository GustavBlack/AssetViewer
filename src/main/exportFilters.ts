// Pure export save-dialog filters (EXP-0). No `electron` import — this table is
// unit-tested in Node (tests/exportFormats.test.ts) and consumed by
// src/main/exportFile.ts. `ExportFileFilter` is structurally identical to
// Electron.FileFilter, so it passes straight into dialog options.
import type { ExportFormat } from '../renderer/viewer/export/format'

export interface ExportFileFilter {
  name: string
  extensions: string[]
}

export const EXPORT_FILTERS: Record<ExportFormat, ExportFileFilter> = {
  glb: { name: 'GLB Model', extensions: ['glb'] },
  obj: { name: 'OBJ Model', extensions: ['obj'] },
  fbx: { name: 'FBX Model', extensions: ['fbx'] },
  usd: { name: 'USD Scene (ASCII)', extensions: ['usd'] },
  usdc: { name: 'USD Scene (Crate, binary)', extensions: ['usdc'] },
  usdz: { name: 'USDZ Archive', extensions: ['usdz'] },
  stl: { name: 'STL Model (geometry only)', extensions: ['stl'] },
  ply: { name: 'PLY Model', extensions: ['ply'] },
}
