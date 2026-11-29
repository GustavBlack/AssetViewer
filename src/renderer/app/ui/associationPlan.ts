// 0.5.1: the rules behind the Settings > File associations list, kept free of
// DOM and IPC so they can be unit-tested.
//
// The model is additive only: the list marks which types to ADD. Nothing here
// (or anywhere in the app) releases a type; that is done in Windows Settings >
// Apps > Default apps, or in the other app.

export interface AssociationFamilyInfo {
  id: string
  label: string
  extensions: string[]
}

/** Per-extension registry state as the main process reports it:
 *  'ours' | 'none' | `other:<ProgID>`. After normaliseStates() an extension
 *  may also be 'installed' (see below). */
export type ExtensionStates = Record<string, string>

/**
 * The ProgID the NSIS installer registers for every extension: the `name` of
 * the fileAssociations entry in electron-builder.yml (a test keeps the two in
 * step). The main process only recognises the app's own `AssetViewer.<ext>`
 * ProgIDs as 'ours', so an association made by the installer arrives here as
 * `other:AssetViewer Model`. It is AssetViewer's, not another app's.
 */
export const INSTALLER_PROGID = 'AssetViewer Model'

/** The state of an extension the installer associated, seen from a copy of the
 *  app that is not the installed one: AssetViewer opens it, but not this exe. */
export const INSTALLED_COPY = 'installed'

export type AppMode = 'Portable' | 'macOS' | 'Development' | 'Installed'

/** How this copy of the app is running, from the main process's about info. */
export function appMode(info: { portable: boolean; platform: string; exePath: string }): AppMode {
  if (info.portable) return 'Portable'
  if (info.platform === 'darwin') return 'macOS'
  return info.exePath.includes('node_modules') ? 'Development' : 'Installed'
}

/**
 * Re-read the installer's associations as what they are. In the installed
 * build they are this app's own, so 'ours'. In any other copy (portable,
 * development) they open the installed AssetViewer: 'installed'.
 */
export function normaliseStates(states: ExtensionStates, runningInstalledBuild: boolean): ExtensionStates {
  const out: ExtensionStates = {}
  for (const [ext, state] of Object.entries(states)) {
    out[ext] = state === `other:${INSTALLER_PROGID}` ? (runningInstalledBuild ? 'ours' : INSTALLED_COPY) : state
  }
  return out
}

export type AssociationOwnership = 'owned' | 'mixed' | 'installed' | 'other' | 'none'

/**
 * A family's ownership from its extensions' (normalised) states.
 *  - owned:     every extension is ours
 *  - mixed:     some, but not all, are ours
 *  - other:     none are ours and at least one belongs to another app
 *  - installed: none are ours or another app's, and at least one opens the
 *               installed copy of AssetViewer
 *  - none:      nothing is set
 */
export function familyOwnership(extensions: string[], states: ExtensionStates): AssociationOwnership {
  if (extensions.length === 0) return 'none'
  const values = extensions.map((ext) => states[ext] ?? 'none')
  const ours = values.filter((v) => v === 'ours').length
  if (ours === values.length) return 'owned'
  if (ours > 0) return 'mixed'
  if (values.some((v) => v.startsWith('other:'))) return 'other'
  return values.includes(INSTALLED_COPY) ? 'installed' : 'none'
}

/** True when applying this family would replace another app's association. */
export function takesFromAnotherApp(extensions: string[], states: ExtensionStates): boolean {
  return extensions.some((ext) => (states[ext] ?? 'none').startsWith('other:'))
}

export interface PendingAssociations {
  /** Families to apply, in list order. Never includes a fully owned family. */
  add: string[]
  /** The subset of `add` that takes at least one extension from another app. */
  takeover: string[]
  /**
   * Fully owned families to write again, so that they point at the copy that
   * is running (after it was moved, say). Empty unless asked for. Still
   * additive: it only rewrites entries that are already AssetViewer's.
   */
  reapply: string[]
}

export function pendingAssociations(
  families: AssociationFamilyInfo[],
  states: ExtensionStates,
  checkedIds: Iterable<string>,
  options: { reapplyOwned?: boolean } = {}
): PendingAssociations {
  const checked = new Set(checkedIds)
  const add: string[] = []
  const takeover: string[] = []
  const reapply: string[] = []
  for (const family of families) {
    if (familyOwnership(family.extensions, states) === 'owned') {
      if (options.reapplyOwned) reapply.push(family.id)
      continue
    }
    if (!checked.has(family.id)) continue
    add.push(family.id)
    if (takesFromAnotherApp(family.extensions, states)) takeover.push(family.id)
  }
  return { add, takeover, reapply }
}

/** How many fully owned families there are (what "Re-apply owned" would cover). */
export function ownedCount(families: AssociationFamilyInfo[], states: ExtensionStates): number {
  return families.filter((f) => familyOwnership(f.extensions, states) === 'owned').length
}

export interface StatusLine {
  tone: 'neutral' | 'warn' | 'ok' | 'error'
  text: string
}

const types = (n: number): string => `${n} ${n === 1 ? 'type' : 'types'}`

/** The always-visible line beside the Add button. */
export function pendingSummary(pending: PendingAssociations): StatusLine & { canApply: boolean } {
  if (pending.add.length === 0 && pending.reapply.length === 0) {
    return { tone: 'neutral', text: 'Nothing to add.', canApply: false }
  }
  const parts: string[] = []
  if (pending.add.length > 0) parts.push(`${types(pending.add.length)} to add.`)
  if (pending.takeover.length > 0) {
    parts.push(
      `${pending.takeover.length} will be taken from another app.`,
      'AssetViewer does not remember the previous app.'
    )
  }
  if (pending.reapply.length > 0) parts.push(`${types(pending.reapply.length)} to re-apply to this copy.`)
  return { tone: pending.takeover.length > 0 ? 'warn' : 'neutral', text: parts.join(' '), canApply: true }
}

/** The note shown after an apply. `failedEntries` counts registry entries. */
export function applyResultSummary(addedTypes: number, failedEntries: number, reappliedTypes = 0): StatusLine {
  if (failedEntries === 0) {
    if (addedTypes === 0 && reappliedTypes > 0) {
      return { tone: 'ok', text: `Re-applied ${types(reappliedTypes)} to this copy.` }
    }
    const also = reappliedTypes > 0 ? ` and re-applied ${reappliedTypes}` : ''
    return { tone: 'ok', text: `Added ${types(addedTypes)}${also}. Windows may ask once per file type.` }
  }
  return {
    tone: 'error',
    text:
      `${failedEntries} ${failedEntries === 1 ? 'entry' : 'entries'} failed. ` +
      'Another app or a policy may own them.',
  }
}

/** Asset representations in the app's own order, then a catch-all. */
export const ASSOCIATION_GROUPS: ReadonlyArray<{ key: string; label: string }> = [
  { key: 'mesh', label: 'Mesh' },
  { key: 'scene', label: 'Scene' },
  { key: 'cad', label: 'CAD' },
  { key: 'point-cloud', label: 'Point cloud' },
  { key: 'splat', label: 'Splat' },
  { key: 'other', label: 'Other' },
]

export interface AssociationGroup {
  key: string
  label: string
  families: AssociationFamilyInfo[]
}

/**
 * Group families by the category of their first extension. A family whose
 * extension has no category lands in "Other", so nothing can disappear.
 * Empty groups are omitted.
 */
export function groupFamilies(
  families: AssociationFamilyInfo[],
  categoryOf: (extension: string) => string | undefined
): AssociationGroup[] {
  const known = new Set(ASSOCIATION_GROUPS.map((g) => g.key))
  const buckets = new Map<string, AssociationFamilyInfo[]>()
  for (const family of families) {
    const category = family.extensions.length > 0 ? categoryOf(family.extensions[0]) : undefined
    const key = category !== undefined && known.has(category) ? category : 'other'
    const bucket = buckets.get(key)
    if (bucket) bucket.push(family)
    else buckets.set(key, [family])
  }
  return ASSOCIATION_GROUPS.filter((g) => buckets.has(g.key)).map((g) => ({
    key: g.key,
    label: g.label,
    families: buckets.get(g.key)!,
  }))
}
