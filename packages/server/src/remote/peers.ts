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
const address = z
  .string()
  .max(256)
  .regex(/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+\.ts\.net(?::[0-9]{1,5})?$/i)
const invite = z.strictObject({ address, code, id })
const claim = z.strictObject({ code, id, name, target: id })
const accepted = z.strictObject({ id, name, token: z.string().length(43) })
const packet = z.strictObject({ cursor: z.int().nonnegative(), items: z.array(z.unknown()).max(32) })
const exchange = z.strictObject({
  id,
  action: z.enum(['probe', 'unlink']).optional(),
  cursor: z.int().nonnegative(),
  items: z.array(z.unknown()).max(32),
})
const key = 'peer.links.v1'
const hash = (s: string) => createHash('sha256').update(s).digest('hex')
type Link = { id: string; name: string; last?: number } & (
  | { role: 'listener'; hash: string }
  | { role: 'caller'; address: string; sealed: string; sent: number; received: number }
)
const maxBytes = 8 * 1024 * 1024
async function post(url: string, body: unknown, signal: AbortSignal, token?: string) {
  const res = await fetch(url, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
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
  private codes = new OneTimeCodes<true>()
  private links: Link[]
  private failed = new Set<string>()
  private active = new Map<string, AbortController>()
  private timer: NodeJS.Timeout | undefined
  private stop = new AbortController()
  private readonly label = hostname().slice(0, 128)
  constructor(
    private store: Store,
    private box: SecretBox | undefined,
    private request = post,
  ) {
    this.links = store.getSetting<Link[]>(key, [])
  }
  start() {
    this.timer = setInterval(() => this.tick(), 5000)
    this.timer.unref()
    this.tick()
  }
  close() {
    clearInterval(this.timer)
    this.stop.abort()
    for (const c of this.active.values()) c.abort()
  }
  private save(links: Link[]) {
    this.store.setSetting(key, links)
    this.links = links
  }
  private add(link: Link) {
    if (this.stop.signal.aborted || this.links.some((x) => x.id === link.id) || this.links.length >= 64)
      throw Error('Cannot add link')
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
      peers: this.links.map(({ id, name, last }) => ({
        id,
        name,
        last,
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
  accept(input: unknown) {
    const body = claim.parse(input)
    if (!this.codes.take(body.code)) throw Error('Invalid code')
    const mine = this.store.replica.enable()
    if (body.target !== mine || body.id === mine) throw Error('Wrong device')
    const token = randomBytes(32).toString('base64url')
    this.add({ role: 'listener', id: body.id, name: body.name, hash: hash(token) })
    return { id: mine, name: this.label, token }
  }
  async join(input: unknown) {
    const offer = invite.parse(input)
    if (!this.box || this.links.length >= 64 || this.links.some((x) => x.id === offer.id)) throw Error('Cannot join')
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
  receive(input: unknown, token: string) {
    const body = exchange.parse(input)
    const link = this.links.find((x) => x.id === body.id)
    if (link?.role !== 'listener' || !sameToken(hash(token), link.hash)) throw Error('Unknown device')
    if (body.action) {
      if (body.action === 'unlink') this.forget(link.id)
      return { id: this.store.replica.enable(), action: body.action }
    }
    this.store.replica.apply(body.items)
    link.last = Date.now()
    return this.store.replica.page(body.cursor)
  }
  private tick() {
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
      throw Error('Unknown device')
    for (let i = 0; i < 8; i++) {
      signal.throwIfAborted()
      const page = this.store.replica.page(link.sent)
      const data = packet.parse(
        await this.request(
          link.address + '/api/v1/peers/exchange',
          { id: this.store.replica.enable(), items: page.items, cursor: link.received },
          signal,
          token,
        ),
      )
      signal.throwIfAborted()
      if (!this.links.includes(link) || data.cursor < link.received) return
      this.store.replica.apply(data.items)
      link.last = Date.now()
      if (!data.items.length && !page.items.length) break
      link.sent = page.cursor
      link.received = data.cursor
      this.save(this.links)
    }
  }
}

export function mountPeerTransport(app: Hono, peers: Peers) {
  app.use('/api/v1/peers/*', bodyLimit({ maxSize: maxBytes }))
  for (const path of ['claim', 'exchange']) {
    app.post('/api/v1/peers/' + path, async (c) => {
      c.header('cache-control', 'no-store')
      if (c.req.header('origin') !== undefined) return c.json({ code: 'forbidden' }, 403)
      try {
        const body: unknown = await c.req.json()
        if (path === 'claim') return c.json(peers.accept(body))
        const token = /^Bearer (\S+)$/.exec(c.req.header('authorization') ?? '')?.[1]
        if (token) return c.json(peers.receive(body, token))
      } catch {}
      return c.json({ code: 'forbidden' }, 403)
    })
  }
}
export function mountPeerAdmin(app: Hono, peers: Peers, url: () => Promise<string | undefined>) {
  app.get('/api/v1/peers', (c) => c.json(peers.status()))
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
