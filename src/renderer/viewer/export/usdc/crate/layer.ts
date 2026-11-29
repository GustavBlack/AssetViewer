// SPDX-License-Identifier: MIT
//
// Generic crate layer authoring (USDC-2): prims, attributes, relationships and
// the `primChildren` / `properties` / `apiSchemas` bookkeeping Sdf expects.
// Emits the CrateContents the assembler lays out.
//
// Field order per spec is the order OpenUSD's own writer uses —
// (primChildren, properties), specifier, typeName, then the spec's own fields,
// then apiSchemas — so a crate built here stays field-for-field comparable with
// one OpenUSD writes. The path table is filled in registration order; the PATHS
// section walk is independent of that (it addresses entries by table index),
// which the vendored reader confirms (`this.paths[pathIndex] = path`).

import { buildFieldSets } from './fieldsets.js'
import { FieldType, SPECIFIER_DEF, Variability, type CrateField, type FieldValue } from './fields.js'
import type { CrateContents } from './assembler.js'
import { SpecType, type CrateSpec } from './specs.js'
import type { CratePath } from './paths.js'

/** A prim's own field set, plus the path it lives at. */
interface SpecEntry {
  readonly path: string
  readonly specType: number
  readonly fields: CrateField[]
}

export interface AttributeOptions {
  /** The attribute's `default`. Omit for an output or a connection-only input. */
  readonly value?: FieldValue
  /** USD type name of the attribute (`float`, `token`, `color3f`, `int[]`, …). */
  readonly typeName: string
  /** `interpolation` metadata (`vertex`, `faceVarying`, …). */
  readonly interpolation?: string
  /** Authored `uniform` (SdfVariabilityUniform) instead of varying. */
  readonly uniform?: boolean
  /** Shader/graph connections; the targets must exist in the layer. */
  readonly connections?: readonly string[]
}

export class LayerBuilder {
  private readonly specEntries: SpecEntry[] = []
  private readonly specIndexByPath = new Map<string, SpecEntry>()
  private readonly pathIndices: CratePath[] = []
  private readonly indexByPath = new Map<string, number>()
  private readonly childNames = new Map<string, string[]>()
  private readonly propertyNames = new Map<string, string[]>()
  private readonly apiSchemas = new Map<string, string[]>()
  /** The pseudo-root's metadata lives in its own list until build(). */
  private readonly pseudoRootFields: CrateField[]

  constructor() {
    this.pseudoRootFields = []
    const pseudoRoot: SpecEntry = { path: '/', specType: SpecType.PseudoRoot, fields: this.pseudoRootFields }
    this.specEntries.push(pseudoRoot)
    this.specIndexByPath.set('/', pseudoRoot)
    this.registerPath('/')
  }

  /** Index of `path` in the path table (needed by path list-ops). */
  pathIndex(path: string): number {
    const index = this.indexByPath.get(path)
    if (index === undefined) throw new Error(`USDC layer: '${path}' is not in the path table`)
    return index
  }

  /** Stage metadata authored on the pseudo-root (`defaultPrim`, `upAxis`, …). */
  addStageMetadata(fields: readonly CrateField[]): void {
    this.pseudoRootFields.push(...fields)
  }

  /** Defines a prim; ancestors must already exist (the layer is built top-down). */
  addPrim(path: string, typeName?: string): void {
    if (this.specIndexByPath.has(path)) {
      throw new Error(`USDC layer: prim '${path}' is already defined`)
    }
    // `/A/B/C` sits under `/A/B`; a root-level prim sits under the pseudo-root.
    const slash = path.lastIndexOf('/')
    const parent = slash <= 0 ? '/' : path.slice(0, slash)
    const parentSpec = this.specIndexByPath.get(parent)
    if (parentSpec === undefined) {
      throw new Error(`USDC layer: parent prim '${parent}' of '${path}' is missing`)
    }
    if (parentSpec.specType !== SpecType.Prim && parentSpec.specType !== SpecType.PseudoRoot) {
      throw new Error(`USDC layer: '${parent}' is not a prim`)
    }
    const fields: CrateField[] = [
      { name: 'specifier', value: { kind: 'inlined', type: FieldType.Specifier, value: SPECIFIER_DEF } },
    ]
    if (typeName !== undefined) {
      fields.push({ name: 'typeName', value: { kind: 'token', token: typeName } })
    }
    const entry: SpecEntry = { path, specType: SpecType.Prim, fields }
    this.specEntries.push(entry)
    this.specIndexByPath.set(path, entry)
    this.registerPath(path)
    push(this.childNames, parent, path.slice(slash + 1))
  }

  /** Authors an attribute under `primPath`. */
  addAttribute(primPath: string, name: string, options: AttributeOptions): void {
    const fields: CrateField[] = []
    if (options.value !== undefined) {
      fields.push({ name: 'default', value: options.value })
    }
    if (options.connections !== undefined && options.connections.length > 0) {
      fields.push({ name: 'connectionPaths', value: { kind: 'pathListOp', paths: options.connections } })
    }
    fields.push({ name: 'typeName', value: { kind: 'token', token: options.typeName } })
    if (options.interpolation !== undefined) {
      fields.push({ name: 'interpolation', value: { kind: 'token', token: options.interpolation } })
    }
    if (options.uniform === true) {
      fields.push({
        name: 'variability',
        value: { kind: 'inlined', type: FieldType.Variability, value: Variability.Uniform },
      })
    }
    this.addProperty(primPath, name, SpecType.Attribute, fields)
  }

  /** Authors a relationship (`material:binding`) under `primPath`. */
  addRelationship(primPath: string, name: string, targets: readonly string[]): void {
    for (const target of targets) this.pathIndex(target)
    this.addProperty(primPath, name, SpecType.Relationship, [
      { name: 'targetPaths', value: { kind: 'pathListOp', paths: targets } },
      // usdShade authors its relationships uniform; mirrored here.
      {
        name: 'variability',
        value: { kind: 'inlined', type: FieldType.Variability, value: Variability.Uniform },
      },
    ])
  }

  /** Adds an entry to the prim's `apiSchemas` (prepended-list form). */
  addApiSchema(primPath: string, token: string): void {
    this.requireSpec(primPath)
    push(this.apiSchemas, primPath, token)
  }

  /** Whether `path` is a prim in this layer. */
  hasPrim(path: string): boolean {
    return this.specIndexByPath.get(path)?.specType === SpecType.Prim
  }

  /** The CrateContents the assembler lays out. */
  build(): CrateContents {
    const fields: CrateField[] = []
    const runs: number[][] = []
    const specs: CrateSpec[] = []

    for (const entry of this.specEntries) {
      const run: number[] = []
      const pushField = (field: CrateField): void => {
        fields.push(field)
        run.push(fields.length - 1)
      }
      if (entry.specType === SpecType.Prim || entry.specType === SpecType.PseudoRoot) {
        const children = this.childNames.get(entry.path)
        if (children !== undefined && children.length > 0) {
          pushField({ name: 'primChildren', value: { kind: 'tokenVector', tokens: children } })
        }
        const properties = this.propertyNames.get(entry.path)
        if (properties !== undefined && properties.length > 0) {
          pushField({ name: 'properties', value: { kind: 'tokenVector', tokens: properties } })
        }
      }
      for (const field of entry.fields) pushField(field)
      const api = this.apiSchemas.get(entry.path)
      if (api !== undefined && api.length > 0) {
        pushField({ name: 'apiSchemas', value: { kind: 'tokenListOp', tokens: api } })
      }
      runs.push(run)
      specs.push({ pathIndex: 0, fieldSetIndex: 0, specType: entry.specType })
    }

    const { values, starts } = buildFieldSets(runs)
    for (let i = 0; i < specs.length; i++) {
      specs[i] = {
        pathIndex: this.pathIndex(this.specEntries[i].path),
        fieldSetIndex: starts[i],
        specType: this.specEntries[i].specType,
      }
    }

    return {
      fields,
      fieldSets: values,
      paths: this.pathIndices,
      pathTableSize: this.pathIndices.length,
      specs,
    }
  }

  private addProperty(primPath: string, name: string, specType: number, fields: CrateField[]): void {
    this.requireSpec(primPath)
    const path = `${primPath === '/' ? '' : primPath}.${name}`
    if (this.specIndexByPath.has(path)) {
      throw new Error(`USDC layer: property '${path}' is already defined`)
    }
    const entry: SpecEntry = { path, specType, fields }
    this.specEntries.push(entry)
    this.specIndexByPath.set(path, entry)
    this.registerPath(path)
    push(this.propertyNames, primPath, name)
  }

  private requireSpec(path: string): SpecEntry {
    const entry = this.specIndexByPath.get(path)
    if (entry === undefined) throw new Error(`USDC layer: no prim spec at '${path}'`)
    return entry
  }

  private registerPath(path: string): number {
    const existing = this.indexByPath.get(path)
    if (existing !== undefined) return existing
    const index = this.pathIndices.length
    this.pathIndices.push({ index, path })
    this.indexByPath.set(path, index)
    return index
  }
}

/** Appends a value to `key`'s list, creating the list on first use. */
function push(map: Map<string, string[]>, key: string, value: string): void {
  const list = map.get(key)
  if (list === undefined) map.set(key, [value])
  else list.push(value)
}
