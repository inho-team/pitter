import { readLinuxForeground, readMacForeground } from './foreground-posix.js'
import { readWindowsForeground } from './foreground-windows.js'

import type { Foreground } from './session-types.js'

export async function readForeground(rootPid: number): Promise<Foreground | null> {
  if (!Number.isSafeInteger(rootPid) || rootPid < 1 || rootPid > 0x7fffffff) return null
  try {
    if (process.platform === 'linux') return await readLinuxForeground(rootPid)
    if (process.platform === 'darwin') return await readMacForeground(rootPid)
    if (process.platform === 'win32') return await readWindowsForeground(rootPid)
  } catch {
    return null
  }
  return null
}

export { sanitizeArgv } from '@pitter/protocol'
