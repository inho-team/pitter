import { existsSync } from 'node:fs'
import { win32 } from 'node:path'

// Only use fully qualified paths. Never search the current working directory.
export function windowsExecutable(
  tool: 'orca' | 'tailscale' | 'cloudflared',
  env = process.env,
  exists = existsSync,
): string | undefined {
  const programs = env.ProgramFiles
  const local = env.LOCALAPPDATA
  const dirs =
    tool === 'orca'
      ? [
          local && win32.join(local, 'Programs/orca/resources/bin'),
          programs && win32.join(programs, 'orca/resources/bin'),
        ]
      : [programs && win32.join(programs, tool), env['ProgramFiles(x86)'] && win32.join(env['ProgramFiles(x86)'], tool)]
  for (const dir of [...dirs, ...(env.PATH ?? '').split(';')]) {
    if (!dir || !/^[a-z]:[\\/]/i.test(dir)) continue
    const file = win32.join(dir, tool + '.exe')
    if (exists(file)) return file
  }
  return undefined
}
