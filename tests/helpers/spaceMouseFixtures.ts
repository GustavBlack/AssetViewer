// SpaceMouse test fixtures, recorded from real hardware on 2026-11-20:
// a SpaceMouse Pro Wireless, cabled (0x256F:0xC631), read through WebHID in
// Electron 33 with the 3DxWare driver running. The raw captures are in
// plannedUpdates/0.6.0/spike/ (descriptor log and gesture log).

import type { HidCollectionLike } from '../../src/renderer/viewer/controls/spaceMouseReport'

const GD = 0x0001_0000 // Generic Desktop usage page, shifted as WebHID reports it
const BTN = 0x0009_0000 // Button usage page

/** `HIDDevice.collections` of the C631, as WebHID returned it (fields used by the parser). */
export const C631_COLLECTIONS: HidCollectionLike[] = [
  {
    usagePage: 0x01,
    usage: 0x08,
    inputReports: [
      {
        reportId: 1,
        items: [0x30, 0x31, 0x32, 0x33, 0x34, 0x35].map((usage) => ({
          usages: [GD | usage],
          reportSize: 16,
          reportCount: 1,
          logicalMinimum: -350,
          logicalMaximum: 350,
          isConstant: false,
        })),
      },
      {
        reportId: 3,
        items: [
          { isRange: true, usageMinimum: BTN | 1, usageMaximum: BTN | 3, reportSize: 1, reportCount: 3 },
          { isConstant: true, reportSize: 1, reportCount: 1 },
          { isRange: true, usageMinimum: BTN | 5, usageMaximum: BTN | 6, reportSize: 1, reportCount: 2 },
          { isConstant: true, reportSize: 2, reportCount: 1 },
          { usages: [BTN | 9], reportSize: 1, reportCount: 1 },
          { isConstant: true, reportSize: 3, reportCount: 1 },
          { isRange: true, usageMinimum: BTN | 13, usageMaximum: BTN | 16, reportSize: 1, reportCount: 4 },
          { isConstant: true, reportSize: 6, reportCount: 1 },
          { isRange: true, usageMinimum: BTN | 23, usageMaximum: BTN | 27, reportSize: 1, reportCount: 5 },
          { isConstant: true, reportSize: 69, reportCount: 1 },
        ],
      },
      {
        reportId: 22,
        items: [
          { isRange: true, usageMinimum: 0xff00_0001, usageMaximum: 0xff00_001f, reportSize: 1, reportCount: 31 },
          { isConstant: true, reportSize: 65, reportCount: 1 },
        ],
      },
      {
        reportId: 23,
        items: [
          { usages: [0x0006_0020], reportSize: 8, reportCount: 1, logicalMinimum: 0, logicalMaximum: 100 },
          { usages: [0xff00_0027], reportSize: 1, reportCount: 1 },
          { isConstant: true, reportSize: 87, reportCount: 1 },
        ],
      },
    ],
  },
]

/** A wired model that sends rotation in its own report (SpaceNavigator-style descriptor). */
export const SPLIT_COLLECTIONS: HidCollectionLike[] = [
  {
    usagePage: 0x01,
    usage: 0x08,
    // The axes sit in child collections, as these models declare them.
    children: [
      {
        usagePage: 0x01,
        usage: 0x00,
        inputReports: [
          {
            reportId: 1,
            items: [
              {
                isRange: true,
                usageMinimum: GD | 0x30,
                usageMaximum: GD | 0x32,
                reportSize: 16,
                reportCount: 3,
                logicalMinimum: -350,
                logicalMaximum: 350,
              },
            ],
          },
        ],
      },
      {
        usagePage: 0x01,
        usage: 0x00,
        inputReports: [
          {
            reportId: 2,
            items: [
              {
                isRange: true,
                usageMinimum: GD | 0x33,
                usageMaximum: GD | 0x35,
                reportSize: 16,
                reportCount: 3,
                logicalMinimum: -350,
                logicalMaximum: 350,
              },
            ],
          },
        ],
      },
      {
        usagePage: 0x01,
        usage: 0x00,
        inputReports: [
          {
            reportId: 3,
            items: [
              { isRange: true, usageMinimum: BTN | 1, usageMaximum: BTN | 2, reportSize: 1, reportCount: 2 },
              { isConstant: true, reportSize: 14, reportCount: 1 },
            ],
          },
        ],
      },
    ],
  },
]

/** A Universal Receiver's other interface: a mouse, not a 6DOF device. */
export const MOUSE_COLLECTIONS: HidCollectionLike[] = [
  {
    usagePage: 0x01,
    usage: 0x02,
    inputReports: [
      {
        reportId: 1,
        items: [
          { isRange: true, usageMinimum: BTN | 1, usageMaximum: BTN | 5, reportSize: 1, reportCount: 5 },
          { isConstant: true, reportSize: 3, reportCount: 1 },
          { usages: [GD | 0x30, GD | 0x31], reportSize: 16, reportCount: 2, logicalMinimum: -32767, logicalMaximum: 32767 },
        ],
      },
    ],
  },
]

/** Report 1 payloads recorded while the cap was moved, with the values they hold. */
export const C631_RECORDED: Array<{ hex: string; axes: [number, number, number, number, number, number] }> = [
  { hex: '00 00 ff ff 00 00 f9 ff 00 00 00 00', axes: [0, -1, 0, -7, 0, 0] },
  { hex: 'bc ff a1 ff 9f 00 bc ff 91 00 01 00', axes: [-68, -95, 159, -68, 145, 1] },
  { hex: '00 00 ee ff 00 00 f9 ff 04 00 cd ff', axes: [0, -18, 0, -7, 4, -51] },
  { hex: 'f0 ff 27 00 06 00 00 00 2a 00 28 00', axes: [-16, 39, 6, 0, 42, 40] },
  { hex: '00 00 00 00 00 00 00 00 00 00 00 00', axes: [0, 0, 0, 0, 0, 0] },
]

/** Report 23 as recorded: battery at 100%. Carries no axes and no buttons. */
export const C631_BATTERY_REPORT = '64 00 00 00 00 00 00 00 00 00 00 00'

export function reportData(hex: string): DataView {
  const bytes = hex
    .trim()
    .split(/\s+/)
    .map((b) => parseInt(b, 16))
  return new DataView(Uint8Array.from(bytes).buffer)
}

/** A combined 12-byte report 1 for the given device counts. */
export function axesReport(axes: readonly number[]): DataView {
  const view = new DataView(new ArrayBuffer(12))
  axes.forEach((value, i) => view.setInt16(i * 2, value, true))
  return view
}

/** A report 3 with the given button usages pressed (button N at bit N−1). */
export function buttonsReport(buttons: readonly number[], byteLength = 12): DataView {
  const bytes = new Uint8Array(byteLength)
  for (const button of buttons) bytes[(button - 1) >> 3] |= 1 << ((button - 1) & 7)
  return new DataView(bytes.buffer)
}
