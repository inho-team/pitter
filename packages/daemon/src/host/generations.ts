import { createHash } from 'node:crypto'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { HostClient, HostRefused } from './client.js'
import { connectOnce, hostAddress, startHost, type HostAddress, type HostRuntime } from './process.js'

const HOST_IDLE_MS = 15_000
const BUSY_RETRY_MS = 2000

export function generationDir(dir: string, build?: string) {
  return build ? join(dir, 'h-' + createHash('sha256').update(build).digest('hex').slice(0, 12)) : dir
}

// The root socket may be a legacy native host. Never start a missing old generation.
export function hostDirs(dir: string) {
  if (!existsSync(dir)) return []
  return [
    dir,
    ...readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && /^h-[a-f0-9]{12}$/.test(e.name))
      .map((e) => join(dir, e.name)),
  ]
}

/** Whether a host still runs for this folder. It ends by itself some time after its last shell, so an open shell always counts. */
export async function hostRunning(dir: string): Promise<boolean> {
  const answers = await Promise.all(
    hostDirs(dir).map((d) =>
      connectOnce(hostAddress(d).endpoint).then(
        (socket) => (socket.destroy(), true),
        (e: NodeJS.ErrnoException) => !['ENOENT', 'ECONNREFUSED'].includes(e.code ?? ''),
      ),
    ),
  )
  return answers.includes(true)
}

async function connect(address: HostAddress, existing = false): Promise<HostClient> {
  const until = Date.now() + BUSY_RETRY_MS
  for (;;) {
    try {
      return await HostClient.connect({ ...address, startBuffered: true, ...(existing ? { timeoutMs: 0 } : {}) })
    } catch (e) {
      if (!(e instanceof HostRefused) || Date.now() > until) throw e
      await new Promise((r) => setTimeout(r, 50))
    }
  }
}

type Options = { runtime?: HostRuntime; binary: string; dir: string; build?: string; onHostLost(reason: string): void }

export class Generations {
  readonly hosts = new Map<number, HostClient>()
  private readonly legacy = new WeakMap<HostClient, Set<number>>()
  private current?: HostClient
  private starting?: Promise<HostClient>
  private closed = false
  private readonly activeDir: string

  constructor(
    private opts: Options,
    private watch: (host: HostClient) => void,
  ) {
    this.activeDir = generationDir(opts.dir, opts.build)
  }

  async open() {
    await this.active()
    for (const dir of hostDirs(this.opts.dir)) {
      if (dir === this.activeDir || !existsSync(join(dir, 'host.token'))) continue
      try {
        this.add(await connect(hostAddress(dir), true))
      } catch (e) {
        if (!['ENOENT', 'ECONNREFUSED'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e
      }
    }
  }

  active(): Promise<HostClient> {
    if (this.closed) return Promise.reject(new Error('Manager closed'))
    if (this.current && !this.current.idle) return Promise.resolve(this.current)
    return (this.starting ??= this.start().finally(() => {
      this.starting = undefined
    }))
  }

  private async start() {
    const address = await startHost({
      ...(this.opts.runtime ? { runtime: this.opts.runtime } : {}),
      binary: this.opts.binary,
      dir: this.activeDir,
      idleTimeoutMs: HOST_IDLE_MS,
    })
    const host = await connect(address)
    if (this.closed) {
      host.destroy()
      throw new Error('Manager closed')
    }
    this.current = host
    this.add(host)
    return host
  }

  private add(host: HostClient) {
    const pid = host.hello.pid
    this.hosts.set(pid, host)
    this.watch(host)
    if (!host.hello.holder && host !== this.current && process.platform === 'win32') {
      // Resume can replay exits before drain installs its listener.
      const live = new Set(host.hello.sessions.filter((s) => s.isAlive).map((s) => s.ptyId))
      this.legacy.set(host, live)
      host.on('exit', (id) => live.delete(id))
    }
    host.on('close', (reason) => {
      this.hosts.delete(pid)
      if (host === this.current) this.current = undefined
      if (!this.closed && !host.idle) this.opts.onHostLost(reason)
    })
  }

  async drain() {
    for (const host of this.hosts.values()) {
      // A launcher rollback can make a draining generation current again.
      const enabled = host !== this.current
      if (host.hello.holder && enabled !== !!host.hello.draining) await host.call({ op: 'drain', enabled })
      if (enabled && !host.hello.holder) {
        const live = this.legacy.get(host)
        if (live) {
          retireAfterExit(host, live)
          continue
        }
        // A legacy native host doesn't reap idle sessions while attached. Let it check its own spawn queue.
        const retire = () =>
          host
            .call<{ retiring: boolean }>({ op: 'shutdownIfIdle' }, ({ retiring }) => {
              if (retiring) host.idle = true
            })
            .catch(() => undefined)
        host.on('exit', () => setImmediate(retire))
        await retire()
      }
    }
  }

  async detach() {
    this.closed = true
    await Promise.all([...this.hosts.values()].map((host) => host.call({ op: 'detach' }).catch(() => undefined)))
  }

  destroy() {
    this.closed = true
    for (const host of this.hosts.values()) host.destroy()
    this.hosts.clear()
  }
}

// Windows can close a named pipe before the last shutdown reply reaches the reader.
// Once every adopted shell has exited, verify the same controller is still answering,
// then release it locally. The native idle reaper checks pending spawns before exiting.
export function retireAfterExit(host: HostClient, live: ReadonlySet<number>) {
  let pending = false
  const retire = () => {
    if (live.size || pending) return
    pending = true
    void host.call<{ pong: boolean; pid: number }>({ op: 'ping' }).then(
      (reply) => {
        if (reply.pong && reply.pid === host.hello.pid) host.idle = true
        host.destroy()
      },
      () => host.destroy(),
    )
  }
  host.on('exit', retire)
  retire()
}
