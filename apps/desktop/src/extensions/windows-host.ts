import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { app } from 'electron'

const files = () =>
  app.isPackaged ? join(process.resourcesPath, 'node') : join(app.getAppPath(), 'out/native/windows')
const allowed =
  /^software\\(?:wow6432node\\)?(?:google\\chrome|chromium|microsoft\\edge|bravesoftware\\brave-browser)\\nativemessaginghosts\\[a-z0-9_]+(?:\.[a-z0-9_]+)*$/i

export function nativeRegistry(read: (root: string, key: string) => string) {
  return {
    HK: { CU: 'HKCU', LM: 'HKLM' },
    getRegistryKey(root: string, key: string) {
      if (!['HKCU', 'HKLM'].includes(root) || !allowed.test(key)) return null
      const value = read(root, key)
      return value ? { '': { type: 1, value } } : null
    },
  }
}
export const loadWindowsNativeRegistry = () =>
  nativeRegistry((root, key) =>
    execFileSync(join(files(), 'pitter-manifest.exe'), [root, key], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 2000,
    }),
  )
export const windowsNode = () => join(files(), 'node.exe')
export function getForkedChildEntryPath(name: string) {
  if (name !== 'browser-extension-native-host-supervisor-entry.js') throw new Error('Unknown extension supervisor')
  return join(files(), 'extension-supervisor.cjs')
}
