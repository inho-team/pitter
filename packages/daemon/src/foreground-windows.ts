import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { systemRoot } from './env.js'
import { consoleReader } from './foreground-console.js'
import type { Foreground } from './session-types.js'

type Pending = (result: Foreground | null) => void
let reader: ReturnType<typeof start> | undefined
let retryAfter = 0

export function parseConsoleRecord(line: string): Foreground | null {
  if (line === 'null' || line.length > 512_000) return null
  try {
    const { pid, name, argv } = JSON.parse(Buffer.from(line, 'base64').toString('utf8'))
    if (!Number.isSafeInteger(pid) || pid <= 0 || typeof name !== 'string' || !name) return null
    if (!Array.isArray(argv) || !argv.length || !argv.every((arg) => typeof arg === 'string')) return null
    return { pid, name, argv, cwd: null }
  } catch {
    return null
  }
}

function start() {
  const exe = join(systemRoot(), 'System32/WindowsPowerShell/v1.0/powershell.exe')
  const child = spawn(exe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', consoleReader], {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  const pending: Pending[] = []
  const lines = createInterface({ input: child.stdout })
  let timer: NodeJS.Timeout
  let stopped = false

  function stop() {
    if (stopped) return
    stopped = true
    clearTimeout(timer)
    reader = undefined
    lines.close()
    child.kill()
    if (pending.length) retryAfter = Date.now() + 30_000
    for (const resolve of pending.splice(0)) resolve(null)
  }

  child.once('error', stop)
  child.once('close', stop)
  child.stdin.on('error', stop)
  lines.on('error', stop)
  lines.on('line', (line) => {
    pending.shift()?.(parseConsoleRecord(line))
    if (pending.length) return
    clearTimeout(timer)
    timer = setTimeout(stop, 3_000).unref()
  })
  return (root: number) =>
    new Promise<Foreground | null>((resolve) => {
      if (pending.length === 0) {
        clearTimeout(timer)
        timer = setTimeout(stop, 8_000)
      }
      pending.push(resolve)
      child.stdin.write(String(root) + '\n')
    })
}

export function readWindowsForeground(root: number): Promise<Foreground | null> {
  if (Date.now() < retryAfter) return Promise.resolve(null)
  reader ??= start()
  return reader(root)
}
