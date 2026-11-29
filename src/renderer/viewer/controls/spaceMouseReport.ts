// 0.6.0: SpaceMouse HID reports → six axis values and the pressed buttons.
//
// Pure (no DOM, no three). The layout is read from the device's own HID
// descriptor, which WebHID hands over already parsed (`HIDDevice.collections`),
// so no per-product byte offsets are hard-coded: a model that puts rotation in
// its own report, or adds buttons, describes that itself.
//
// What a 3Dconnexion 6DOF device looks like, from the descriptor of the unit
// this was built against (SpaceMouse Pro Wireless, cabled, 0x256F:0xC631;
// plannedUpdates/0.6.0/spike/capture-2026-11-20-c631-descriptor.log):
//
//   top-level collection   usage page 0x01 (Generic Desktop), usage 0x08
//                          (Multi-axis Controller)
//   input report 1         X, Y, Z, Rx, Ry, Rz (usages 0x30..0x35), each a
//                          signed 16-bit field, logical range −350..350,
//                          little-endian, in that order: 12 data bytes
//   input report 3         buttons: one bit per button, button usage N at bit
//                          N−1, constant padding in the gaps (this unit:
//                          1 MENU, 2 FIT, 3 T, 5 R, 6 F, 9 roll, 13–16 keys
//                          1–4, 23–27 Esc/Alt/Shift/Ctrl/rotation lock)
//   input report 22, 23    vendor data and battery level (not read)
//   output report 4        LED (not written)
//
// Older wired models (SpaceNavigator, SpaceMouse Compact, SpaceMouse Pro)
// send translation in report 1 and rotation in report 2, 6 data bytes each.
// Both shapes fall out of the same descriptor walk; the controller merges
// whatever axes a report carries. The byte order inside a field and the
// absence of the report-id byte follow WebHID (`event.data` starts after it).
//
// Device axes, as 3Dconnexion defines them: X to the right, Y toward the user,
// Z down; Rx / Ry / Rz are right-handed rotations about those. Turning them
// into camera motion is spaceMouseMath.ts's job.

/** WebHID's `HIDReportItem`, the fields read here. */
export interface HidReportItemLike {
  usages?: readonly number[]
  usageMinimum?: number
  usageMaximum?: number
  isRange?: boolean
  reportSize?: number
  reportCount?: number
  logicalMinimum?: number
  logicalMaximum?: number
  isConstant?: boolean
}

/** WebHID's `HIDReportInfo`. */
export interface HidReportInfoLike {
  reportId?: number
  items?: readonly HidReportItemLike[]
}

/** WebHID's `HIDCollectionInfo`. */
export interface HidCollectionLike {
  usagePage?: number
  usage?: number
  inputReports?: readonly HidReportInfoLike[]
  children?: readonly HidCollectionLike[]
}

export const AXIS_COUNT = 6
/** Index into the axis array. */
export const AXIS = { X: 0, Y: 1, Z: 2, RX: 3, RY: 4, RZ: 5 } as const

const PAGE_GENERIC_DESKTOP = 0x01
const USAGE_MULTI_AXIS_CONTROLLER = 0x08
const USAGE_X = 0x30
const PAGE_BUTTON = 0x09

/** The range every known model declares; used when a descriptor omits it. */
export const DEFAULT_AXIS_RANGE = 350

export interface AxisField {
  /** 0..5 = X, Y, Z, Rx, Ry, Rz. */
  axis: number
  reportId: number
  bitOffset: number
  bitSize: number
  min: number
  max: number
}

export interface ButtonField {
  /** HID button usage, 1-based (2 = FIT / the right button of two-button models). */
  button: number
  reportId: number
  bitOffset: number
}

export interface SpaceMouseLayout {
  axes: AxisField[]
  buttons: ButtonField[]
}

/** The button every model uses for "fit" (see the header and spaceMouseController). */
export const BUTTON_FIT = 2

function collectMultiAxis(collections: readonly HidCollectionLike[], out: HidCollectionLike[]): void {
  for (const collection of collections) {
    if (collection.usagePage === PAGE_GENERIC_DESKTOP && collection.usage === USAGE_MULTI_AXIS_CONTROLLER) {
      out.push(collection)
    }
    if (collection.children) collectMultiAxis(collection.children, out)
  }
}

function collectReports(collection: HidCollectionLike, out: Map<number, HidReportInfoLike>): void {
  for (const report of collection.inputReports ?? []) {
    const id = report.reportId ?? 0
    if (!out.has(id)) out.set(id, report)
  }
  for (const child of collection.children ?? []) collectReports(child, out)
}

/**
 * The report layout of a 6DOF device, or null when the collections do not
 * describe one. "Is a 6DOF device" means: a Multi-axis Controller collection
 * whose input reports declare all six of X, Y, Z, Rx, Ry, Rz. That is the
 * shape check that keeps other products of the same vendor out.
 */
export function layoutFromCollections(collections: readonly HidCollectionLike[]): SpaceMouseLayout | null {
  const multiAxis: HidCollectionLike[] = []
  collectMultiAxis(collections, multiAxis)
  if (multiAxis.length === 0) return null

  const reports = new Map<number, HidReportInfoLike>()
  for (const collection of multiAxis) collectReports(collection, reports)

  const axes = new Map<number, AxisField>()
  const buttons = new Map<number, ButtonField>()
  for (const [reportId, report] of reports) {
    let bit = 0
    for (const item of report.items ?? []) {
      const size = item.reportSize ?? 0
      const count = item.reportCount ?? 0
      if (size <= 0 || count <= 0) continue
      if (item.isConstant) {
        bit += size * count
        continue
      }
      for (let i = 0; i < count; i++) {
        const fieldBit = bit + i * size
        let usage: number | undefined
        if (item.isRange && item.usageMinimum !== undefined) {
          usage = Math.min(item.usageMinimum + i, item.usageMaximum ?? item.usageMinimum + i)
        } else if (item.usages && item.usages.length > 0) {
          usage = item.usages[Math.min(i, item.usages.length - 1)]
        }
        if (usage === undefined) continue
        const page = usage >>> 16
        const id = usage & 0xffff
        if (page === PAGE_GENERIC_DESKTOP && id >= USAGE_X && id < USAGE_X + AXIS_COUNT) {
          const axis = id - USAGE_X
          if (!axes.has(axis)) {
            const min = item.logicalMinimum ?? -DEFAULT_AXIS_RANGE
            const max = item.logicalMaximum ?? DEFAULT_AXIS_RANGE
            axes.set(axis, {
              axis,
              reportId,
              bitOffset: fieldBit,
              bitSize: size,
              // A descriptor that declares no usable range gets the usual one.
              min: max > min ? min : -DEFAULT_AXIS_RANGE,
              max: max > min ? max : DEFAULT_AXIS_RANGE,
            })
          }
        } else if (page === PAGE_BUTTON && id >= 1 && size === 1) {
          if (!buttons.has(id)) buttons.set(id, { button: id, reportId, bitOffset: fieldBit })
        }
      }
      bit += size * count
    }
  }

  if (axes.size !== AXIS_COUNT) return null
  return {
    axes: [...axes.values()].sort((a, b) => a.axis - b.axis),
    buttons: [...buttons.values()].sort((a, b) => a.button - b.button),
  }
}

/**
 * The layout every known model follows, for a device whose descriptor could
 * not be read: 16-bit axes in report 1 (and report 2 when split), button N at
 * bit N−1 of report 3.
 */
export function fallbackLayout(rotation: 'combined' | 'split'): SpaceMouseLayout {
  const axes: AxisField[] = []
  for (let axis = 0; axis < AXIS_COUNT; axis++) {
    const isRotation = axis >= 3
    const split = rotation === 'split' && isRotation
    axes.push({
      axis,
      reportId: split ? 2 : 1,
      bitOffset: (split ? axis - 3 : axis) * 16,
      bitSize: 16,
      min: -DEFAULT_AXIS_RANGE,
      max: DEFAULT_AXIS_RANGE,
    })
  }
  const buttons: ButtonField[] = []
  for (let button = 1; button <= 32; button++) buttons.push({ button, reportId: 3, bitOffset: button - 1 })
  return { axes, buttons }
}

/** `DataView`, the part read here. */
export interface ReportData {
  byteLength: number
  getUint8(byteOffset: number): number
}

/** A little-endian bit field, or null when the report is too short for it. */
function readField(data: ReportData, bitOffset: number, bitSize: number, signed: boolean): number | null {
  if (bitSize <= 0 || bitSize > 32) return null
  if (bitOffset + bitSize > data.byteLength * 8) return null
  let value = 0
  for (let i = 0; i < bitSize; i++) {
    const bit = bitOffset + i
    if ((data.getUint8(bit >> 3) >> (bit & 7)) & 1) value += 2 ** i
  }
  if (signed && value >= 2 ** (bitSize - 1)) value -= 2 ** bitSize
  return value
}

export interface SpaceMouseRaw {
  /** X, Y, Z, Rx, Ry, Rz in device counts (about −350..350). */
  axes: number[]
  /** Pressed buttons, by HID button usage. */
  buttons: Set<number>
}

export function emptyRaw(): SpaceMouseRaw {
  return { axes: [0, 0, 0, 0, 0, 0], buttons: new Set() }
}

/**
 * Fold one input report into `raw`. Only the axes and buttons that this
 * report carries change, so a model that splits translation and rotation over
 * two reports builds up the full state across them. Returns what changed.
 */
export function applyReport(
  layout: SpaceMouseLayout,
  reportId: number,
  data: ReportData,
  raw: SpaceMouseRaw
): { axes: boolean; buttons: boolean } {
  let axesChanged = false
  let buttonsChanged = false
  for (const field of layout.axes) {
    if (field.reportId !== reportId) continue
    const value = readField(data, field.bitOffset, field.bitSize, field.min < 0)
    if (value === null) continue
    if (raw.axes[field.axis] !== value) {
      raw.axes[field.axis] = value
      axesChanged = true
    }
  }
  for (const field of layout.buttons) {
    if (field.reportId !== reportId) continue
    const value = readField(data, field.bitOffset, 1, false)
    if (value === null) continue
    const pressed = value === 1
    if (pressed !== raw.buttons.has(field.button)) {
      if (pressed) raw.buttons.add(field.button)
      else raw.buttons.delete(field.button)
      buttonsChanged = true
    }
  }
  return { axes: axesChanged, buttons: buttonsChanged }
}

/** Device counts → −1..1 per axis, by each field's declared range. */
export function normalizeAxes(layout: SpaceMouseLayout, axes: readonly number[], out: number[]): number[] {
  for (let i = 0; i < AXIS_COUNT; i++) out[i] = 0
  for (const field of layout.axes) {
    const span = Math.max(Math.abs(field.min), Math.abs(field.max)) || DEFAULT_AXIS_RANGE
    out[field.axis] = Math.max(-1, Math.min(1, (axes[field.axis] ?? 0) / span))
  }
  return out
}
