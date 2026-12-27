/** Read Electron's package identity before loading the desktop services. */
export function isStoreBuild(): boolean {
  return process.windowsStore === true
}
