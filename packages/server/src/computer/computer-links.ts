import { ComputerPolicies } from './computer-policy.js'
import { refOf } from './computer-target.js'
import type { ComputerPolicyChange } from '@pitter/protocol'
import type { Store } from '../storage/store.js'
import { localComputer } from './local-computer.js'
import { EventEmitter } from 'node:events'
import type { ApiErrorCode, HostComputer, HostComputerOff } from '@pitter/protocol'
import { LookupError, reason } from '../shared/errors.js'
import type { HostsService } from '../hosts/hosts-service.js'

export class ComputerRefused extends Error {
  constructor(
    readonly code: Extract<ApiErrorCode, `computer_${string}`>,
    message: string,
  ) {
    super(message)
  }
}

export class ComputerLinks extends EventEmitter {
  private active?: { hostId: string; platform: 'darwin' | 'win32' }
  private generation = 0

  readonly policies: ComputerPolicies
  constructor(
    store: Store,
    private readonly hosts: Pick<HostsService, 'summaries' | 'on'>,
    private readonly log: (line: string) => void,
    readonly computer = localComputer(),
  ) {
    super()
    this.policies = new ComputerPolicies(store, log)
    hosts.on('hosts', () => {
      if (this.active && !this.isLocal(this.active.hostId)) void this.disable(this.active.hostId)
    })
  }

  get(hostId: string) {
    if (this.active?.hostId !== hostId || !this.isLocal(hostId))
      throw new LookupError(403, 'App control is off on this device. The user has to turn it on in Pitter settings.')
    return { platform: this.active.platform }
  }

  private checkHost(hostId: string) {
    if (!this.isLocal(hostId))
      throw new ComputerRefused('computer_wrong_host', 'Choose this computer in Pitter settings.')
  }

  async policyList(hostId: string) {
    this.checkHost(hostId)
    const link = this.active?.hostId === hostId ? this.active : undefined
    const apps = link ? await this.computer.apps().catch(() => []) : []
    return {
      rules: this.policies.list(hostId),
      apps: link
        ? [...new Map(apps.filter((a) => a.id).map((a) => [a.id!.toLowerCase(), refOf(a, link.platform)])).values()]
        : [],
    }
  }

  updatePolicy(hostId: string, input: ComputerPolicyChange, actor: string) {
    this.checkHost(hostId)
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
    const unknown = { locked: null, accessibility: null, screenshots: null }
    if (this.active?.hostId !== hostId || !this.isLocal(hostId))
      return { on: false, engine: 'off' as const, ...unknown }
    try {
      const { locked, missing } = await this.computer.info()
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
    if (this.active?.hostId !== hostId || !this.isLocal(hostId)) return { on: false }
    try {
      const { missing } = await this.computer.info()
      return { on: true, ...(missing.length ? { missing } : {}) }
    } catch (e) {
      return { on: true, error: reason(e) }
    }
  }

  async enable(hostId: string): Promise<HostComputer> {
    if (!this.isLocal(hostId))
      throw new ComputerRefused('computer_wrong_host', 'Choose this computer in Pitter settings.')
    const generation = ++this.generation
    const info = await this.computer.info().catch(() => {
      throw new ComputerRefused(
        'computer_unreachable',
        'App control is unavailable. Check the installation on this computer.',
      )
    })
    if (generation !== this.generation || !this.isLocal(hostId)) return { on: false }
    this.active = { hostId, platform: info.platform }
    this.emit('enabled')
    return { on: true, ...(info.missing.length ? { missing: info.missing } : {}) }
  }

  async disable(hostId: string): Promise<HostComputerOff> {
    if (this.isLocal(hostId) || this.active?.hostId === hostId) this.generation++
    if (this.active?.hostId === hostId) {
      this.active = undefined
      this.log(`app control off: ${hostId.slice(0, 8)}`)
      this.emit('off', hostId)
    }
    return {}
  }

  localEnabled() {
    return !!this.active && this.isLocal(this.active.hostId)
  }

  isLocal(hostId: string): boolean {
    return this.hosts.summaries().some((h) => h.id === hostId && h.isLocal)
  }
}
