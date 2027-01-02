import { createPrivateToken, restrictExistingToken } from '../private-file.js'
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, unlinkSync } from 'node:fs'
import { createConnection, type Socket } from 'node:net'
import { fileURLToPath } from 'node:url'
import { join, resolve } from 'node:path'
import { runtimeEnv } from './runtime-env.js'

const READY_TIMEOUT_MS = 30_000
/** Errors seen while the host is not up yet or is switching pipe instances. Just retry. */
const TRANSIENT = new Set(['ENOENT', 'EBUSY', 'ECONNREFUSED', 'ECONNRESET', 'EPIPE'])

/** macOS sockaddr_un limit (104 bytes, including the trailing NUL). Linux allows a little more. */
const MAX_SOCKET_PATH = 103

export type HostAddress = { endpoint: string; tokenPath: string }

export function hostAddress(dir: string): HostAddress {
  const full = resolve(dir)
  const hash = createHash('sha256').update(full).digest('hex').slice(0, 12)
  const endpoint = process.platform === 'win32' ? `\\\\.\\pipe\\krill-host-${hash}` : join(full, 'h.sock')
  if (process.platform !== 'win32' && Buffer.byteLength(endpoint) > MAX_SOCKET_PATH)
    throw new Error(`Host socket path too long (${Buffer.byteLength(endpoint)} bytes)`)
  return { endpoint, tokenPath: join(full, 'host.token') }
}

/** Connects without waiting for a host that is still starting. */
export function connectOnce(endpoint: string): Promise<Socket> {
  return new Promise((ok, fail) => {
    const socket = createConnection(endpoint)
    socket.once('error', fail)
    socket.once('connect', () => {
      socket.off('error', fail)
      ok(socket)
    })
  })
}

/** Retries only transient errors. If stop() returns a value, ends right away with that error. */
export async function connectHost(
  endpoint: string,
  timeoutMs: number,
  stop?: () => Error | undefined,
): Promise<Socket> {
  const until = Date.now() + timeoutMs
  for (;;) {
    try {
      return await connectOnce(endpoint)
    } catch (e) {
      const stopped = stop?.()
      if (stopped) throw stopped
      if (!TRANSIENT.has((e as NodeJS.ErrnoException).code ?? '') || Date.now() > until) throw e
      await new Promise((r) => setTimeout(r, 30))
    }
  }
}

async function ensureToken(path: string): Promise<void> {
  try {
    if (process.platform === 'win32' && existsSync(path)) {
      if (!lstatSync(path).isFile()) throw new Error('Expected a host token file.')
      await restrictExistingToken(path)
      return
    }
    createPrivateToken(path, randomBytes(32).toString('hex'))
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
  }
}

export type HostRuntime = { daemonFile: string; daemonNode: string }

/** Uses the host as is if it is running, otherwise starts it as a detached process. */
export async function startHost(opts: {
  binary: string
  dir: string
  idleTimeoutMs: number
  runtime?: HostRuntime
}): Promise<HostAddress> {
  const { endpoint, tokenPath } = hostAddress(opts.dir)
  mkdirSync(opts.dir, { recursive: true, mode: 0o700 })
  await ensureToken(tokenPath)

  const running = await connectOnce(endpoint).catch((error: NodeJS.ErrnoException) => {
    // A hard crash can leave the socket inode behind. Never replace a file or a busy listener.
    if (process.platform !== 'win32' && error.code === 'ECONNREFUSED' && lstatSync(endpoint).isSocket())
      unlinkSync(endpoint)
    else if (error.code !== 'ENOENT' && error.code !== 'EBUSY') throw error
    return undefined
  })
  if (running) {
    running.destroy()
  } else {
    let failed: Error | undefined
    // Installed daemon and test driver are single-file bundles. Source tests use the same daemon bundle.
    const script =
      opts.runtime?.daemonFile ??
      (import.meta.url.endsWith('.mjs')
        ? fileURLToPath(import.meta.url)
        : fileURLToPath(new URL('../../out/app/daemon.mjs', import.meta.url)))
    const child = spawn(
      opts.runtime?.daemonNode ?? process.execPath,
      [script, '--pitter-holder', resolve(opts.dir), resolve(opts.binary), String(opts.idleTimeoutMs)],
      { cwd: opts.dir, detached: true, stdio: 'ignore', windowsHide: true, env: runtimeEnv() },
    )
    child.once('error', (e) => (failed = e))
    child.once('exit', (code) => {
      failed = new Error(`The host exited right after starting: ${code}`)
    })
    child.unref()
    ;(await connectHost(endpoint, READY_TIMEOUT_MS, () => failed)).destroy()
  }
  return { endpoint, tokenPath }
}
