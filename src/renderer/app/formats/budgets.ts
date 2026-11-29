// Resource budgets — decide limits BEFORE parsing, not after an OOM.
// The gate (pipeline.ts) checks budgets pre-parse from headers wherever a
// format exposes counts, and re-checks post-load from real geometry.

export interface ResourceBudget {
  /** File size above which the user gets a "large file" confirm dialog. */
  warnFileBytes?: number
  /** File size above which the load is refused outright. */
  maxFileBytes?: number
  /** Point-cloud / splat formats: maximum in-memory points. */
  maxPoints?: number
  /** Mesh / CAD formats: maximum post-load triangles. */
  maxTriangles?: number
}

export type BudgetCheckInput = {
  fileBytes?: number
  headerPoints?: number
  headerTriangles?: number
}

export type BudgetCheckResult =
  | { ok: true }
  | { ok: false; tier: 'warn' | 'confirm' | 'block'; code: string; message: string }

// Category defaults (per-format descriptors may override). Generous but finite:
// the viewer must stay responsive; streaming arrives in 0.4.0.
export const DEFAULT_BUDGETS: Required<Pick<ResourceBudget, 'warnFileBytes' | 'maxFileBytes'>> = {
  warnFileBytes: 256 * 1024 * 1024, // 256 MB
  maxFileBytes: 1024 * 1024 * 1024, // 1 GB
}

export const POINT_CLOUD_BUDGET: ResourceBudget = { ...DEFAULT_BUDGETS, maxPoints: 8_000_000 }
export const SPLAT_BUDGET: ResourceBudget = { ...DEFAULT_BUDGETS, maxPoints: 10_000_000 }
export const MESH_BUDGET: ResourceBudget = { ...DEFAULT_BUDGETS, maxTriangles: 12_000_000 }
export const CAD_BUDGET: ResourceBudget = { ...DEFAULT_BUDGETS, maxTriangles: 12_000_000 }

function fmt(n: number): string {
  return n.toLocaleString()
}

/**
 * Check a budget against pre-parse facts (file size, header-declared counts).
 * Returns ok, or the highest-severity violation with a user-facing message.
 */
export function checkBudget(budget: ResourceBudget, input: BudgetCheckInput): BudgetCheckResult {
  const { fileBytes, headerPoints, headerTriangles } = input

  if (budget.maxFileBytes !== undefined && fileBytes !== undefined && fileBytes > budget.maxFileBytes) {
    return {
      ok: false,
      tier: 'block',
      code: 'too-large',
      message: `This file is ${fmt(fileBytes)} bytes — beyond the ${fmt(budget.maxFileBytes)}-byte limit for in-memory viewing.`,
    }
  }
  if (budget.maxPoints !== undefined && headerPoints !== undefined && headerPoints > budget.maxPoints) {
    return {
      ok: false,
      tier: 'block',
      code: 'too-many-points',
      message: `This file declares ${fmt(headerPoints)} points — beyond the ${fmt(budget.maxPoints)}-point limit for in-memory viewing (streaming arrives in a future version).`,
    }
  }
  if (budget.maxTriangles !== undefined && headerTriangles !== undefined && headerTriangles > budget.maxTriangles) {
    return {
      ok: false,
      tier: 'block',
      code: 'too-many-triangles',
      message: `This file declares ${fmt(headerTriangles)} triangles — beyond the ${fmt(budget.maxTriangles)}-triangle limit for in-memory viewing.`,
    }
  }
  if (budget.warnFileBytes !== undefined && fileBytes !== undefined && fileBytes > budget.warnFileBytes) {
    return {
      ok: false,
      tier: 'confirm',
      code: 'too-large',
      message: `This file is large (${fmt(fileBytes)} bytes). Loading may take a while and use significant memory. Continue?`,
    }
  }
  return { ok: true }
}

/**
 * Post-load re-check against real geometry — for parsers that don't expose
 * counts in headers. Catches header liars and CAD tessellation blowups.
 */
export function checkPostLoadBudget(
  budget: ResourceBudget,
  actual: { points?: number; triangles?: number }
): BudgetCheckResult {
  if (budget.maxPoints !== undefined && actual.points !== undefined && actual.points > budget.maxPoints) {
    return {
      ok: false,
      tier: 'block',
      code: 'too-many-points',
      message: `This asset contains ${fmt(actual.points)} points — beyond the ${fmt(budget.maxPoints)}-point limit.`,
    }
  }
  if (
    budget.maxTriangles !== undefined &&
    actual.triangles !== undefined &&
    actual.triangles > budget.maxTriangles
  ) {
    return {
      ok: false,
      tier: 'block',
      code: 'too-many-triangles',
      message: `This asset contains ${fmt(actual.triangles)} triangles — beyond the ${fmt(budget.maxTriangles)}-triangle limit.`,
    }
  }
  return { ok: true }
}
