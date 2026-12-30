import { LookupError } from '../shared/errors.js'
import type { AgentItem, CliEntry, PermissionMode } from '@pitter/protocol'
import type { LocalSessionPort } from '../hosts/local-session-port.js'

type Hosts = {
  localSessions?: LocalSessionPort
  router?: { check(hostId: string, sessionId: string, agent?: string): void }
  localProjects?(hostId: string): unknown
}
type Create = {
  sessionId: string
  worktreeId: string
  agent: string
  model?: string
  effort?: string
  permissionMode?: PermissionMode
}
type Wait = { requestId: string; timeoutMs: number }
type Result =
  | {
      status: 'done'
      outcome: 'success' | 'failure' | 'cancellation'
      shared: false
      sessionId: string
      answer?: string
    }
  | { status: 'timed_out'; stage: 'queued' | 'turn_running'; sessionId: string; blockedOn?: 'permission' }
  | { status: 'unproven'; reason: 'receipt_unavailable' | 'turn_outcome_unknown' }

async function wait(sessions: LocalSessionPort, hostId: string, { requestId, timeoutMs }: Wait): Promise<Result> {
  const result = await sessions.waitAutomation({ hostId, requestId, timeoutMs }).catch(() => undefined)
  if (!result) return { status: 'unproven', reason: 'receipt_unavailable' }
  const { status, blockedOn, sessionId } = result
  switch (status) {
    case 'uncertain':
      return { status: 'unproven', reason: 'turn_outcome_unknown' }
    case 'queued':
    case 'turn_running':
      return { status: 'timed_out', stage: status, sessionId, ...(blockedOn ? { blockedOn } : {}) }
    case 'done':
      return { status: 'done', outcome: 'success', shared: false, sessionId, answer: result.text }
    case 'failed':
      return { status: 'done', outcome: 'failure', shared: false, sessionId }
    case 'canceled':
      return { status: 'done', outcome: 'cancellation', shared: false, sessionId }
  }
}

function entry(item: AgentItem): CliEntry[] {
  const { kind, tool, approval, ask } = item
  if (kind === 'user' || kind === 'assistant')
    return [{ kind: 'message', role: kind, text: item.text ?? '', shortened: false }]
  if (kind === 'tool' && tool) return [{ kind, name: tool.name, state: tool.state, shortened: false }]
  if (kind === 'approval' && approval)
    return [{ kind, text: approval.title, pending: approval.state === 'pending', shortened: false }]
  if (kind === 'question' && ask)
    return [
      { kind, text: ask.questions.map((q) => q.text).join('\n'), pending: ask.state === 'pending', shortened: false },
    ]
  if (kind === 'status' && item.id.startsWith('status:') && item.text)
    return [{ kind: 'error', text: item.text, shortened: false }]
  return []
}

export function localWork<T extends object>(hosts: T & Hosts, hostId: string) {
  const sessions = hosts.localSessions
  if (!sessions || !hosts.localProjects?.(hostId)) return
  const snapshot = (id: string) => sessions.snapshot(hostId, id)
  return {
    sessions,
    async createEmptyAgentSession({ permissionMode, ...options }: Create) {
      if (permissionMode !== undefined && permissionMode !== 'ask')
        throw new Error('Auto-approval is not available on this device or account. Choose another permission.')
      await sessions.ensureAutomation({ ...options, hostId, permissionMode })
    },
    async sendToAgent({ id, text, requestId }: { id: string; text: string; requestId: string }) {
      hosts.router?.check(hostId, id, sessions.list(hostId).find((s) => s.sessionId === id)?.agent)
      const { sessionId, status } = await sessions.submitAutomation({ hostId, sessionId: id, text, requestId })
      return { sessionId, delivery: status }
    },
    waitForAgent: (args: Wait) => wait(sessions, hostId, args),
    async readAgent({ id, limit, terminalOnly }: { id: string; limit: number; terminalOnly?: boolean }) {
      if (terminalOnly) throw new Error('That chat is closed or does not exist.')
      const all = snapshot(id).items.flatMap(entry)
      const start = Math.max(0, all.length - Math.max(0, limit))
      return { kind: 'chat' as const, entries: all.slice(start), limited: start > 0 }
    },
    async agentLoad(id: string) {
      const { items, queue, working } = snapshot(id)
      const asks = items.filter((i) => i.approval?.state === 'pending' || i.ask?.state === 'pending').length
      const last = items.findLast((i) => i.kind === 'turn')
      return {
        working,
        asks,
        queued: queue?.messages.length ?? 0,
        background: 0,
        ...(!working && last?.label === 'failed' ? { failedItemId: last.id } : {}),
      }
    },
    async agentPlaces(id: string) {
      return sessions.list(hostId).some((s) => s.sessionId === id) ? 1 : 0
    },
    async stopAgent(sessionId: string) {
      sessions.stop({ type: 'agent.stop', v: 1, hostId, sessionId })
    },
    async closeAgentSession(sessionId: string) {
      sessions.close({ type: 'agent.close', v: 1, hostId, sessionId })
    },
    async agentRoot(id: string) {
      return snapshot(id).sessionId
    },
    listAgents: () => sessions.available(),
    models: (agent: string) => sessions.models(agent),
  }
}
export type LocalWork = NonNullable<ReturnType<typeof localWork>>

export function requireLocalWork<T extends object>(hosts: T & Hosts, hostId: string) {
  const work = localWork(hosts, hostId)
  if (!work) throw new LookupError(400, 'Choose a project folder.')
  return work
}
