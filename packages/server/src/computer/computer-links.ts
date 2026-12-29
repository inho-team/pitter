import { ComputerPolicies } from './computer-policy.js'
import { refOf } from './computer-target.js'
import type { ComputerPolicyChange } from '@pitter/protocol'
import { EventEmitter } from 'node:events'
import { OrcaRpcError, type OrcaConnection } from '../orca/client.js'
import type { ApiErrorCode, HostComputer, HostComputerOff } from '@pitter/protocol'
import * as z from 'zod'
import { LookupError } from '../shared/errors.js'
import { reason } from '../shared/errors.js'
import type { HostsService } from '../hosts/hosts-service.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import type { Store } from '../storage/store.js'

/** A connection with control permission. Kept apart from the usual connection and used only for control commands. */
const Saved = z.object({
  hostId: z.string(),
  /** This is this computer, so Pitter also revokes it when turning off. */
  local: z.boolean(),
  platform: z.string(),
  connection: z.record(z.string(), z.unknown()),
})
type Saved = z.infer<typeof Saved>

export class ComputerRefused extends Error {
  constructor(
    readonly code: Extract<ApiErrorCode, `computer_${string}`>,
    message: string,
  ) {
    super(message)
  }
}

const field = (c: OrcaConnection, name: string) => (typeof c[name] === 'string' ? c[name] : undefined)
/** orca no longer accepts the connection (it was revoked on that device). */
export const isRevoked = (e: unknown) =>
  e instanceof OrcaRpcError && (e.code === 'unauthorized' || e.code === 'forbidden')
export const RECONNECT = 'The control connection was revoked. Turn app control off and on again in Pitter settings.'

/** One control-only connection per device. Turning it off or deleting the device emits 'off' (device ID). */
export class ComputerLinks extends EventEmitter {
  readonly policies: ComputerPolicies
  constructor(
    private readonly store: Store,
    private readonly hosts: HostsService,
    private readonly deps: Pick<
      OrcaDeps,
      'pairFromCode' | 'localControlPairing' | 'revokeLocalPairing' | 'computer' | 'disabled'
    >,
    private readonly log: (line: string) => void,
  ) {
    super()
    this.policies = new ComputerPolicies(store, log)
    hosts.on('hosts', () => this.prune())
    this.prune()
  }

  get(hostId: string): { conn: OrcaConnection; platform: string } {
    const s = this.find(hostId)
    if (!s)
      throw new LookupError(403, 'App control is off on this device. The user has to turn it on in Pitter settings.')
    return { conn: s.connection, platform: s.platform }
  }

  async policyList(hostId: string) {
    this.hosts.connection(hostId)
    const link = this.find(hostId)
    const apps = link ? await this.deps.computer.apps(link.connection).catch(() => []) : []
    return {
      rules: this.policies.list(hostId),
      apps: link
        ? [...new Map(apps.filter((a) => a.id).map((a) => [a.id!.toLowerCase(), refOf(a, link.platform)])).values()]
        : [],
    }
  }

  updatePolicy(hostId: string, input: ComputerPolicyChange, actor: string) {
    this.hosts.connection(hostId)
    const wasHidden = this.policies
      .list(hostId)
      .some((rule) => rule.appId === input.appId.toLowerCase() && rule.mode === 'deny')
    this.policies.change(hostId, input, actor)
    this.emit(
      'policy',
      hostId,
      input.appId.toLowerCase(),
      'askId' in input ? input.askId : undefined,
      wasHidden || input.mode === 'deny',
    )
  }

  async inspect(hostId: string) {
    const saved = this.find(hostId)
    const unknown = { locked: null, accessibility: null, screenshots: null }
    if (!saved) return { on: false, engine: 'off' as const, ...unknown }
    try {
      const { locked, missing } = await this.deps.computer.info(saved.connection)
      return {
        on: true,
        engine: 'ready' as const,
        locked,
        accessibility: !missing.includes('accessibility'),
        screenshots: !missing.includes('screenshots'),
      }
    } catch {
      return { on: true, engine: 'unreachable' as const, ...unknown }
    }
  }

  async status(hostId: string): Promise<HostComputer> {
    const usual = this.hosts.connection(hostId)
    const s = this.find(hostId)
    if (!s) {
      if (this.isLocal(hostId)) return { on: false }
      const address = URL.parse(field(usual, 'endpoint') ?? '')?.hostname ?? '<address>'
      return { on: false, pair: `orca pair --address ${address} --grant-desktop-control --json` }
    }
    try {
      const { missing } = await this.deps.computer.info(s.connection)
      return { on: true, ...(missing.length ? { missing } : {}) }
    } catch (e) {
      return { on: true, error: isRevoked(e) ? RECONNECT : reason(e) }
    }
  }

  /** The code is used only in memory and is left out of errors and records. */
  async enable(hostId: string, given?: string): Promise<HostComputer> {
    const usual = this.hosts.connection(hostId)
    const local = this.isLocal(hostId)
    const made = local ? await this.pairHere() : undefined
    const code = made?.code ?? /orca:\/\/pair\?[^\s"'\\]+/.exec(given ?? '')?.[0]
    if (!code)
      throw new ComputerRefused(
        'computer_bad_code',
        'That is not a pairing code. Paste the output of orca pair as it is.',
      )
    try {
      const { connection } = await this.deps.pairFromCode(code).catch((e: unknown) => {
        this.log(
          `control connection failed: ${hostId.slice(0, 8)}: ${e instanceof Error ? e.constructor.name : typeof e}`,
        )
        throw new ComputerRefused(
          'computer_bad_code',
          'Could not connect with this code. It may have expired, so get a new one.',
        )
      })
      const key = field(connection, 'hostPublicKeyB64')
      if (!key || key !== field(usual, 'hostPublicKeyB64'))
        throw new ComputerRefused('computer_wrong_host', 'This code is for another device.')
      const info = await this.check(connection)
      await this.drop(hostId)
      const saved: Saved = { hostId, local, platform: info.platform, connection }
      this.store.computerLinks.save(hostId, saved, Date.now())
      this.emit('enabled')
      this.log(`app control on: ${hostId.slice(0, 8)}`)
      return { on: true, ...(info.missing.length ? { missing: info.missing } : {}) }
    } catch (e) {
      if (made) await this.revokeHere(made.deviceId)
      throw e
    }
  }

  async disable(hostId: string): Promise<HostComputerOff> {
    const gone = await this.drop(hostId)
    const id = gone && field(gone.connection, 'pairedDeviceId')
    return id && !gone.local ? { revoke: `orca pair revoke ${id}` } : {}
  }

  /** Removes the connection, and for this computer also revokes it in orca. Returns what was removed. */
  private async drop(hostId: string): Promise<Saved | undefined> {
    const s = this.find(hostId)
    if (!s) return undefined
    this.store.computerLinks.delete(hostId)
    this.log(`app control off: ${hostId.slice(0, 8)}`)
    this.emit('off', hostId)
    const id = field(s.connection, 'pairedDeviceId')
    if (id && s.local) await this.revokeHere(id)
    return s
  }

  private async pairHere() {
    try {
      return await this.deps.localControlPairing()
    } catch (e) {
      this.log(`control connection failed: ${e instanceof Error ? e.constructor.name : typeof e}`)
      throw new ComputerRefused('computer_pair_failed', 'Could not get a pairing code from orca on this computer.')
    }
  }

  private async revokeHere(id: string): Promise<void> {
    await this.deps
      .revokeLocalPairing(id)
      .catch((e: unknown) =>
        this.log(`could not revoke the control pairing: ${e instanceof Error ? e.constructor.name : typeof e}`),
      )
  }

  /** Checks whether the app list can be read. */
  private async check(conn: OrcaConnection) {
    try {
      await this.deps.computer.apps(conn)
      return await this.deps.computer.info(conn)
    } catch (e) {
      if (e instanceof OrcaRpcError && e.code === 'forbidden')
        throw new ComputerRefused(
          'computer_no_control',
          'This code has no control permission. Add --grant-desktop-control.',
        )
      throw new ComputerRefused('computer_unreachable', `Could not read the app list. ${reason(e)}`)
    }
  }

  localEnabled() {
    return this.saved().some((s) => s.local && this.isLocal(s.hostId))
  }

  isLocal(hostId: string): boolean {
    return this.store.listHosts().some((h) => h.id === hostId && h.isLocal)
  }

  /** The connection list is empty while turning on and off, so this goes by the saved devices. */
  private prune(): void {
    const known = new Set(this.store.listHosts().map((h) => h.id))
    this.policies.prune(known)
    for (const s of this.saved()) if (!known.has(s.hostId)) void this.drop(s.hostId)
  }

  private find(hostId: string): Saved | undefined {
    return this.saved().find((s) => s.hostId === hostId)
  }

  private saved(): Saved[] {
    if (this.deps.disabled) return []
    return this.store.computerLinks.list().flatMap((d) => {
      const r = Saved.safeParse(d)
      return r.success ? [r.data] : []
    })
  }
}
