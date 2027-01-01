import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from '../diagnostics/sync-fs.js'
import { connect } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Readable } from 'node:stream'

type Tool = 'adb' | 'emulator' | 'xcrun' | 'axe'

function executable(tool: Tool) {
  if (tool === 'xcrun') return '/usr/bin/xcrun'
  if (tool === 'axe') return ['/opt/homebrew/bin/axe', '/usr/local/bin/axe'].find((p) => existsSync(p)) ?? tool
  const home = homedir()
  const roots = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    join(home, 'Library', 'Android', 'sdk'),
    join(home, 'Android', 'Sdk'),
    join(home, 'AppData', 'Local', 'Android', 'Sdk'),
  ]
  for (const root of roots) {
    if (!root) continue
    const file = join(
      root,
      tool === 'adb' ? 'platform-tools' : 'emulator',
      process.platform === 'win32' ? tool + '.exe' : tool,
    )
    if (existsSync(file)) return file
  }
  return tool
}

export function run(tool: Tool, args: string[], signal?: AbortSignal, input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = execFile(
      executable(tool),
      args,
      {
        timeout: args.includes('bootstatus') ? 180_000 : 15_000,
        maxBuffer: 8 * 1024 * 1024,
        signal,
        windowsHide: true,
      },
      (err, result) => (err ? reject(err) : resolve(result)),
    )
    proc.stdin?.on('error', reject)
    proc.stdin?.end(input)
  })
}

export async function boot(name: string) {
  const child = spawn(executable('emulator'), ['-avd', name], { detached: true, stdio: 'ignore', windowsHide: true })
  await once(child, 'spawn')
  child.unref()
}

export function launch(tool: Tool, args: string[], signal: AbortSignal): Readable {
  const child = spawn(executable(tool), args, { stdio: ['ignore', 'pipe', 'ignore'], signal, windowsHide: true })
  child.on('error', () => child.stdout.destroy())
  child.stdout.on('error', () => {})
  return child.stdout
}

export async function dial(port: number, signal: AbortSignal) {
  const socket = connect({ host: '127.0.0.1', port, signal })
  socket.on('error', () => {})
  await once(socket, 'connect')
  socket.setNoDelay(true)
  return socket
}
