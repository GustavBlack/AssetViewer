// 0.6.0: which HID devices are 3Dconnexion 6DOF devices ("SpaceMouse").
//
// Shared by the main process (which HID devices the renderer may open,
// src/main/hidAccess.ts) and the renderer (the SpaceMouse controller, and the
// gamepad path's exclusion: Chromium also lists these devices in the Gamepad
// API, because its raw-input fetcher registers the multi-axis usage).
//
// Identity is vendor + product, never a product string alone:
//   0x256F  3Dconnexion's own vendor id. Every product under it is theirs, so
//           the whole vendor is accepted here; a product that is not a 6DOF
//           device (a CadMouse, a keyboard) is turned away by the report-shape
//           check in spaceMouseReport.ts before it is opened.
//   0x046D  Logitech, under which the older models shipped. Logitech's own
//           gamepads and mice share this vendor id, so only the listed
//           products count.
//
// Sources (2026-11-20): PySpaceMouse `devices.toml`, spacenavd `src/dev.c`,
// 3Dconnexion's "is my 3D mouse recognized" FAQ, and the unit this was built
// against (0x256F:0xC631, descriptor in plannedUpdates/0.6.0/spike/).
// `rotation` says where the three rotation axes arrive: in the same input
// report as translation ('combined', 12 data bytes in report 1) or in report 2
// ('split'). The descriptor decides at runtime; this column is the fallback.

export const VENDOR_3DCONNEXION = 0x256f
export const VENDOR_LOGITECH = 0x046d

export interface SpaceMouseProduct {
  vendorId: number
  productId: number
  name: string
  rotation: 'combined' | 'split'
}

export const SPACEMOUSE_PRODUCTS: readonly SpaceMouseProduct[] = [
  { vendorId: VENDOR_LOGITECH, productId: 0xc625, name: 'SpacePilot', rotation: 'split' },
  { vendorId: VENDOR_LOGITECH, productId: 0xc626, name: 'SpaceNavigator', rotation: 'split' },
  { vendorId: VENDOR_LOGITECH, productId: 0xc627, name: 'SpaceExplorer', rotation: 'split' },
  { vendorId: VENDOR_LOGITECH, productId: 0xc629, name: 'SpacePilot Pro', rotation: 'split' },
  { vendorId: VENDOR_LOGITECH, productId: 0xc62b, name: 'SpaceMouse Pro', rotation: 'split' },
  { vendorId: VENDOR_3DCONNEXION, productId: 0xc62e, name: 'SpaceMouse Wireless (cabled)', rotation: 'combined' },
  { vendorId: VENDOR_3DCONNEXION, productId: 0xc62f, name: 'SpaceMouse Wireless Receiver', rotation: 'combined' },
  { vendorId: VENDOR_3DCONNEXION, productId: 0xc631, name: 'SpaceMouse Pro Wireless (cabled)', rotation: 'combined' },
  { vendorId: VENDOR_3DCONNEXION, productId: 0xc632, name: 'SpaceMouse Pro Wireless Receiver', rotation: 'combined' },
  { vendorId: VENDOR_3DCONNEXION, productId: 0xc633, name: 'SpaceMouse Enterprise', rotation: 'combined' },
  { vendorId: VENDOR_3DCONNEXION, productId: 0xc635, name: 'SpaceMouse Compact', rotation: 'split' },
  { vendorId: VENDOR_3DCONNEXION, productId: 0xc636, name: 'SpaceMouse Module', rotation: 'combined' },
  { vendorId: VENDOR_3DCONNEXION, productId: 0xc638, name: 'SpaceMouse Pro Wireless (Bluetooth)', rotation: 'combined' },
  { vendorId: VENDOR_3DCONNEXION, productId: 0xc63a, name: 'SpaceMouse Wireless (Bluetooth)', rotation: 'combined' },
  { vendorId: VENDOR_3DCONNEXION, productId: 0xc641, name: 'SpaceMouse Module (USB)', rotation: 'split' },
  { vendorId: VENDOR_3DCONNEXION, productId: 0xc652, name: 'Universal Receiver', rotation: 'combined' },
]

/** The table entry for a device, when the product is a known 6DOF model. */
export function knownSpaceMouse(vendorId: number, productId: number): SpaceMouseProduct | null {
  return SPACEMOUSE_PRODUCTS.find((p) => p.vendorId === vendorId && p.productId === productId) ?? null
}

/** True for any 3Dconnexion device (see the header for the two vendor rules). */
export function is3dconnexionDevice(vendorId: number, productId: number): boolean {
  if (vendorId === VENDOR_3DCONNEXION) return true
  if (vendorId === VENDOR_LOGITECH) return knownSpaceMouse(vendorId, productId) !== null
  return false
}

/**
 * Vendor and product from a Gamepad API `id`. Chromium formats it as
 * "<name> (<optional prefix>Vendor: 256f Product: c631)"; Firefox as
 * "256f-c631-<name>".
 */
export function parseGamepadId(id: string): { vendorId: number; productId: number } | null {
  const chromium = /Vendor:\s*([0-9a-f]{4})\s+Product:\s*([0-9a-f]{4})/i.exec(id)
  if (chromium) return { vendorId: parseInt(chromium[1], 16), productId: parseInt(chromium[2], 16) }
  const firefox = /^([0-9a-f]{4})-([0-9a-f]{4})-/i.exec(id)
  if (firefox) return { vendorId: parseInt(firefox[1], 16), productId: parseInt(firefox[2], 16) }
  return null
}

/**
 * True when a Gamepad API entry is a 3Dconnexion device. Decided by vendor
 * and product when the id carries them; the name is only consulted for an id
 * that does not.
 */
export function is3dconnexionGamepadId(id: string): boolean {
  const ids = parseGamepadId(id)
  if (ids) return is3dconnexionDevice(ids.vendorId, ids.productId)
  return /3dconnexion|space\s?(mouse|navigator|pilot|explorer)/i.test(id)
}
