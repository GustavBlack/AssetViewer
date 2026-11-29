// 0.6.0: which HID devices the renderer may open.
//
// The SpaceMouse is read in the renderer through WebHID (see
// renderer/viewer/controls/spaceMouseController.ts). Electron asks the main
// process, per device and per origin, whether that is allowed. The answer is
// yes only for a 3Dconnexion device, only for the app's own page, and only
// while the SpaceMouse setting is on. With the setting off the answer is no for
// every device, so nothing can be enumerated or opened even by mistake — the
// main-process half of the feature's gate.
//
// No dialog is involved: `navigator.hid.getDevices()` returns the devices this
// handler accepts, without `requestDevice()` and without a user gesture.

import { is3dconnexionDevice } from '../shared/spaceMouseDevices'

/** The part of Electron's device-permission details this module reads. */
export interface HidPermissionDetails {
  deviceType: string
  origin?: string
  device?: { vendorId?: number; productId?: number }
}

export function hidDeviceAllowed(
  details: HidPermissionDetails,
  enabled: boolean,
  allowedOrigins: readonly string[]
): boolean {
  if (!enabled) return false
  if (details.deviceType !== 'hid') return false
  if (!details.origin || !allowedOrigins.includes(details.origin)) return false
  const vendorId = details.device?.vendorId
  const productId = details.device?.productId
  if (typeof vendorId !== 'number' || typeof productId !== 'number') return false
  return is3dconnexionDevice(vendorId, productId)
}

/** The origins the app's own page is served from (packaged, and the dev server). */
export function appOrigins(devServerUrl: string | undefined): string[] {
  const origins = ['assetviewer://app']
  if (devServerUrl) {
    try {
      origins.push(new URL(devServerUrl).origin)
    } catch {
      // Not a URL: the dev server is not in use.
    }
  }
  return origins
}
