import { existsSync } from '../diagnostics/sync-fs.js'
import { join } from 'node:path'
import type { DebugAction, DebugBreakpoint, DebugFrame } from '@pitter/protocol'

export type DebugLaunch = {
  root: string
  program: string
  args: string[]
  breakpoint?: DebugBreakpoint
  env: NodeJS.ProcessEnv
}
export type DebugEvents = {
  output: (channel: 'stdout' | 'stderr', text: string) => void
  paused: (frames: DebugFrame[]) => void
  resumed: () => void
  ended: (code: number | null) => void
}
export type DebugHandle = { stop: () => void; control: (action: DebugAction) => Promise<void> }
export type DebugAdapter = (launch: DebugLaunch, events: DebugEvents) => DebugHandle

export function nodeProgram() {
  if (!process.versions.electron) return process.execPath
  if ('resourcesPath' in process && typeof process.resourcesPath === 'string') {
    const bundled = join(process.resourcesPath, 'node', process.platform === 'win32' ? 'node.exe' : 'node')
    if (existsSync(bundled)) return bundled
  }
  return 'node'
}
