import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { basename, join, relative } from 'node:path'
import { PTY_DRIVER } from './pty-files.js'
import { changeCurrent, readCurrent, resume, type Current } from './current.js'
import { holdLauncher, type LauncherStatus } from './launcher-status.js'
import { logFile } from './log-file.js'
import { runtimeEnv } from '../host/runtime-env.js'

const HEALTHY_MS = 30_000
const POLL_MS = 2000
const BACKOFF_MS = [1000, 2000, 5000, 15_000, 60_000]
const STOP_MS = 10_000

export type LauncherOptions = {
  /** Install folder containing current.json, runtime and app */
  root: string
  dataDir: string
  /** A new daemon must send ready within this time, and then run this long again, not to be rolled back. */
  healthyMs?: number
  pollMs?: number
  backoffMs?: number[]
  /** Extra arguments to pass to the daemon */
  args?: string[]
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const same = (a: Current, b: Current) => a.runtime === b.runtime && a.app === b.app && !a.stopped === !b.stopped

/**
 * Keeps the daemon that current.json points to running, switches to the new version when it changes, and rolls back if the new version does not start.
 * The host holds the shells, so they continue even when the daemon is replaced. Ends when stopped is set or another launcher is running.
 */
export async function runLauncher(opts: LauncherOptions): Promise<void> {
  mkdirSync(opts.root, { recursive: true })
  // If the scheduled task started us during a replacement, end before changing the name (launcher.id) under which the previous launcher may still be queried.
  if (!resume(opts.root)) return
  const status: LauncherStatus = { runtime: '', app: '', ready: false }
  const hold = await holdLauncher(opts.root, () => status)
  if (!hold) return
  try {
    await watch(opts, status)
  } finally {
    await hold.release()
  }
}

async function watch(opts: LauncherOptions, status: LauncherStatus): Promise<void> {
  const { root, healthyMs = HEALTHY_MS, pollMs = POLL_MS, backoffMs = BACKOFF_MS } = opts
  const write = logFile(join(root, 'daemon.log'))
  const log = (line: string) => write(`${new Date().toISOString()} launcher: ${line}\n`)
  /** The last good value read. Keeps being used if the file becomes corrupt. */
  let want: Current | undefined
  /** The runtime just before the change. Rolled back together with the previous version. */
  const ranOn = new Map<string, string>()
  let failures = 0
  const read = () => (want = readCurrent(root) ?? want)

  for (;;) {
    const now = read()
    if (now?.stopped) return log('Stopping')
    if (!now) {
      await sleep(pollMs)
      continue
    }
    const { child, exited, isReady, stop } = start(opts, now, write)
    Object.assign(status, { runtime: now.runtime, app: now.app, ready: false })
    log(`${now.app} started`)
    const startedAt = Date.now()
    let readyAt: number | undefined
    let settled = false
    let ended = false
    void exited.then(() => (ended = true))
    let next = now
    while (!ended && same(next, now) && (readyAt !== undefined || Date.now() - startedAt < healthyMs)) {
      await Promise.race([exited, sleep(pollMs)])
      if (readyAt === undefined && isReady()) {
        readyAt = Date.now()
        status.ready = true
      }
      // Some versions send ready and die right away. Forget the previous version only after the new one has run well for a while.
      if (!settled && !ended && readyAt !== undefined && Date.now() - readyAt >= healthyMs) {
        settled = true
        failures = 0
        changeCurrent(root, (saved) => {
          if (!saved?.previous || !same(saved, now)) return undefined
          const { previous: _previous, previousRuntime: _previousRuntime, ...settledOn } = saved
          return settledOn
        })
      }
      next = read()!
    }

    status.ready = false
    if (!ended) {
      if (same(next, now)) log(`${now.app} did not start within ${healthyMs / 1000} s`)
      await stop()
      next = read()!
    } else log(`${now.app} ended: ${child.exitCode ?? child.signalCode}`)
    if (!same(next, now)) {
      ranOn.set(now.app, now.runtime)
      failures = 0
      continue
    }
    const { previous, previousRuntime } = next
    if (!settled && previous) {
      const runtime = previousRuntime ?? ranOn.get(previous) ?? now.runtime
      log(`Rolling back to ${previous}`)
      // If another version arrived or we were told to stop in the meantime, follow that.
      changeCurrent(root, (saved) => (!saved || same(saved, now) ? { runtime, app: previous } : undefined))
      failures = 0
      continue
    }
    const until = Date.now() + backoffMs[Math.min(failures++, backoffMs.length - 1)]!
    while (Date.now() < until && same(read()!, now)) await sleep(Math.min(pollMs, Math.max(until - Date.now(), 1)))
  }
}

function start(opts: LauncherOptions, { runtime, app }: Current, write: (data: Buffer | string) => void) {
  const at = join(opts.root, 'runtime', runtime)
  const node = join(at, 'node.exe')
  const child: ChildProcess = spawn(
    existsSync(node) ? node : process.execPath,
    [
      join(opts.root, 'app', app, 'daemon.mjs'),
      'serve',
      '--dir',
      opts.dataDir,
      ...terminalArgs(at),
      ...(opts.args ?? []),
    ],
    { stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true, env: runtimeEnv() },
  )
  let ready = false
  for (const s of [child.stdout, child.stderr]) s?.on('data', write)
  child.on('message', (m) => (ready ||= (m as { type?: unknown } | null)?.type === 'ready'))
  const exited = new Promise<void>((r) => {
    child.once('exit', () => r())
    child.on('error', (e) => {
      write(`${e.message}\n`)
      // If it could not be started, exit never arrives.
      if (child.pid === undefined) r()
    })
  })
  const stop = async () => {
    if (child.connected) child.send({ type: 'stop' }, () => undefined)
    const timer = setTimeout(() => child.kill('SIGKILL'), STOP_MS)
    await exited
    clearTimeout(timer)
  }
  return { child, exited, stop, isReady: () => ready }
}

// A rollback launches the previous daemon with the files that shipped in its own runtime.
export function terminalArgs(at: string, platform = process.platform): string[] {
  const driver = join(at, PTY_DRIVER)
  if (!existsSync(driver)) {
    if (platform === 'darwin' && existsSync(join(at, 'node'))) return ['--no-terminals']
    const dll = join(at, 'bin/conpty/conpty.dll')
    if (platform === 'win32' && existsSync(dll)) {
      const binary = previousDriver(at)
      return ['--binary', binary, '--conpty', dll]
    }
  }
  return ['--binary', driver]
}

// Earlier runtimes had a single executable under bin/. Check the complete content-addressed
// runtime before using it so that an added or substituted executable can never be selected.
function previousDriver(at: string): string {
  const names = readdirSync(at, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(at, join(e.parentPath, e.name)).replaceAll('\\', '/'))
    .sort()
  const binaries = names.filter((name) => /^bin\/[^/]+\.exe$/i.test(name))
  const digest = createHash('sha256')
  for (const name of names) {
    const hash = createHash('sha256')
      .update(readFileSync(join(at, name)))
      .digest('hex')
    digest.update(`${hash} ${name}\n`)
  }
  if (binaries.length !== 1 || digest.digest('hex').slice(0, 12) !== basename(at))
    throw new Error('The previous terminal installation has changed. Run the daemon installer again.')
  return join(at, binaries[0]!)
}
