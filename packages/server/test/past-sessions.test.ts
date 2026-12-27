import { Hono } from 'hono'
import { expect, test, vi } from 'vitest'
import type { HistoryRow } from '../src/orca/client.js'
import type { AgentSummary, PastSession } from '@pitter/protocol'
import { mountPastSessions } from '../src/app/past-sessions.js'
import { fakeOrca } from './fake-orca.js'

const row: HistoryRow = {
  executionHostId: 'local',
  agent: 'codex',
  sessionId: 'provider-id',
  title: 'Closed task',
  cwd: '/p/krill',
  filePath: '/private/transcript',
  modifiedAt: '2026-01-01T00:00:00Z',
  resumeCommand: 'cd /p/krill && codex resume provider-id',
  messageCount: 2,
  accountHome: null,
}
const scope = { hostId: 'h', worktreeId: 'wt-1' }
function fixture(rows = [row]) {
  const app = new Hono()
  const { deps, agentCalls } = fakeOrca()
  const state = { conn: {}, hidden: false, connected: true, chats: new Map<string, AgentSummary>() }
  const api = {
    listPastSessions: vi.fn(async () => rows),
    deletePastSession: vi.fn(async () => true),
    historyPanes: vi.fn(async (): Promise<{ key: string; agent: string; id: string }[]> => []),
  }
  const hosts = {
    connection: () => state.conn,
    capabilities: (id: string) => (state.connected && id === 'h' ? ['aiVault.v1', 'aiVault.delete-session.v1'] : []),
    openAgents: () => deps.listOpenAgents(state.conn),
    worktrees: async () => ({
      ...(await deps.listWorktrees(state.conn)),
      repos: (await deps.listRepos(state.conn)).map((r) => ({ ...r, hidden: state.hidden })),
    }),
  }
  const watcher = {
    reconcile: async () => {},
    ready: () => true,
    find: (_host: string, id: string) => state.chats.get(id),
  }
  mountPastSessions(app, { hosts, watcher, deps, terminals: { resume: { remember: vi.fn() } } }, api)
  const post = (body: object) =>
    app.request('/api/v1/past-sessions', { method: 'POST', body: JSON.stringify({ ...scope, ...body }) })
  const list = async () => {
    const response = await post({ action: 'list' })
    expect(response.headers.get('cache-control')).toBe('no-store')
    return ((await response.json()) as { sessions: PastSession[] }).sessions
  }
  return { state, post, list, api, agentCalls, deps }
}

test('closed rows are scoped and omit commands, paths, and provider identifiers', async () => {
  const f = fixture([
    row,
    { ...row, cwd: '/elsewhere' },
    { ...row, sessionId: 'unsafe;quit' },
    { ...row, resumeCommand: '', sessionId: 'no-command' },
  ])
  const rows = await f.list()
  expect(rows.map((r) => r.action)).toEqual(['resume', 'unavailable', 'unavailable'])
  expect(JSON.stringify(rows)).not.toMatch(/private|provider-id|krill|unsafe/)
  expect((await f.post({ action: 'resume', id: rows[1]!.id })).status).toBe(403)
  expect(f.agentCalls).toEqual([])
  expect(await (await f.post({ action: 'resume', id: rows[0]!.id })).json()).toEqual({
    action: 'terminal',
    terminalId: 'term-new',
  })
  expect(f.agentCalls).toEqual([{ method: 'createTerminal', args: ['wt-1', 'codex', 'codex resume provider-id'] }])
})

test('a live chat attaches and closing it never turns the same click into a launch', async () => {
  const f = fixture([{ ...row, structuredSession: { sessionId: 'chat', workspaceId: 'wt-1' } }])
  f.state.chats.set('chat', {
    ...scope,
    sessionId: 'chat',
    agent: 'codex',
    title: 'Task',
    status: 'idle',
    updatedAt: 3,
  })
  const [item] = await f.list()
  expect(item).toMatchObject({ action: 'attach', deletable: false })
  const click = { action: 'attach', id: item!.id }
  expect(await (await f.post(click)).json()).toEqual({ action: 'chat', sessionId: 'chat' })
  f.state.chats.clear()
  expect((await f.post(click)).status).toBe(403)
  expect(f.agentCalls).toEqual([])
})

test('hidden, disconnected, other device and revoked mid-scan requests fail closed', async () => {
  const f = fixture()
  const list = { action: 'list' }
  expect((await f.post({ ...list, hostId: 'other' })).status).toBe(403)
  f.state.hidden = true
  expect((await f.post(list)).status).toBe(403)
  f.state.hidden = false
  f.state.connected = false
  expect((await f.post(list)).status).toBe(403)
  expect(f.api.listPastSessions).not.toHaveBeenCalled()
  f.state.connected = true
  f.api.listPastSessions.mockImplementationOnce(async () => {
    f.state.connected = false
    return [row]
  })
  expect((await f.post(list)).status).toBe(403)
})

test('only confirmed deletion against the same pairing reaches the owning host', async () => {
  const f = fixture()
  const request = { action: 'delete', id: (await f.list())[0]!.id }
  expect((await f.post(request)).status).toBe(400)
  f.state.conn = {}
  expect((await f.post({ ...request, confirmed: true })).status).toBe(403)
  expect(f.api.deletePastSession).not.toHaveBeenCalled()
  expect((await f.post({ ...request, id: (await f.list())[0]!.id, confirmed: true })).status).toBe(200)
  expect(f.api.deletePastSession).toHaveBeenCalledTimes(1)
  expect(f.agentCalls).toEqual([])
})

test('a live terminal is identified by provider and pane, never by title', async () => {
  const f = fixture()
  f.deps.listOpenAgents = async () => ({
    truncated: false,
    agents: [
      {
        kind: 'terminal',
        agent: 'codex',
        sessionId: 'orca-id',
        worktreeId: 'wt-1',
        paneKey: 'tab:leaf',
        workspace: 'test',
        title: 'Unrelated title',
        status: 'working',
        repo: null,
        lastMessage: null,
        updatedAt: 1,
      },
    ],
  })
  f.deps.listTerminals = async () => [
    { handle: 'open', live: true, worktreeId: 'wt-1', paneKey: 'tab:leaf', title: 'shell' },
  ]
  expect((await f.list())[0]?.action).toBe('unknown')
  f.api.historyPanes.mockResolvedValue([{ key: 'tab:leaf', agent: 'codex', id: 'provider-id' }])
  const [item] = await f.list()
  expect(item).toMatchObject({ action: 'attach', deletable: false })
  expect(await (await f.post({ action: 'attach', id: item!.id })).json()).toEqual({
    action: 'terminal',
    terminalId: 'open',
  })
  expect(f.agentCalls).toEqual([])
})

test('an override, mismatched ID or switched account cannot launch an agent', async () => {
  const f = fixture([
    { ...row, resumeCommand: 'codex resume other' },
    { ...row, resumeCommand: 'custom' },
    { ...row, accountHome: { id: 'other' } },
  ])
  expect((await f.list()).map((r) => r.action)).toEqual(['unavailable', 'unavailable', 'unavailable'])
  expect(f.agentCalls).toEqual([])
})
