// 0.6.0: SpaceMouse identity (src/shared/spaceMouseDevices.ts), the main
// process's HID permission rule (src/main/hidAccess.ts), and the mutual
// exclusion with the gamepad path — in both directions.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  SPACEMOUSE_PRODUCTS,
  VENDOR_3DCONNEXION,
  VENDOR_LOGITECH,
  is3dconnexionDevice,
  is3dconnexionGamepadId,
  knownSpaceMouse,
  parseGamepadId,
} from '../src/shared/spaceMouseDevices'
import { appOrigins, hidDeviceAllowed } from '../src/main/hidAccess'
import {
  excludeSpaceMice,
  filterConnected,
  isStandardMapping,
  type GamepadLike,
} from '../src/renderer/viewer/controls/gamepadController'

const APP = ['assetviewer://app']

function pad(id: string, mapping = ''): GamepadLike {
  return { id, mapping, connected: true, axes: [0, 0, 0, 0, 0, 0], buttons: [] }
}

// The id strings Chromium produced on the owner's machine (capture 2026-11-20).
const SPACEMOUSE_PAD_ID = 'SpaceMouse Pro Wireless (Vendor: 256f Product: c631)'
const PHANTOM_PAD_ID = 'Unknown Gamepad (Vendor: beef Product: 046d)'

// ---- identity ---------------------------------------------------------------

test('every 3Dconnexion-vendor product is a 3Dconnexion device', () => {
  assert.equal(is3dconnexionDevice(VENDOR_3DCONNEXION, 0xc631), true)
  assert.equal(is3dconnexionDevice(VENDOR_3DCONNEXION, 0xc652), true)
  // A product not in the table (a future model) still belongs to the vendor.
  assert.equal(is3dconnexionDevice(VENDOR_3DCONNEXION, 0xc6ff), true)
})

test('under the Logitech vendor id only the listed 6DOF products count', () => {
  for (const pid of [0xc625, 0xc626, 0xc627, 0xc629, 0xc62b]) {
    assert.equal(is3dconnexionDevice(VENDOR_LOGITECH, pid), true, pid.toString(16))
  }
  // Logitech's own gamepads and mice share the vendor id.
  for (const pid of [0xc21d, 0xc21f, 0xc218, 0xc52b, 0xc08b]) {
    assert.equal(is3dconnexionDevice(VENDOR_LOGITECH, pid), false, pid.toString(16))
  }
})

test('other vendors never match', () => {
  assert.equal(is3dconnexionDevice(0x045e, 0x028e), false) // Xbox 360 pad
  assert.equal(is3dconnexionDevice(0x054c, 0x0ce6), false) // DualSense
  assert.equal(is3dconnexionDevice(0xbeef, 0x046d), false) // the phantom on the owner's machine
})

test('the table covers the models the plan lists, with no duplicates', () => {
  const keys = SPACEMOUSE_PRODUCTS.map((p) => `${p.vendorId.toString(16)}:${p.productId.toString(16)}`)
  assert.equal(new Set(keys).size, keys.length)
  for (const pid of [0xc62e, 0xc62f, 0xc631, 0xc632, 0xc633, 0xc635, 0xc636, 0xc638, 0xc63a, 0xc641, 0xc652]) {
    assert.ok(knownSpaceMouse(VENDOR_3DCONNEXION, pid), pid.toString(16))
  }
  assert.equal(knownSpaceMouse(VENDOR_3DCONNEXION, 0xc631)?.rotation, 'combined')
  assert.equal(knownSpaceMouse(VENDOR_LOGITECH, 0xc626)?.rotation, 'split')
  assert.equal(knownSpaceMouse(VENDOR_3DCONNEXION, 0xc6ff), null)
})

// ---- gamepad ids -------------------------------------------------------------

test('vendor and product are read from a Gamepad id', () => {
  assert.deepEqual(parseGamepadId(SPACEMOUSE_PAD_ID), { vendorId: 0x256f, productId: 0xc631 })
  assert.deepEqual(parseGamepadId('Xbox 360 Controller (XInput STANDARD GAMEPAD)'), null)
  assert.deepEqual(parseGamepadId('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)'), {
    vendorId: 0x054c,
    productId: 0x0ce6,
  })
  assert.deepEqual(parseGamepadId('256f-c635-SpaceMouse Compact'), { vendorId: 0x256f, productId: 0xc635 })
})

test('a SpaceMouse is recognised in the Gamepad API by vendor and product', () => {
  assert.equal(is3dconnexionGamepadId(SPACEMOUSE_PAD_ID), true)
  assert.equal(is3dconnexionGamepadId('SpaceNavigator (Vendor: 046d Product: c626)'), true)
  assert.equal(is3dconnexionGamepadId('256f-c635-SpaceMouse Compact'), true)
  // No ids in the string: the name is the only evidence.
  assert.equal(is3dconnexionGamepadId('3Dconnexion SpaceMouse Wireless'), true)
})

test('a real gamepad is never mistaken for a SpaceMouse', () => {
  for (const id of [
    'Xbox 360 Controller (XInput STANDARD GAMEPAD)',
    'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)',
    'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)',
    'Logitech Gamepad F310 (STANDARD GAMEPAD Vendor: 046d Product: c21d)',
    PHANTOM_PAD_ID,
    // Ids win over the name: a pad that merely calls itself a SpaceMouse.
    'SpaceMouse Deluxe Pad (Vendor: 1234 Product: 5678)',
  ]) {
    assert.equal(is3dconnexionGamepadId(id), false, id)
  }
})

// ---- exclusion, gamepad side -------------------------------------------------

test('the gamepad path drops SpaceMice before it filters or reports anything', () => {
  const pads = [pad(SPACEMOUSE_PAD_ID), pad(PHANTOM_PAD_ID), pad('Xbox 360 Controller (XInput STANDARD GAMEPAD)', 'standard')]
  const remaining = excludeSpaceMice(filterConnected(pads))
  assert.deepEqual(
    remaining.map((p) => p.id),
    [PHANTOM_PAD_ID, 'Xbox 360 Controller (XInput STANDARD GAMEPAD)']
  )
  // The standard pad is still accepted exactly as before.
  assert.deepEqual(
    remaining.filter(isStandardMapping).map((p) => p.id),
    ['Xbox 360 Controller (XInput STANDARD GAMEPAD)']
  )
})

test('a SpaceMouse alone leaves the gamepad path with nothing — no pad, no notice', () => {
  const remaining = excludeSpaceMice(filterConnected([pad(SPACEMOUSE_PAD_ID), null]))
  assert.equal(remaining.length, 0)
})

// ---- exclusion, SpaceMouse side: main's permission rule ----------------------

function details(vendorId: number, productId: number, extra: Record<string, unknown> = {}) {
  return { deviceType: 'hid', origin: 'assetviewer://app', device: { vendorId, productId }, ...extra }
}

test('HID access: a SpaceMouse is allowed for the app page while the setting is on', () => {
  assert.equal(hidDeviceAllowed(details(0x256f, 0xc631), true, APP), true)
  assert.equal(hidDeviceAllowed(details(0x046d, 0xc626), true, APP), true)
})

test('HID access: with the setting off no device is allowed at all', () => {
  assert.equal(hidDeviceAllowed(details(0x256f, 0xc631), false, APP), false)
  assert.equal(hidDeviceAllowed(details(0x046d, 0xc626), false, APP), false)
})

test('HID access: gamepads, keyboards and other devices are never allowed', () => {
  for (const [vid, pid] of [[0x045e, 0x028e], [0x054c, 0x0ce6], [0x046d, 0xc21d], [0x046d, 0xc52b], [0xbeef, 0x046d]]) {
    assert.equal(hidDeviceAllowed(details(vid, pid), true, APP), false, `${vid.toString(16)}:${pid.toString(16)}`)
  }
})

test('HID access: only HID, only the app\'s own origin, only a described device', () => {
  assert.equal(hidDeviceAllowed(details(0x256f, 0xc631, { deviceType: 'usb' }), true, APP), false)
  assert.equal(hidDeviceAllowed(details(0x256f, 0xc631, { deviceType: 'serial' }), true, APP), false)
  assert.equal(hidDeviceAllowed(details(0x256f, 0xc631, { origin: 'https://example.com' }), true, APP), false)
  assert.equal(hidDeviceAllowed(details(0x256f, 0xc631, { origin: undefined }), true, APP), false)
  assert.equal(hidDeviceAllowed({ deviceType: 'hid', origin: 'assetviewer://app' }, true, APP), false)
  assert.equal(hidDeviceAllowed({ deviceType: 'hid', origin: 'assetviewer://app', device: {} }, true, APP), false)
})

test('the allowed origins are the packaged page and, in development, the dev server', () => {
  assert.deepEqual(appOrigins(undefined), ['assetviewer://app'])
  assert.deepEqual(appOrigins('http://localhost:5173/'), ['assetviewer://app', 'http://localhost:5173'])
  assert.deepEqual(appOrigins('not a url'), ['assetviewer://app'])
  assert.equal(hidDeviceAllowed(details(0x256f, 0xc631, { origin: 'http://localhost:5173' }), true, appOrigins('http://localhost:5173/')), true)
})
