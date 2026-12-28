import { describe, expect, it } from 'vitest'
import { McpOperation, mcpReturnQuery, ToolPage, McpAgent, ToolChange } from '../src/index.js'

const token = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const target = { id: 'abcdefgh', name: 'server' }
const entry = { key: 'k', name: 'demo', transport: 'http' as const, agents: ['codex'], projectNames: [], movable: true }
const update = {
  op: 'update',
  ...target,
  newName: 'new',
  version: 'a'.repeat(64),
  secrets: [{ key: 'TOKEN', keep: true }],
} as const
describe('mcp-management.ts', () => {
  const actions = [
    { op: 'catalog' },
    { op: 'catalogAdd', entry: 'demo', name: 'server' },
    { op: 'discover' },
    { op: 'move', entry },
    { op: 'copy', entry },
    { op: 'sessions' },
    { op: 'restart', previous: { count: 3, restartable: 2, busy: 1 } },
    { op: 'cancelCheck', token },
    { op: 'check', token, ...target, agent: 'claude', transport: 'http' },
    { op: 'preview', source: '{}' },
    {
      op: 'add',
      source: '{}',
      preview: [
        { name: 'server', transport: 'command', command: 'node', args: [], env: [], fingerprint: 'a'.repeat(64) },
      ],
    },
    { op: 'files', agent: 'cursor', allowed: true },
    { op: 'remove', ...target },
    { op: 'details', ...target },
    { op: 'logout', ...target },
    { ...update, secrets: [...update.secrets] },
    { op: 'finish', token, query: 'state=ok' },
    { op: 'login', ...target },
    { op: 'waitLogin', token },
    { op: 'cancel', token },
  ] satisfies McpOperation[]
  it.each(actions)('round trips $op and refuses extra fields', (action) => {
    expect(McpOperation.safeParse(action).data).toEqual(action)
    expect(McpOperation.safeParse({ ...action, extra: true }).success).toBe(false)
  })
  it('covers every operation including shared enum branches', () => {
    expect(actions.map((a) => a.op).sort()).toEqual(
      McpOperation.options.flatMap((o) => ('options' in o.shape.op ? o.shape.op.options : [o.shape.op.value])).sort(),
    )
  })
  it.each([
    { op: 'unknown' },
    { op: 'add', source: 'node test', preview: [{ name: 'server', transport: 'command', fingerprint: 'invalid' }] },
    { op: 'finish', token, query: 'x#y' },
    { op: 'cancel', token: 'invalid' },
    { op: 'preview', source: 'a\0b' },
    { ...update, secrets: [{ key: 'x', keep: true, value: 'new' }] },
  ])('refuses %j', (action) => expect(McpOperation.safeParse(action).success).toBe(false))
  it('McpOperation disallows credentials in server URLs', () => {
    expect(McpOperation.safeParse({ ...update, location: { url: 'https://example.org' } }).success).toBe(true)
    expect(McpOperation.safeParse({ ...update, location: { url: 'https://user@example.org' } }).success).toBe(false)
    expect(McpOperation.safeParse({ ...update, location: { url: 'file:///abc' } }).success).toBe(false)
  })
  it('McpOperation requires a single command line', () => {
    expect(McpOperation.safeParse({ ...update, location: { command: 'node', args: [] } }).success).toBe(true)
    expect(McpOperation.safeParse({ ...update, location: { command: 'node\nx', args: [] } }).success).toBe(false)
  })
  const login = {
    authorizationUrl: 'https://example.org/auth?state=test',
    redirectUri: 'https://app.example.org/return',
  }
  it('returns just the encoded query after matching the login redirect', () => {
    expect(mcpReturnQuery(login.redirectUri + '?state=test&code=a%2Bb', login)).toBe('state=test&code=a%2Bb')
  })
  it.each([
    'not a url',
    'https://other.example.org/return?state=test',
    'https://app.example.org/other?state=test',
    'https://user@app.example.org/return?state=test',
    login.redirectUri + '?state=wrong',
    login.redirectUri + '?state=test#fragment',
    login.redirectUri + '?state=test&state=test',
    login.redirectUri + '?state=test&code=1&code=2',
  ])('rejects an unrelated or ambiguous return URL %#', (url) => expect(mcpReturnQuery(url, login)).toBeNull())
})
describe('device-tools.ts', () => {
  it('ToolPage validates settings pages', () => {
    expect(ToolPage.safeParse('mcp').success).toBe(true)
    expect(ToolPage.safeParse('other').success).toBe(false)
  })
  it('McpAgent recognizes supported agents', () => {
    expect(McpAgent.safeParse('codex').success).toBe(true)
    expect(McpAgent.safeParse('unknown').success).toBe(false)
  })
  const agent = { kind: 'agent', id: 'a', enabled: false }
  it('ToolChange requires an agent for agent settings', () => {
    expect(ToolChange.safeParse({ ...agent, agent: 'claude' }).success).toBe(true)
    expect(ToolChange.safeParse(agent).success).toBe(false)
    expect(ToolChange.safeParse({ kind: 'unknown' }).success).toBe(false)
  })
  const task = { kind: 'taskSelection', page: 'taskRepos', revision: 'b'.repeat(64) }
  it('ToolChange requires unique selected ids', () => {
    expect(ToolChange.safeParse({ ...task, selection: ['a', 'b'] }).success).toBe(true)
    expect(ToolChange.safeParse({ ...task, selection: ['a', 'a'] }).success).toBe(false)
    expect(ToolChange.safeParse({ ...task, selection: [] }).success).toBe(false)
  })
})
