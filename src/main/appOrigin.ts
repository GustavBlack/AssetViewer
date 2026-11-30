// The app's own origins — pure helpers, no Electron import.
//
// The renderer is served from `assetviewer://app` in production and from the
// Vite dev server in development. Navigation, window-open and IPC sender checks
// all use the same definition so there is one answer to "is this our page?".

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

/**
 * True only for the app's own page. `assetviewer://` is accepted only with the
 * `app` host; any other host, scheme or external origin is rejected.
 */
export function isAppUrl(url: string, devServerUrl: string | undefined): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }

  if (parsed.protocol === 'assetviewer:') {
    return parsed.host === 'app'
  }

  if (devServerUrl) {
    try {
      return parsed.origin === new URL(devServerUrl).origin
    } catch {
      return false
    }
  }

  return false
}
