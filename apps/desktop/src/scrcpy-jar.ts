import { join } from 'node:path'

export const SCRCPY_JAR_NAME = 'scrcpy-server-v2.4'

/** here is the folder with main.mjs (apps/desktop/out/). */
export function scrcpyJarPath(o: { packaged: boolean; resourcesPath: string; here: string }): string {
  return o.packaged
    ? join(o.resourcesPath, 'scrcpy', SCRCPY_JAR_NAME)
    : join(o.here, '../../../packages/server/vendor', SCRCPY_JAR_NAME)
}
