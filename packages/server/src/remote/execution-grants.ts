import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { hostname } from 'node:os'
import * as z from 'zod'
import { sameToken } from '../shared/http.js'
import { OneTimeCodes } from '../shared/one-time-codes.js'
import type { SecretBox } from '../shared/secret-box.js'
import type { Store } from '../storage/store.js'
import { address, MAX_PEERS } from './peer-setup.js'

const version = z.literal(1)
const id = z.uuid()
const name = z.string().trim().min(1).max(128)
const code = z.string().regex(/^[A-HJ-NP-Z2-9]{8}$/)
const invite = z.strictObject({ address, id, code })
const claim = z.strictObject({ version, target: id, id, name, code })
export const tunnelPorts = z
  .array(
    z
      .int()
      .min(1)
      .max(65535)
      .refine((p) => p < 47800 || p > 47803),
  )
  .min(1)
  .max(16)
  .refine((v) => new Set(v).size === v.length)
const scope = z
  .strictObject({
    hostId: z.string().min(1).max(256),
    worktreeId: z.string().min(1).max(4096),
    project: z.string().min(1).max(1024),
    capabilities: z
      .array(z.enum(['terminal', 'chat']))
      .max(2)
      .refine((v) => new Set(v).size === v.length),
    ports: tunnelPorts.optional(),
  })
  .refine((s) => s.capabilities.length > 0 || !!s.ports)
const accepted = z.strictObject({
  version,
  target: id,
  id,
  name,
  scope,
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
})
export type ExecutionScope = z.infer<typeof scope>
export type ExecutionGrant = ExecutionScope & { id: string; name: string; role: 'listener' | 'caller' }
type Entry = { grant: ExecutionGrant } & ({ hash: string } | { sealed: string; address: string })
const grantsSetting = 'execution.grants.v1'
const deviceSetting = 'execution.device.v1'
const hash = (token: string) => createHash('sha256').update(token).digest('hex')
const label = hostname().slice(0, 128) || 'Pitter'

export class ExecutionGrants {
  private readonly codes = new OneTimeCodes<ExecutionScope>()
  constructor(
    private store: Store,
    private box?: SecretBox,
  ) {}

  // Execution must never create a replica or enable record sync.
  private device() {
    const existing = this.store.getSetting<string | undefined>(deviceSetting, undefined)
    if (existing) return existing
    const local = randomUUID()
    this.store.setSetting(deviceSetting, local)
    return local
  }

  private entries() {
    return this.store.getSetting<Entry[]>(grantsSetting, [])
  }

  private add(entry: Entry) {
    const entries = this.entries()
    if (entries.length >= MAX_PEERS || entries.some((e) => e.grant.id === entry.grant.id))
      throw Error('Cannot add connection')
    this.store.setSetting(grantsSetting, [...entries, entry])
  }

  list() {
    return this.entries().map((entry) => entry.grant)
  }

  get(id: string) {
    return this.list().find((grant) => grant.id === id)
  }

  revoke(id: string) {
    const entries = this.entries()
    const remaining = entries.filter((e) => e.grant.id !== id)
    if (entries.length === remaining.length) return false
    this.store.setSetting(grantsSetting, remaining)
    return true
  }

  invite(url: string, selection: ExecutionScope) {
    const origin = address.parse(url)
    const project = scope.parse(selection)
    if (this.entries().length >= MAX_PEERS) throw Error('Too many connections')
    this.codes.drop(() => true)
    const { code, expiresAt } = this.codes.create(project)
    return { invite: { address: origin, id: this.device(), code }, expiresAt }
  }

  prepare(input: unknown) {
    const offer = invite.parse(input)
    if (!this.box || this.entries().length >= MAX_PEERS) throw Error('Cannot join')
    const id = this.device()
    if (offer.id === id) throw Error('Cannot pair with self')
    return {
      address: offer.address,
      body: { version: 1 as const, target: offer.id, code: offer.code, id, name: label },
    }
  }

  accept(input: unknown, source?: string) {
    const body = claim.parse(input)
    const target = this.store.getSetting<string | undefined>(deviceSetting, undefined)
    if (body.target !== target || body.id === target) throw Error('Wrong computer')
    // OneTimeCodes.take accepts the exact expiry millisecond. Count expired attempts as failures.
    if (!this.codes.has(body.code)) this.codes.cancel(body.code)
    const scope = this.codes.take(body.code, source)
    if (!scope) throw Error('Invalid code')
    const id = randomUUID()
    const token = randomBytes(32).toString('base64url')
    this.add({ grant: { id, name: body.name, role: 'listener', ...scope }, hash: hash(token) })
    return { version: 1 as const, target, id, name: label, token, scope }
  }

  async save(input: unknown, reply: unknown) {
    const offer = invite.parse(input)
    const result = accepted.parse(reply)
    if (!this.box || result.target !== offer.id || result.target === this.device()) throw Error('Cannot join')
    const sealed = (await this.box.seal(result.token)).toString('base64')
    const grant: ExecutionGrant = { id: result.id, name: result.name, role: 'caller', ...result.scope }
    this.add({ grant, address: offer.address, sealed })
    return grant
  }

  authorize(id: string, token: string, version: number, capability?: ExecutionScope['capabilities'][number]) {
    const entry = this.entries().find((e) => e.grant.id === id)
    if (version !== 1 || !entry || !('hash' in entry) || !sameToken(hash(token), entry.hash))
      throw Error('Unknown connection')
    const { hostId, worktreeId, project, capabilities, ports } = entry.grant
    if (!scope.safeParse({ hostId, worktreeId, project, capabilities, ports }).success) throw Error('Permission denied')
    if (capability && !entry.grant.capabilities.includes(capability)) throw Error('Permission denied')
    return entry.grant
  }

  async caller(id: string) {
    const entry = this.entries().find((e) => e.grant.id === id)
    if (!entry || !('sealed' in entry) || !this.box) throw Error('Cannot connect')
    const token = await this.box.open(Buffer.from(entry.sealed, 'base64'))
    if (!this.get(id)) throw Error('Connection removed')
    return { ...entry.grant, address: address.parse(entry.address), token }
  }
}
