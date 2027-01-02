import type { ScreenMasks } from '@pitter/protocol'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { readFileSync } from '../diagnostics/sync-fs.js'
import { appId, buildOf, decodeCode, type DaemonCode } from '@pitter/daemon/protocol'
import { CacheSize, type CacheRequest, type HostSummary } from '@pitter/protocol'
import WebSocket from 'ws'
import * as z from 'zod'
import { DaemonConnection } from './daemon-connection.js'
import type { Store } from '../storage/store.js'

export { TERMINAL_PREFIX, isDaemonTerminal } from '../shared/terminal-id.js'

const REQUEST_MS = 10_000
/** Time to send the daemon file (about 0.7 MB) over a slow network */
const UPLOAD_MS = 120_000
/** Until the new daemon starts, or fails to start and the previous version comes back */
const SWITCH_MS = 60_000
/** How long to watch whether the new version dies right after attaching. */
const SETTLE_MS = 2000
const Link = z.object({
  hostId: z.string(),
  name: z.string().min(1).max(64).optional(),
  address: z.string(),
  port: z.number(),
  token: z.string(),
  terminals: z.boolean().optional(),
  /** The daemon (app) that failed to update automatically. Not tried again by itself. */
  skipped: z.string().optional(),
})
type Link = z.infer<typeof Link>
/** screens are the screen connections open on this daemon. */
type Live = { link: Link; conn: DaemonConnection; screens: Set<WebSocket> }

export type LinkFailure = 'bad_code' | 'not_tailnet' | 'refused' | 'unreachable'
const MESSAGES: Record<LinkFailure, string> = {
  bad_code: 'That is not a Pitter daemon registration code',
  not_tailnet: 'Daemons at addresses outside the tailnet are not connected',
  refused: 'The code is wrong or has expired',
  unreachable: 'Could not connect to the Pitter daemon',
}

export class LinkRefused extends Error {
  constructor(readonly code: LinkFailure) {
    super(MESSAGES[code])
  }
}

/** Could not switch the daemon to the new version. */
export class UpdateFailed extends Error {
  constructor(
    message: string,
    readonly code: 'update_failed' | 'update_reverted' | 'update_timeout' | 'update_older' = 'update_failed',
  ) {
    super(message)
  }
}

/** The daemon was told to turn the screen on or off, but it was not reached or did not accept. */
export class ScreenFailed extends Error {}

/** Attaches at most one Pitter daemon per device. 'state' and 'sessions' give the id of the device that changed. */
export class DaemonLinks extends EventEmitter<{ state: [hostId: string]; sessions: [hostId: string] }> {
  private readonly live = new Map<string, Live>()
  private readonly updating = new Set<string>()
  private readonly ours: ReturnType<typeof readDaemon>

  constructor(
    private readonly store: Store,
    private readonly log: (line: string) => void,
    /** The daemon file inside this app. Without it, updates are not announced. */
    daemonFile?: string,
    /** Shortened in tests. */
    private readonly switchMs = SWITCH_MS,
  ) {
    super()
    this.ours = daemonFile ? readDaemon(daemonFile, log) : undefined
  }

  start(): void {
    for (const doc of this.store.daemons.list()) this.track(Link.parse(doc))
  }

  stop(): void {
    for (const { conn, screens } of this.live.values()) {
      conn.stop()
      for (const ws of screens) ws.terminate()
    }
    this.live.clear()
  }

  get(hostId: string): DaemonConnection | undefined {
    return this.live.get(hostId)?.conn
  }

  namedHosts() {
    return [...this.live.values()].flatMap(({ link }) => (link.name ? [{ id: link.hostId, name: link.name }] : []))
  }
  async link(hostId: string, text: string, name?: string): Promise<void> {
    const { address, port, secret } = parse(text)
    const res = await call(`http://${address}:${port}/v1/claim`, {
      method: 'POST',
      body: JSON.stringify({ code: secret }),
    })
    if (!res) throw new LinkRefused('unreachable')
    if (!res.ok) throw new LinkRefused('refused')
    const { token } = z.object({ token: z.string() }).parse(await res.json())
    const label = name ?? this.live.get(hostId)?.link.name
    const link: Link = { hostId, address, port, token, ...(label ? { name: label } : {}) }
    await this.unlink(hostId)
    this.store.daemons.save(hostId, link, Date.now())
    this.track(link)
    this.log(`Pitter daemon connected: ${hostId.slice(0, 8)}`)
    this.emit('state', hostId)
  }

  /** Revokes the daemon's token too. If the daemon is off, only this side is removed. */
  async unlink(hostId: string): Promise<void> {
    const found = this.live.get(hostId)
    if (!found) return
    const { link, conn, screens } = found
    this.live.delete(hostId)
    this.store.daemons.delete(hostId)
    conn.stop()
    conn.endStreams()
    for (const ws of screens) ws.terminate()
    this.emit('state', hostId)
    this.emit('sessions', hostId)
    const res = await call(`http://${link.address}:${link.port}/v1/self`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${link.token}` },
    })
    if (!res?.ok) this.log(`the registration may still be on the Pitter daemon: ${hostId.slice(0, 8)}`)
  }

  updateState(hostId: string): NonNullable<HostSummary['daemon']>['update'] {
    const conn = this.get(hostId)
    if (!conn || !this.ours) return undefined
    if (this.updating.has(hostId)) return 'updating'
    if (conn.state !== 'connected' || conn.app === this.ours.app) return undefined
    if (!conn.app) return 'manual'
    // Without a number, it is a version from before the number was added. If the versions are equal, which is newer is unknown, so allow the change.
    if ((this.ours.build ?? 0) < (conn.build ?? 0)) return 'app_older'
    return conn.signedUpdates && this.ours.signature ? 'available' : 'manual'
  }

  /**
   * Devices whose daemon can be replaced without asking: certainly older, and nobody is watching their screen.
   * Without both numbers the order is unknown, and two apps linked to one device could keep replacing each other's daemon.
   */
  outdated(): string[] {
    const { ours } = this
    if (ours?.build === undefined) return []
    const { app, build } = ours
    return [...this.live].flatMap(([id, { link, conn, screens }]) =>
      this.updateState(id) === 'available' &&
      conn.build !== undefined &&
      conn.build < build &&
      !screens.size &&
      link.skipped !== app
        ? [id]
        : [],
    )
  }

  /** Does not update this device automatically to the daemon inside this app again. */
  skip(hostId: string): void {
    const link = this.live.get(hostId)?.link
    if (!link || !this.ours) return
    link.skipped = this.ours.app
    this.store.daemons.save(hostId, link, Date.now())
  }

  /** Sends the daemon inside this app and waits until it reattaches with that version. */
  async update(hostId: string): Promise<void> {
    const found = this.live.get(hostId)
    const { ours } = this
    const state = this.updateState(hostId)
    if (state === 'app_older') throw tooOld()
    if (!found || !ours?.signature || state !== 'available') throw new UpdateFailed('There is nothing to update')
    this.updating.add(hostId)
    this.emit('state', hostId)
    try {
      await this.sendUpdate(hostId, found, { ...ours, signature: ours.signature })
      this.log(`Pitter daemon update: ${hostId.slice(0, 8)} ${ours.app}`)
    } finally {
      this.updating.delete(hostId)
      this.emit('state', hostId)
    }
  }

  async cache(hostId: string, q: CacheRequest) {
    const link = this.live.get(hostId)?.link
    if (!link) throw new ScreenFailed(MESSAGES.unreachable)
    const res = await call(
      `http://${link.address}:${link.port}/v1/cache`,
      {
        method: 'POST',
        redirect: 'error',
        headers: { authorization: 'Bearer ' + link.token, 'content-type': 'application/json' },
        body: JSON.stringify(q),
      },
      120000,
    )
    if (!res?.ok) throw new ScreenFailed(MESSAGES.unreachable)
    return CacheSize.parse(await res.json())
  }

  /**
   * Only the local screen command may enable sharing, including on older daemons. Does not change the state; it changes when the daemon reports with a 'screen' message.
   * Not reaching it or anything other than 200 is a failure.
   */
  async setScreen(hostId: string, enabled: boolean): Promise<void> {
    if (enabled) throw new ScreenFailed('Turn on screen sharing on the computer you want to control.')
    const found = this.live.get(hostId)
    if (!found) throw new ScreenFailed('No Pitter daemon is connected on this device')
    const { link } = found
    const res = await call(`http://${link.address}:${link.port}/v1/screen`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${link.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ enabled }),
    })
    if (!res) throw new ScreenFailed(MESSAGES.unreachable)
    if (!res.ok) throw new ScreenFailed(`The Pitter daemon did not accept the screen setting: ${res.status}`)
  }

  /**
   * Attaches to the daemon's screen anew. undefined if no daemon is registered. Revoking the registration cuts this connection too.
   * The receiver must listen for 'error' right away. The error text contains the address, so it is not logged.
   */
  openScreen(hostId: string, masks?: ScreenMasks): WebSocket | undefined {
    const found = this.live.get(hostId)
    if (!found) return undefined
    const { link, screens } = found
    const ws = new WebSocket(`ws://${link.address}:${link.port}/v1/screen`, {
      headers: { authorization: `Bearer ${link.token}`, ...(masks ? { 'x-pitter-privacy': '1' } : {}) },
      handshakeTimeout: REQUEST_MS,
      perMessageDeflate: false,
    })
    if (masks) {
      ws.once('upgrade', (res) => {
        if (res.headers['x-pitter-privacy'] !== '1') ws.terminate()
      })
      ws.once('open', () => ws.send(JSON.stringify(masks)))
    }
    screens.add(ws)
    ws.once('close', () => screens.delete(ws))
    return ws
  }

  private async sendUpdate(
    hostId: string,
    { link, conn }: Live,
    ours: NonNullable<DaemonLinks['ours']> & { signature: string },
  ): Promise<void> {
    const res = await call(
      `http://${link.address}:${link.port}/v1/update`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${link.token}`,
          'x-krill-sha256': ours.sha256,
          'x-krill-signature': ours.signature,
        },
        body: new Uint8Array(ours.data),
        redirect: 'error',
      },
      UPLOAD_MS,
    )
    if (!res) throw new UpdateFailed(MESSAGES.unreachable)
    if (res.status === 412) throw tooOld()
    if (!res.ok) throw new UpdateFailed(`The Pitter daemon did not accept the new version: ${res.status}`)
    // When the daemon is replaced the connection drops once. If it reattached and is not the new version, it rolled back.
    let left = false
    let since: number | undefined
    for (const until = Date.now() + this.switchMs; Date.now() < until; await new Promise((r) => setTimeout(r, 100))) {
      if (this.get(hostId) !== conn) throw new UpdateFailed('The connection was removed during the update')
      if (conn.state !== 'connected') {
        left = true
        since = undefined
      } else if (conn.app === ours.app) {
        since ??= Date.now()
        if (Date.now() - since >= SETTLE_MS) return
      } else if (left)
        throw new UpdateFailed('The new version did not start, so it went back to the previous one', 'update_reverted')
    }
    throw new UpdateFailed('Could not confirm that the new version started', 'update_timeout')
  }

  /** Saves the duties reported by hello, so that after a server restart things are sent correctly even before the first hello. */
  private remember({ link, conn }: Live): void {
    if (this.live.get(link.hostId)?.conn !== conn || (link.terminals === false) === !conn.terminals) return
    if (conn.terminals) delete link.terminals
    else link.terminals = false
    this.store.daemons.save(link.hostId, link, Date.now())
  }

  private track(link: Link): void {
    const conn = new DaemonConnection({ ...link, terminals: link.terminals !== false, log: this.log })
    const found: Live = { link, conn, screens: new Set() }
    this.live.set(link.hostId, found)
    conn.on('state', () => {
      this.remember(found)
      this.emit('state', link.hostId)
    })
    conn.on('sessions', () => this.emit('sessions', link.hostId))
    conn.start()
  }
}

const tooOld = () => new UpdateFailed('The daemon inside this app is older', 'update_older')

function parse(text: string): DaemonCode {
  let code: DaemonCode
  try {
    code = decodeCode(text)
  } catch {
    throw new LinkRefused('bad_code')
  }
  // Outside the tailnet, the token and terminal content are not encrypted.
  const [a, b] = code.address.split('.').map(Number) as [number, number]
  const tailnet = a === 100 && b >= 64 && b < 128
  if (!tailnet && code.address !== '127.0.0.1') throw new LinkRefused('not_tailnet')
  return code
}

async function call(url: string, init: RequestInit, timeoutMs = REQUEST_MS): Promise<Response | undefined> {
  return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) }).catch(() => undefined)
}

/** Detached Ed25519 signature over the exact daemon bytes. Trust is enforced by the receiver. Without one, nothing is sent. */
function readSignature(path: string): string | undefined {
  const signature = readIfExists(path)
    ?.toString('utf8')
    .replace(/\r?\n$/, '')
  if (!signature) return undefined
  const bytes = Buffer.from(signature, 'base64')
  return bytes.length === 64 && bytes.toString('base64') === signature ? signature : undefined
}

function readIfExists(path: string): Buffer | undefined {
  try {
    return readFileSync(path)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw e
  }
}

function readDaemon(path: string, log: (line: string) => void) {
  try {
    const data = readFileSync(path)
    const sha256 = createHash('sha256').update(data).digest('hex')
    return { data, signature: readSignature(path + '.sig'), sha256, app: appId(sha256), build: buildOf(data) }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    log(`could not read the Pitter daemon inside the app: ${(e as NodeJS.ErrnoException).code ?? 'unknown error'}`)
    return undefined
  }
}
