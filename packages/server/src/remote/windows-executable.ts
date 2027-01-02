import { existsSync } from '../diagnostics/sync-fs.js'
import { win32 } from 'node:path'

// Only use fully qualified paths. Never search the current working directory.
export function windowsExecutable(
  tool: 'tailscale' | 'cloudflared',
  env = process.env,
  exists = existsSync,
): string | undefined {
  const programs = env.ProgramFiles
  const dirs = [
    programs && win32.join(programs, tool),
    env['ProgramFiles(x86)'] && win32.join(env['ProgramFiles(x86)'], tool),
  ]
  for (const dir of [...dirs, ...(env.PATH ?? '').split(';')]) {
    if (!dir || !/^[a-z]:[\\/]/i.test(dir)) continue
    const file = win32.join(dir, tool + '.exe')
    if (exists(file)) return file
  }
  return undefined
}
