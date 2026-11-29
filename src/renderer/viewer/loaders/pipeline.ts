// runLoadPipeline — the Format Gate as a pure, mockable orchestrator.
// Flow: extension check -> sniff -> budget -> loader -> post-load re-check.
// ViewerApp.loadModel() calls this; loaders never see a file that failed the
// gate. Errors are always LoadError (see formats/loadErrors.ts).

import { gate } from '../../app/formats/formatRegistry'
import { checkPostLoadBudget, type ResourceBudget } from '../../app/formats/budgets'
import { LoadError, asLoadError } from '../../app/formats/loadErrors'
import { resolveLoader, type LoaderDeps, type LoadResult } from './loaderRegistry'

export interface PipelineInput {
  sourcePath: string
  ext: string
  deps: LoaderDeps
  /** Post-load budget for the resolved format's category. */
  budget: ResourceBudget
  /**
   * Optional confirm callback for "warn tier" budgets (large-but-loadable
   * files). Returns false to cancel the load. Without a callback, warn-tier
   * files proceed (block-tier files always throw).
   */
  confirm?: (message: string) => Promise<boolean>
}

interface GeometryCounters {
  isMesh?: boolean
  isPoints?: boolean
  geometry?: {
    attributes?: Record<string, { count: number }>
    index?: { count: number }
  }
}

/** Count points/triangles from real geometry (post-load budget re-check). */
export function countGeometry(root: { traverse: (cb: (o: GeometryCounters) => void) => void }): {
  points: number
  triangles: number
} {
  let points = 0
  let triangles = 0
  root.traverse((child) => {
    const geo = child.geometry
    if (!geo) return
    const pos = geo.attributes?.position
    if (!pos) return
    points += pos.count
    if (child.isMesh) {
      triangles += geo.index ? geo.index.count / 3 : pos.count / 3
    }
  })
  return { points, triangles }
}

/**
 * Read the file once (cached), gate it, then dispatch to the loader. The
 * loader receives a readSourceBuffer returning the SAME buffer — no double
 * read. Post-load, geometry is re-checked against the budget.
 */
export async function runLoadPipeline(input: PipelineInput): Promise<LoadResult> {
  const { sourcePath, ext, deps, budget, confirm } = input
  const normalizedExt = ext.toLowerCase()

  // Single cached read: the gate needs head bytes + size; the loader needs it all.
  let cached: ArrayBuffer | null = null
  const cachedRead = async (): Promise<ArrayBuffer> => {
    if (!cached) cached = await deps.readSourceBuffer(sourcePath)
    return cached
  }

  let buffer: ArrayBuffer
  try {
    buffer = await cachedRead()
  } catch (err) {
    throw new LoadError(
      'sidecar-missing',
      `Could not read file: ${sourcePath}`,
      err instanceof Error ? err.message : undefined
    )
  }

  // 1+2) extension check + content sniff (+ file-size budget tier)
  const headBytes = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 65536))
  const decision = gate(normalizedExt, buffer.byteLength, headBytes, {}, budget)

  if (!decision.ok) {
    if (decision.tier === 'confirm') {
      // Warn tier: large but loadable — honor the confirm callback.
      const proceed = confirm ? await confirm(decision.userMessage) : true
      if (!proceed) {
        throw new LoadError(decision.code, 'Load cancelled.')
      }
    } else {
      throw new LoadError(decision.code, decision.userMessage)
    }
  }

  // 3) dispatch (registry and formatRegistry are startup-asserted to agree)
  const def = resolveLoader(normalizedExt)
  if (!def) {
    throw new LoadError('unsupported-format', `Unsupported format: .${normalizedExt}`)
  }

  const patchedDeps: LoaderDeps = { ...deps, readSourceBuffer: cachedRead }

  let result: LoadResult
  try {
    result = await def.load(sourcePath, normalizedExt, patchedDeps)
  } catch (err) {
    throw asLoadError(err)
  }

  // 4) post-load budget re-check against real geometry
  if (result.object) {
    const actual = countGeometry(result.object)
    const recheck = checkPostLoadBudget(budget, actual)
    if (!recheck.ok) {
      throw new LoadError(recheck.code as LoadError['code'], recheck.message)
    }
  }

  return result
}
