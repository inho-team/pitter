import { MAX_PEERS, address, PeerSetup, setupCode, type Introduction } from './peer-setup.js'
import { createHash, randomBytes } from 'node:crypto'
import { hostname } from 'node:os'
import type { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import * as z from 'zod'
import { visible } from '../storage/replica-state.js'
import type { Store } from '../storage/store.js'
import type { SecretBox } from '../shared/secret-box.js'
import { OneTimeCodes } from '../shared/one-time-codes.js'
import { sameToken } from '../shared/http.js'

const name = z.string().trim().min(1).max(128)
const id = z.uuid()
const code = z.string().regex(/^[A-HJ-NP-Z2-9]{8}$/)
const invite = z.strictObject({ address, code, id })
const claim = z.strictObject({ code: z.union([code, setupCode]), id, name, target: id })
const accepted = z.strictObject({ id, name, token: z.string().length(43) })
const phone = z.strictObject({ address, code, expiresAt: z.int().positive() })
type Phone = z.infer<typeof phone>
// Legacy listeners use strict JSON schemas. Advertise the highest compatible version out of band.
const version = 2
const versionHeader = 'x-pitter-sync-version'
class PeerDenied extends Error {}
const packet = z.strictObject({
  version: z.literal(version).optional(),
  rejected: z.int().min(0).max(32).optional(),
  phone: phone.optional(),
  cursor: z.int().nonnegative(),
  items: z.array(z.unknown()).max(32),
})
const exchange = z.strictObject({
  id,
  phone: phone.optional(),
  action: z.enum(['probe', 'unlink']).optional(),
  cursor: z.int().nonnegative(),
  items: z.array(z.unknown()).max(32),
})
const key = 'peer.links.v1'
const hash = (s: string) => createHash('sha256').update(s).digest('hex')
type Link = { id: string; name: string; last?: number } & (
  | { role: 'listener'; hash: string }
  | {
      role: 'caller'
      uploadGap?: boolean
      downloadGap?: boolean
      address: string
      sealed: string
      sent: number
      received: number
    }
)
const maxBytes = 8 * 1024 * 1024
async function post(url: string, body: unknown, signal: AbortSignal, token?: string, partial = false) {
  const res = await fetch(url, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    headers: {
      'content-type': 'application/json',
      [versionHeader]: String(version),
      ...(partial ? { 'x-pitter-sync-partial': '1' } : {}),
      ...(token ? { authorization: 'Bearer ' + token } : {}),
    },
    body: JSON.stringify(body),
  })
  if (!res.ok || !res.body) throw Error('Peer unavailable')
  const reader = res.body.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > maxBytes) throw Error('Peer batch too large')
      parts.push(value)
    }
  } finally {
    await reader.cancel()
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8')) as unknown
}

export class Peers {
  private sharing?: { id: string; offer: Phone; live: () => boolean; cancel: () => void } | undefined
  private incoming = new Map<string, Phone>()
  sharePhone(
    id: string,
    origin?: string,
    issue?: () => { code: string; expiresAt: number; live: () => boolean; cancel: () => void },
  ) {
    if (!this.links.some((l) => l.id === id)) throw Error('Unknown computer')
    this.sharing?.cancel()
    this.sharing = undefined
    if (origin && issue) {
      const { code, expiresAt, live, cancel } = issue()
      this.sharing = { id, offer: { address: origin, code, expiresAt }, live, cancel }
    }
    this.tick()
  }
  private outgoing(id: string) {
    const s = this.sharing
    return s?.id === id && s.live() ? { phone: s.offer } : {}
  }
  private acceptPhone(id: string, p?: Phone) {
    if (p && p.expiresAt > Date.now() && p.expiresAt <= Date.now() + 305000) this.incoming.set(id, p)
    else this.incoming.delete(id)
  }
  phoneGroup(base: string) {
    if (!address.safeParse(base).success) return []
    const domain = new URL(base).hostname.split('.').slice(1).join('.')
    return this.links
      .flatMap((l) => {
        const p = this.incoming.get(l.id)
        if (
          !p ||
          !l.last ||
          Date.now() - l.last > 15000 ||
          p.expiresAt <= Date.now() ||
          p.address === base ||
          new URL(p.address).hostname.split('.').slice(1).join('.') !== domain
        )
          return []
        return [p]
      })
      .slice(0, 7)
  }
  private setup: PeerSetup | undefined
  private codes = new OneTimeCodes<true>()
  private links: Link[]
  private failed = new Set<string>()
  private active = new Map<string, AbortController>()
  private timer: NodeJS.Timeout | undefined
  private stop = new AbortController()
  private reports = new Map<string, number>()
  private confirmed = new WeakMap<Link, number>()
  private offered = new WeakMap<Link, number>()
  report(reason: 'forbidden' | 'invalid' | 'too large' | 'unavailable' | 'rejected documents') {
    const now = Date.now()
    if ((this.reports.get(reason) ?? 0) > now) return
    this.reports.set(reason, now + 60000)
    this.log?.('Peer sync: ' + reason)
  }
  private acknowledge(link: Link, cursor: number) {
    this.confirmed.set(link, cursor)
    const floor = Math.min(...this.links.map((x) => this.confirmed.get(x) ?? 0))
    if (floor > 0) this.store.replica.compact(floor)
  }
  private readonly label = hostname().slice(0, 128)
  constructor(
    private store: Store,
    private box: SecretBox | undefined,
    private request = post,
    private log?: (line: string) => void,
  ) {
    this.links = store.getSetting<Link[]>(key, [])
  }
  start() {
    this.timer = setInterval(() => this.tick(), 5000)
    this.timer.unref()
    this.tick()
  }
  setSetup(url?: string) {
    this.setup = url
      ? new PeerSetup(this.store.replica.enable(), address.parse(url), (id) => this.links.some((l) => l.id === id))
      : undefined
    this.tick()
  }
  close() {
    this.sharing?.cancel()
    this.incoming.clear()
    this.setup = undefined
    clearInterval(this.timer)
    this.stop.abort()
    for (const c of this.active.values()) c.abort()
  }
  private save(links: Link[]) {
    this.store.setSetting(key, links)
    this.links = links
  }
  private add(link: Link) {
    if (this.stop.signal.aborted || this.links.some((x) => x.id === link.id) || this.links.length >= MAX_PEERS)
      throw new PeerDenied('Cannot add link')
    this.save([...this.links, link])
  }
  async reseal(change: (data: Buffer) => Promise<Buffer | undefined>) {
    for (const link of this.links) {
      if (link.role !== 'caller') continue
      const before = link.sealed
      const next = await change(Buffer.from(before, 'base64'))
      if (next && this.links.includes(link) && link.sealed === before) {
        link.sealed = next.toString('base64')
        this.save(this.links)
      }
    }
  }
  private forget(id: string) {
    if (this.sharing?.id === id) this.sharing.cancel()
    this.incoming.delete(id)
    this.setup = undefined
    this.failed.delete(id)
    this.active.get(id)?.abort()
    this.save(this.links.filter((x) => x.id !== id))
  }
  async remove(id: string) {
    const link = this.links.find((x) => x.id === id)
    this.forget(id)
    if (link?.role !== 'caller') return true
    try {
      if (!this.box) return false
      const token = await this.box.open(Buffer.from(link.sealed, 'base64'))
      await this.control(link.address, token, 'unlink', this.stop.signal)
      return true
    } catch {
      return false
    }
  }
  private async control(origin: string, token: string, action: 'probe' | 'unlink', signal: AbortSignal) {
    const answer = await this.request(
      origin + '/api/v1/peers/exchange',
      { id: this.store.replica.enable(), action, items: [], cursor: 0 },
      signal,
      token,
    )
    return z.strictObject({ id, action: z.literal(action) }).parse(answer).id
  }
  status() {
    return {
      ...(this.setup?.live ? { setupUntil: this.setup.until } : {}),
      peers: this.links.map(({ id, name, last }) => ({
        id,
        name,
        last,
        ...(this.outgoing(id).phone ? { sharingPhone: true } : {}),
        ...((this.incoming.get(id)?.expiresAt ?? 0) > Date.now() ? { phoneReady: true } : {}),
        ...(this.failed.has(id) || (last && Date.now() - last > 30000) ? { offline: true } : {}),
      })),
      projects: this.store.replica
        .documents('projects')
        .filter((d) => !d.deleted)
        .map((d) => ({ ...visible(d), id: d.id })),
      conflicts: this.store.replica.conflicts(),
    }
  }
  invite(url: string) {
    const origin = address.parse(url)
    this.codes.drop(() => true)
    const { code, expiresAt } = this.codes.create(true)
    return { invite: { id: this.store.replica.enable(), address: origin, code }, expiresAt }
  }
  accept(input: unknown, source?: string) {
    const body = claim.parse(input)
    // Tailscale Serve may now route this hostname to a different profile.
    // A misrouted request must not consume that profile's invitation or retry budget.
    const mine = this.store.replica.identity()
    if (!mine || body.target !== mine || body.id === mine) throw new PeerDenied('Wrong device')
    if (!(body.code.length === 8 ? this.codes.take(body.code, source) : this.setup?.take(body.code, body.id)))
      throw new PeerDenied('Invalid code')
    const token = randomBytes(32).toString('base64url')
    this.add({ role: 'listener', id: body.id, name: body.name, hash: hash(token) })
    return { id: mine, name: this.label, token }
  }
  async join(input: unknown) {
    return this.connect(invite.parse(input))
  }
  private async connect(offer: z.infer<typeof invite> | Introduction, setup?: PeerSetup) {
    if (!this.box || this.links.length >= MAX_PEERS || this.links.some((x) => x.id === offer.id))
      throw Error('Cannot join')
    const mine = this.store.replica.enable()
    if (mine === offer.id) throw Error('Cannot pair with self')
    const result = accepted.parse(
      await this.request(
        offer.address + '/api/v1/peers/claim',
        { id: mine, name: this.label, code: offer.code, target: offer.id },
        this.stop.signal,
      ),
    )
    if (result.id !== offer.id) throw Error('Wrong computer')
    try {
      const sealed = (await this.box.seal(result.token)).toString('base64')
      if (setup && (this.setup !== setup || !setup.live)) throw Error('Setup ended')
      this.add({
        role: 'caller',
        id: result.id,
        name: result.name,
        address: offer.address,
        sealed,
        sent: 0,
        received: 0,
      })
    } catch (error) {
      await this.control(offer.address, result.token, 'unlink', this.stop.signal).catch(() => {})
      throw error
    }
    this.tick()
  }
  receiveSetup(input: unknown, token: string) {
    const { id: sender } = z.object({ id }).parse(input)
    const link = this.links.find((l) => l.id === sender)
    const setup = this.setup
    if (link?.role !== 'listener' || !sameToken(hash(token), link.hash) || !setup?.live)
      throw new PeerDenied('Setup unavailable')
    setup.receive(sender, input, (intro) => this.connect(intro, setup))
    return setup.send(sender)
  }
  receive(input: unknown, token: string, maximum = 1, partial = false) {
    const body = exchange.parse(input)
    const link = this.links.find((x) => x.id === body.id)
    if (link?.role !== 'listener' || !sameToken(hash(token), link.hash)) throw new PeerDenied('Unknown device')
    if (body.action) {
      if (body.action === 'unlink') this.forget(link.id)
      return { id: this.store.replica.enable(), action: body.action }
    }
    const rejected = this.store.replica.apply(body.items, true)
    if (rejected) this.report('rejected documents')
    // Only acknowledge a page actually offered to this link in this session.
    if (maximum >= version && !partial && this.offered.get(link) === body.cursor) this.acknowledge(link, body.cursor)
    const page = this.store.replica.page(body.cursor)
    if (maximum >= version && !partial) this.offered.set(link, page.cursor)
    link.last = Date.now()
    this.acceptPhone(link.id, body.phone)
    return {
      ...(maximum >= version ? { version, rejected } : {}),
      ...page,
      ...this.outgoing(link.id),
    }
  }
  private tick() {
    if (!this.setup?.live) this.setup = undefined
    for (const link of this.links) {
      if (link.role !== 'caller' || this.active.has(link.id)) continue
      const ctl = new AbortController()
      this.active.set(link.id, ctl)
      void this.sync(link, ctl.signal)
        .then(
          () => this.failed.delete(link.id),
          () => {
            if (!ctl.signal.aborted) this.failed.add(link.id)
          },
        )
        .finally(() => this.active.delete(link.id))
    }
  }
  private async sync(link: Extract<Link, { role: 'caller' }>, signal: AbortSignal) {
    if (!this.box) throw Error('System keychain unavailable')
    const token = await this.box.open(Buffer.from(link.sealed, 'base64'))
    // Never upload a backlog before checking that the other side still accepts this link.
    if (
      this.store.replica.page(link.sent).items.length &&
      (await this.control(link.address, token, 'probe', signal)) !== link.id
    )
      throw new PeerDenied('Unknown device')
    for (let i = 0; i < 8; i++) {
      signal.throwIfAborted()
      const page = this.store.replica.page(link.sent)
      const data = packet.parse(
        await this.request(
          link.address + '/api/v1/peers/exchange',
          { ...this.outgoing(link.id), id: this.store.replica.enable(), items: page.items, cursor: link.received },
          signal,
          token,
          link.downloadGap,
        ),
      )
      signal.throwIfAborted()
      if (!this.links.includes(link) || data.cursor < link.received) return
      const rejected = this.store.replica.apply(data.items, true)
      if (rejected) link.downloadGap = true
      if (data.rejected) link.uploadGap = true
      if (rejected || data.rejected) this.report('rejected documents')
      if (data.version === version && !link.uploadGap) this.acknowledge(link, page.cursor)
      this.acceptPhone(link.id, data.phone)
      link.last = Date.now()
      if (!data.items.length && !page.items.length) break
      link.sent = page.cursor
      link.received = data.cursor
      this.save(this.links)
    }
    const setup = this.setup
    if (setup?.live) {
      try {
        const reply = await this.request(link.address + '/api/v1/peers/setup', setup.send(link.id), signal, token)
        if (this.setup === setup && !signal.aborted)
          setup.receive(link.id, reply, (intro) => this.connect(intro, setup))
      } catch {
        // Ordinary sync stays available when another computer has group setup turned off.
      }
    }
  }
}

export function mountPeerTransport(app: Hono, peers: Peers) {
  app.use(
    '/api/v1/peers/*',
    bodyLimit({
      maxSize: maxBytes,
      onError: (c) => {
        peers.report('too large')
        return c.json({ code: 'too_large' }, 413)
      },
    }),
  )
  for (const path of ['claim', 'exchange', 'setup']) {
    app.post('/api/v1/peers/' + path, async (c) => {
      c.header('cache-control', 'no-store')
      try {
        if (c.req.header('origin') !== undefined) throw new PeerDenied()
        const body: unknown = await c.req.json()
        if (path === 'claim')
          return c.json(
            peers.accept(
              body,
              (c.env as Partial<import('@hono/node-server').HttpBindings> | undefined)?.incoming?.socket?.remoteAddress,
            ),
          )
        const token = /^Bearer (\S+)$/.exec(c.req.header('authorization') ?? '')?.[1]
        if (token && path === 'setup') return c.json(peers.receiveSetup(body, token))
        if (!token) throw new PeerDenied()
        const maximum = z.coerce
          .number()
          .int()
          .positive()
          .parse(c.req.header(versionHeader) ?? 1)
        return c.json(peers.receive(body, token, maximum, c.req.header('x-pitter-sync-partial') === '1'))
      } catch (error) {
        if (error instanceof PeerDenied) {
          peers.report('forbidden')
          return c.json({ code: 'forbidden' }, 403)
        }
        if (error instanceof z.ZodError || error instanceof SyntaxError) {
          peers.report('invalid')
          return c.json({ code: 'invalid' }, 400)
        }
        peers.report('unavailable')
        return c.json({ code: 'unavailable' }, 500)
      }
    })
  }
}
export function mountPeerAdmin(
  app: Hono,
  peers: Peers,
  url: () => Promise<string | undefined>,
  issue?: Parameters<Peers['sharePhone']>[2],
) {
  app.post('/api/v1/peers/phone', async (c) => {
    const input = z.strictObject({ id, enabled: z.boolean() }).safeParse(await c.req.json().catch(() => null))
    if (!input.success || !issue) return c.json({ code: 'invalid' }, 400)
    const base = input.data.enabled ? await url() : undefined
    if (input.data.enabled && !address.safeParse(base).success) return c.json({ code: 'unavailable' }, 409)
    try {
      peers.sharePhone(input.data.id, base, issue)
      return c.json(peers.status())
    } catch {
      return c.json({ code: 'unavailable' }, 409)
    }
  })
  app.get('/api/v1/peers', (c) => c.json(peers.status()))
  app.post('/api/v1/peers/group', async (c) => {
    const input = z.strictObject({ enabled: z.boolean() }).safeParse(await c.req.json().catch(() => null))
    if (!input.success) return c.json({ code: 'invalid' }, 400)
    const base = input.data.enabled ? await url() : undefined
    if (input.data.enabled && (!base || !address.safeParse(base).success)) return c.json({ code: 'unavailable' }, 409)
    peers.setSetup(base)
    return c.json(peers.status())
  })
  app.post('/api/v1/peers/invite', async (c) => {
    c.header('cache-control', 'no-store')
    const base = await url()
    if (!base || !address.safeParse(base).success)
      return c.json({ code: 'unavailable', message: 'Enable Tailscale access first.' }, 409)
    return c.json(peers.invite(base))
  })
  app.post('/api/v1/peers/join', async (c) => {
    try {
      await peers.join(await c.req.json())
      return c.json(peers.status())
    } catch {
      return c.json({ code: 'pairing_failed', message: 'Check the invitation and connection.' }, 400)
    }
  })
  app.delete('/api/v1/peers/:id', async (c) => {
    const notified = await peers.remove(c.req.param('id'))
    return c.json({ ...peers.status(), notified })
  })
}
