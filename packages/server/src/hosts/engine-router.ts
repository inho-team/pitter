import { agentPermissionModes } from '@pitter/core-runtime/agent-permissions'
import { refinementModel, type Member, type PitterSettings } from '@pitter/protocol'
import { UsageGate, type Switch } from '../shared/usage-gate.js'
import { LookupError } from '../shared/errors.js'

type Sources = {
  summaries(): { id: string; isLocal?: boolean; state: string }[]
  capabilities(host: string): readonly string[]
}
type Status = { find(host: string, id: string): { agent: string } | undefined; available(host: string): string[] }
export function explain(text: string, choice?: Switch) {
  return choice ? '[Pitter · ' + choice.notice + ']\n' + text : text
}

export class EngineRouter extends UsageGate {
  ledger?: import('./agent-usage.js').AgentUsage
  constructor(
    private hosts: Sources,
    private watcher: Status,
    settings: () => PitterSettings['usage'],
    log: (line: string) => void,
    notice: (line: string, notify: boolean) => void,
  ) {
    super(settings, Date.now, log, notice)
  }
  pick(host: string, agent: string, model?: string, pinned = false, terminal = false) {
    try {
      const choice = this.route(host, agent, this.watcher.available(host), pinned, model)
      if (choice && !terminal && !agentPermissionModes(choice.agent, this.hosts.capabilities(host)).includes('ask'))
        throw new Error('The destination must support approval mode.')
      return choice
    } catch (e) {
      throw new LookupError(400, e instanceof Error ? e.message : 'Check usage settings.')
    }
  }
  verify(
    host: string,
    input: { agent: string; model?: string | undefined; pinned?: boolean | undefined },
    saved: { agent: string; model?: string },
  ) {
    const pick = this.pick(host, input.agent, input.model, input.pinned)
    if ((pick?.agent ?? input.agent) !== saved.agent || (pick ? pick.model : input.model) !== saved.model)
      throw new LookupError(400, 'The usage policy changed. Start a new task.')
    return pick
  }
  // A follow-up can arrive before the server publishes a newly created chat.
  private readonly started = new Map<string, string>()
  recordStart(host: string, session: string, agent: string, choice?: Switch) {
    const key = JSON.stringify([host, session])
    this.started.set(key, choice?.agent ?? agent)
    if (this.started.size > 512) this.started.delete(this.started.keys().next().value!)
    this.announce(host, choice)
  }
  check(host: string, session: string, fallback?: string) {
    const agent =
      this.watcher.find(host, session)?.agent ?? this.started.get(JSON.stringify([host, session])) ?? fallback
    if (agent) this.pick(host, agent, undefined, true)
  }
  preflight(host: string, agent: string) {
    const state = this.allowance(host, agent)
    if (state !== 'full') return state
    try {
      return this.pick(host, agent) ? 'ok' : 'blocked'
    } catch {
      return 'blocked'
    }
  }
  refinement() {
    const choice = refinementModel(this.hosts.summaries(), (id) => this.watcher.available(id))
    if (!choice) return
    const { host, engine, model } = choice
    this.pick(host, engine, model, true)
    return { engine, model }
  }
  local(m: Member) {
    const host = this.hosts.summaries().find((h) => h.isLocal && h.state === 'connected')
    if (!host) return
    const choice = this.route(host.id, m.engine, this.watcher.available(host.id), false, m.model)
    if (!choice) return
    const engine = choice.agent
    if (engine === 'antigravity') throw new Error('Select a supported text agent.')
    return { host: host.id, choice, engine }
  }
}
