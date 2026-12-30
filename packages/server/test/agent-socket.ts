import { tmpdir } from 'node:os'
import { onTestFinished, vi } from 'vitest'
import type { ClientMessage, ServerMessage } from '@pitter/protocol'
import { LocalSessions } from '../src/agents/local-session.js'
import { AgentRelay } from '../src/agents/agent-relay.js'
import { AgentStatusWatcher } from '../src/agents/agent-status.js'
import { LocalViews } from '../src/agents/local-views.js'
import { HeldFiles } from '../src/agents/agent-files.js'
import type { LocalProvider, ProviderTurn } from '../src/agents/local-provider.js'
import { TeamsService } from '../src/teams/teams.js'
import { handleAgent, type AgentWsOptions } from '../src/app/agent-ws.js'
import { SessionLeases } from '../src/app/session-leases.js'
import { tempStore } from './temp-store.js'

export function screen() {
  const got: ServerMessage[] = []
  return { got, send: (m: ServerMessage) => got.push(m), bufferedAmount: () => 0 }
}

export const create = {
  v: 1,
  type: 'agent.create',
  hostId: 'h',
  worktreeId: 'w',
  agent: 'claude',
  text: 'start',
  reqId: 'start',
} as const

export function open(
  run?: LocalProvider['run'],
  router?: AgentWsOptions['hosts']['router'],
  homes?: AgentWsOptions['homes'],
  extra?: {
    terminals?: AgentWsOptions['terminals']
    providerBusy?: import('../src/agents/local-terminal-access.js').TerminalBusy
    suggestions?: ConstructorParameters<typeof LocalViews>[1]
  },
) {
  const store = tempStore()
  const calls = vi.fn(async (t: ProviderTurn) => {
    t.connected(t.sessionId)
    t.started('turn-' + calls.mock.calls.length)
    if (run) await run(t)
  })
  const options = {
    providerBusy: extra?.providerBusy,
    store,
    resolve: () => tmpdir(),
    providers: ['claude', 'codex', 'antigravity'].map((id) => ({
      id,
      available: async () => true,
      run: calls,
      models: async () =>
        ['first', 'next'].map((model) => ({ id: model, label: model, isDefault: model === 'first', efforts: [] })),
    })),
  }
  const sessions = new LocalSessions(options)
  const local = new LocalViews(sessions, extra?.suggestions)
  const agents = new AgentRelay({ local })
  const watcher = new AgentStatusWatcher({ local: sessions })
  watcher.sync([{ id: 'h', name: 'here', isLocal: true, state: 'connected' }])
  const leases = new SessionLeases(store, watcher, [])
  onTestFinished(() => {
    leases.close()
    watcher.stopAll()
    sessions.dispose()
  })
  const viewer = screen()
  const teams = new TeamsService(store)
  const opts = {
    leases,
    terminals: extra?.terminals,
    ...(homes ? { homes } : {}),
    watcher,
    teams,
    agents,
    files: new HeldFiles(),
    hosts: { localProjects: (h: string) => h === 'h', ...(router ? { router } : {}) },
  }
  const send = (m: ClientMessage, from = viewer) => handleAgent(opts, from, m, null, () => true)
  const created = async (message: Extract<ClientMessage, { type: 'agent.create' }> = create) => {
    await send(message)
    const result = viewer.got.findLast((m) => m.type === 'agent.created' && m.reqId === message.reqId)
    if (result?.type !== 'agent.created') throw new Error('Missing chat')
    return result.sessionId
  }
  return { files: opts.files, viewer, agents, sessions, teams, send, created, calls, options, watcher }
}
