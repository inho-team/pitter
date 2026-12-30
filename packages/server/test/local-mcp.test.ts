import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { McpOperation } from '@pitter/protocol'
import { openStore } from '../src/storage/store.js'
import { LocalProjects } from '../src/projects/local-projects.js'
import { configureMcp, mcpPage } from '../src/hosts/local-mcp.js'
import { runWithMcp } from '../src/agents/mcp-bridge.js'
import type { ProviderTurn } from '../src/agents/local-provider.js'
import * as http from '../src/hosts/mcp-http.js'
import { read } from '../src/hosts/mcp-state.js'
const launch = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  spawn: launch,
}))
const base = 'https://example.com'
const address = base + '/mcp'
const credential = 'fixture-only-value'
function upstream() {
  const calls: string[] = []
  const auth: string[] = []
  const post = vi.spyOn(http, 'send').mockImplementation(async (url, request = {}) => {
    const ok = (data: unknown) => ({ status: 200, data })
    if (url === base + '/.well-known/oauth-protected-resource/mcp')
      return ok({ resource: address, authorization_servers: [base] })
    if (url === base + '/.well-known/oauth-authorization-server')
      return ok({
        issuer: base,
        authorization_endpoint: base + '/authorize',
        registration_endpoint: base + '/register',
        token_endpoint: base + '/token',
      })
    if (url === base + '/register') return ok({ client_id: 'test-client' })
    if (url === base + '/token') return ok({ access_token: credential, token_type: 'Bearer' })
    auth.push(request.headers?.Authorization ?? '')
    const { method, id } = JSON.parse(request.body!)
    calls.push(method)
    if (!request.headers?.Authorization) return { status: 401, data: null }
    const result =
      method === 'initialize'
        ? { capabilities: { tools: {} }, protocolVersion: '2025-06-18' }
        : method === 'tools/list'
          ? { tools: [{ name: 'demo', inputSchema: { type: 'object' } }] }
          : { content: [{ type: 'text', text: 'done' }] }
    return ok({ id, jsonrpc: '2.0', result })
  })
  onTestFinished(() => {
    post.mockRestore()
  })
  return { calls, auth, post }
}
async function fixture() {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'pitter-mcp-')))
  const store = openStore(join(cwd, 'db'))
  onTestFinished(() => {
    store.close()
    rmSync(cwd, { recursive: true, force: true })
  })
  const local = new LocalProjects(store, () => {})
  const project = await local.register(cwd)
  const values = new Map<string, string>()
  configureMcp(store, {
    async seal(value) {
      const id = randomUUID()
      values.set(id, value)
      return Buffer.from(id)
    },
    async open(data) {
      return values.get(data.toString())!
    },
  })
  const manage = (action: McpOperation) => mcpPage(store, local, { kind: 'mcpManage', action })
  const source = JSON.stringify({ mcpServers: { server: { url: address } } })
  const { preview } = await manage({ op: 'preview', source })
  const page = await manage({ op: 'add', source, workspace: project.id, preview: preview!.servers })
  const { id, name } = page.items[0]!
  const target = { id, name }
  const check = () => manage({ ...target, op: 'check', agent: 'codex', transport: 'http', token: randomUUID() })
  const approve = vi.fn<ProviderTurn['approve']>().mockResolvedValue('decline')
  const turn: ProviderTurn = {
    cwd,
    sessionId: 'test',
    text: 'test',
    files: [],
    signal: new AbortController().signal,
    approve,
    connected: vi.fn(),
    started: vi.fn(),
    item: vi.fn(),
    usage: vi.fn(),
  }
  const run = (fn: (turn: ProviderTurn) => Promise<void>, tree = project.worktree) =>
    runWithMcp(store, tree, { id: 'codex', available: async () => true, run: fn }, turn)
  return { check, approve, run, manage, target, store, local }
}
const rpc = async (url: string, method: string, params: unknown = {}) => {
  const response = await fetch(url, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 2, method, params }) })
  return response.json()
}
it('limits a reviewed server to the selected project and verifies approval and revocation on every call', async () => {
  const { calls, auth } = upstream()
  const { manage, target, check, run, approve, store, local } = await fixture()
  expect((await check()).health).toBe('sign-in')
  const { details } = await manage({ op: 'details', ...target })
  const update = {
    ...target,
    op: 'update',
    version: details!.version,
    newName: target.name,
    secrets: [{ key: 'Authorization', value: 'Bearer ' + credential }],
  } as const
  const page = await manage({ ...update, secrets: [...update.secrets] })
  expect(JSON.stringify([page, read(store)])).not.toContain(credential)
  expect((await check()).health).toBe('clear')
  await run(async (turn) => {
    expect(turn.mcpServers).toBeUndefined()
  }, 'other')
  await run(async (turn) => {
    expect(JSON.stringify(turn)).not.toContain(credential)
    const url = turn.mcpServers![0]!.url
    expect((await rpc(url, 'tools/list')).result.tools).toHaveLength(1)
    const invoke = () => rpc(url, 'tools/call', { name: 'demo', arguments: { input: 12 } })
    expect((await invoke()).error).toBeDefined()
    expect(calls).not.toContain('tools/call')
    approve.mockResolvedValue('accept')
    expect((await invoke()).result.content[0].text).toBe('done')
    approve.mockImplementationOnce(async () => {
      await mcpPage(store, local, { kind: 'agent', id: target.id, agent: 'codex', enabled: false })
      return 'accept'
    })
    expect((await invoke()).error).toBeDefined()
    expect(calls.filter((v) => v === 'tools/call')).toHaveLength(1)
    expect(auth.at(-1)).toBe('Bearer ' + credential)
  })
  await run(async (turn) => {
    expect(turn.mcpServers).toBeUndefined()
  })
  await expect(manage({ ...update, secrets: [] })).rejects.toThrow()
})
it.each([true, false])(
  'binds browser sign-in to PKCE, one callback and the approved endpoint (routed %s)',
  async (routed) => {
    const { post, auth } = upstream()
    const { manage, target, check, store } = await fixture()
    const { login } = await manage({ ...target, op: 'login', routed: routed ? true : undefined })
    const { token, authorizationUrl, redirectUri } = login!
    const params = new URL(authorizationUrl).searchParams
    const query = 'code=fixture&state=' + params.get('state')
    const finish: McpOperation = routed ? { op: 'waitLogin', token } : { op: 'finish', token, query }
    if (routed) {
      expect((await manage(finish)).login?.token).toBe(token)
      expect((await fetch(redirectUri + '?state=wrong')).status).toBe(400)
      expect((await fetch(redirectUri + '?' + query)).ok).toBe(true)
    } else await expect(manage({ op: 'finish', token, query: 'code=other&state=wrong' })).rejects.toThrow()
    const page = await manage(finish)
    expect(page.items[0]?.signIn?.state).toBe('signed-in')
    expect(JSON.stringify([page, read(store)])).not.toContain(credential)
    const body = post.mock.calls.find(([u]) => u === base + '/token')![1]!.body
    const verifier = new URLSearchParams(body).get('code_verifier')!
    expect(createHash('sha256').update(verifier).digest('base64url')).toBe(params.get('code_challenge'))
    await expect(manage(finish)).rejects.toThrow()
    expect((await check()).health).toBe('clear')
    expect(auth.at(-1)).toBe('Bearer ' + credential)
    await manage({ op: 'logout', ...target })
    expect((await check()).health).toBe('sign-in')
  },
)

it('starts only the reviewed command with sealed environment values and releases it after the turn', async () => {
  const { manage, target, run, approve, store } = await fixture()
  const { details } = await manage({ op: 'details', ...target })
  const update = {
    op: 'update',
    ...target,
    newName: target.name,
    version: details!.version,
  } as const
  const result = await manage({
    ...update,
    location: { command: 'demo', args: ['serve'] },
    secrets: [{ key: 'SERVICE_TOKEN', value: credential }],
  })
  expect(JSON.stringify([result, read(store)])).not.toContain(credential)
  const stdin = new PassThrough(),
    stdout = new PassThrough()
  const child = Object.assign(new EventEmitter(), { stdin, stdout })
  const calls: string[] = []
  stdin.on('data', (chunk: Buffer) => {
    const { method, id } = JSON.parse(chunk.toString())
    calls.push(method)
    if (!id) return
    const result =
      method === 'initialize'
        ? { capabilities: { tools: {} } }
        : method === 'tools/list'
          ? { tools: [{ name: 'demo', inputSchema: {} }] }
          : { content: [{ type: 'text', text: 'done' }] }
    stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n')
  })
  launch.mockReturnValue(child)
  expect(launch).not.toHaveBeenCalled()
  approve.mockResolvedValue('accept')
  await run(async (turn) => {
    const url = turn.mcpServers![0]!.url
    expect((await rpc(url, 'tools/list')).result.tools).toHaveLength(1)
    expect((await rpc(url, 'tools/call', { name: 'demo' })).result.content[0].text).toBe('done')
    expect(launch).toHaveBeenCalledWith(
      'demo',
      ['serve'],
      expect.objectContaining({ env: expect.objectContaining({ SERVICE_TOKEN: credential }) }),
    )
    expect(launch.mock.calls[0]![2].env).not.toHaveProperty('PITTER_AGENT_SESSION_ID')
  })
  expect(launch.mock.calls[0]![2].signal.aborted).toBe(true)
  expect(calls).toEqual(['initialize', 'notifications/initialized', 'tools/list', 'tools/call'])
})
it('does not keep secrets across endpoint changes or allow canceled sign-ins', async () => {
  upstream()
  const { manage, target } = await fixture()
  const { login } = await manage({ op: 'login', ...target, routed: true })
  await manage({ op: 'cancel', token: login!.token })
  await expect(manage({ op: 'waitLogin', token: login!.token })).rejects.toThrow()
  const added = await manage({ op: 'catalogAdd', entry: 'github', name: 'github', credential })
  const { id, name } = added.items.find((i) => i.name === 'github')!
  expect(JSON.stringify(added)).not.toContain(credential)
  const { details } = await manage({ op: 'details', id, name })
  await expect(
    manage({
      op: 'update',
      id,
      name,
      newName: name,
      version: details!.version,
      location: { url: address },
      secrets: [{ key: 'Authorization', keep: true }],
    }),
  ).rejects.toThrow()
})

it('blocks unapproved loopback destinations and private addresses before connecting', async () => {
  await expect(http.send('https://127.0.0.1')).rejects.toThrow()
  await expect(http.send('https://192.0.2.1/mcp')).rejects.toThrow()
  await expect(http.send('http://example.com')).rejects.toThrow()
})
