import { randomBytes, randomUUID } from 'node:crypto'
import * as z from 'zod'

// Bound simultaneous five-second polls, credentials and temporary setup offers per computer.
export const MAX_PEERS = 64
export const address = z
  .string()
  .max(256)
  .regex(/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+\.ts\.net(?::[0-9]{1,5})?$/i)
export const setupCode = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const member = z.strictObject({ id: z.uuid(), session: z.uuid() })
const offer = member.extend({ code: setupCode })
const introduction = offer.extend({ address })
const setup = z.strictObject({
  id: z.uuid(),
  session: z.uuid(),
  address,
  neighbors: z.array(member).max(MAX_PEERS),
  offers: z.array(offer).max(MAX_PEERS),
  introductions: z.array(introduction).max(MAX_PEERS),
})
type Hello = z.infer<typeof setup>
export type Introduction = z.infer<typeof introduction>

// Temporary, explicitly enabled on every computer. A trusted intermediary forwards
// only a single-use invitation for the named pair. Durable link tokens never pass through it.
export class PeerSetup {
  readonly session = randomUUID()
  readonly until = Date.now() + 300000
  private neighbors = new Map<string, { hello: Hello; at: number }>()
  private codes = new Map<string, { forId: string; session: string; code: string; via: string }>()
  private joining = new Set<string>()
  constructor(
    private mine: string,
    private origin: string,
    private linked: (id: string) => boolean,
  ) {}
  get live() {
    return Date.now() < this.until
  }
  take(code: string, id: string) {
    const target = this.codes.get(id)
    if (!this.live || !target || target.code !== code || !this.linked(target.via)) return false
    this.codes.delete(id)
    return true
  }
  send(to: string): Hello {
    const neighbors: Hello['neighbors'] = []
    const introductions: Introduction[] = []
    const offers: Hello['offers'] = []
    const target = this.neighbors.get(to)?.hello
    for (const [id, { hello, at }] of this.neighbors) {
      if (!this.linked(id) || id === to || Date.now() - at > 30000) continue
      neighbors.push({ id, session: hello.session })
      const ticket = hello.offers.find((o) => o.id === to && o.session === target?.session)
      if (ticket) introductions.push({ id, address: hello.address, session: ticket.session, code: ticket.code })
    }
    for (const peer of target?.neighbors ?? []) {
      // Exactly one side initiates, even when several paths join the same two devices.
      if (peer.id >= this.mine || this.linked(peer.id)) continue
      let ticket = this.codes.get(peer.id)
      if (!ticket || ticket.session !== peer.session) {
        if (this.codes.size >= MAX_PEERS) continue
        ticket = { forId: peer.id, session: peer.session, code: randomBytes(32).toString('base64url'), via: to }
        this.codes.set(peer.id, ticket)
      }
      offers.push({ id: peer.id, session: peer.session, code: ticket.code })
    }
    return { id: this.mine, session: this.session, address: this.origin, neighbors, offers, introductions }
  }
  receive(from: string, input: unknown, connect: (intro: Introduction) => Promise<void>) {
    const hello = setup.parse(input)
    if (!this.live || !this.linked(from) || hello.id !== from) throw Error('Unexpected setup peer')
    this.neighbors.set(from, { hello, at: Date.now() })
    for (const intro of hello.introductions) {
      if (
        intro.session !== this.session ||
        intro.id <= this.mine ||
        this.linked(intro.id) ||
        this.joining.has(intro.id)
      )
        continue
      if (this.joining.size >= 4) break
      this.joining.add(intro.id)
      void connect(intro)
        .catch(() => {})
        .finally(() => this.joining.delete(intro.id))
    }
  }
}
