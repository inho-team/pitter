import { fileURLToPath } from 'node:url'

export const SCRCPY_JAR_SHA256 = '93c272b7438605c055e127f7444064ed78fa9ca49f81156777fd201e79ce7ba3'
export function defaultScrcpyJarPath() {
  return fileURLToPath(new URL('../../vendor/scrcpy-server-v2.4', import.meta.url))
}
