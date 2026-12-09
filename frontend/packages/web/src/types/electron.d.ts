// Bridge exposed by the desktop app's preload script (frontend/packages/desktop/preload).
// It is absent when the app runs in a regular browser, hence optional.
// Only the members used by the web package are declared here.
export {}

declare global {
  interface Window {
    electron?: {
      onUpdateAvailable: (callback: () => void) => void
      onUpdateDownloaded: (callback: () => void) => void
      restartAndInstall: () => Promise<void>
    }
  }
}
