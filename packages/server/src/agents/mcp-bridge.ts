import { withMcpBinding } from '../hosts/mcp-sessions.js'
import { createServer, type IncomingMessage } from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import * as z from 'zod'
import type { Store } from '../storage/store.js'
import type { LocalProvider, ProviderTurn } from './local-provider.js'
import { activePluginEndpoints } from '../hosts/local-plugins.js'
import { read, sign, signature, watch, type Entry } from '../hosts/mcp-state.js'
import { connect, type Client } from '../hosts/mcp-transport.js'
import { invalid } from '../hosts/settings-error.js'

const message = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.number(), z.string()]).optional(),
  method: z.string(),
  params: z.unknown().optional(),
})
const tool = z.string().regex(/^[A-Za-z0-9._-]{1,128}$/)
const list = z.object({
  tools: z.array(z.looseObject({ name: tool, inputSchema: z.object({}).loose() })),
  nextCursor: z.string().optional(),
})
const call = z.object({ name: tool, arguments: z.record(z.string(), z.unknown()).default({}) })
function servers(store: Store, agent: string, worktreeId: string): Entry[] {
  const state = read(store)
  if (agent === 'antigravity' && !state.allowed.includes(agent)) return []
  const project = /^([a-f0-9]{64})::[a-f0-9]{64}$/.exec(worktreeId)?.[1]
  const entries = state.items.filter(
    (e) => !e.agentsOff.includes(agent) && (project ? e.later !== e.exceptions.includes(project) : e.later),
  )
  const plugins = activePluginEndpoints(store).map(({ id, name, url }): Entry => ({
    id,
    plugin: true,
    config: { name, url, transport: 'http', headers: [], fingerprint: id },
    sharedProcess: false,
    agentsOff: [],
    later: true,
    exceptions: [],
  }))
  const result = [...entries, ...plugins]
  return result.filter(
    (e, i) => result.findIndex((x) => x.config.name.toLowerCase() === e.config.name.toLowerCase()) === i,
  )
}
type Shared = { ready: Promise<Client>; controller: AbortController; refs: number }
const shared = new WeakMap<Store, Map<string, Shared>>()
function lease(store: Store, item: Entry, turn: ProviderTurn) {
  const controller = new AbortController()
  if (item.config.transport !== 'command' || !item.sharedProcess)
    return { ready: connect(store, item, controller.signal, turn.cwd), release: () => controller.abort() }
  const group = shared.get(store) ?? new Map<string, Shared>()
  shared.set(store, group)
  const key = sign([item, turn.cwd])
  let owner = group.get(key)
  if (!owner) {
    owner = { controller, refs: 0, ready: connect(store, item, controller.signal, turn.cwd) }
    group.set(key, owner)
  }
  owner.refs++
  return {
    ready: owner.ready,
    release: () => {
      if (--owner.refs === 0) {
        group.delete(key)
        owner.controller.abort()
      }
    },
  }
}
function endpoint(store: Store, item: Entry, turn: ProviderTurn, valid: () => boolean) {
  const names = new Set<string>()
  let active: ReturnType<typeof lease> | undefined
  let closed = false
  function close() {
    if (closed) return
    closed = true
    turn.signal.removeEventListener('abort', close)
    active?.release()
    unsubscribe()
  }
  const unsubscribe = watch(store, () => {
    if (!valid()) close()
  })
  turn.signal.addEventListener('abort', close, { once: true })
  function guard() {
    if (closed || turn.signal.aborted || !valid()) invalid()
  }
  async function request(method: string, params: unknown) {
    guard()
    active ??= lease(store, item, turn)
    const client = await active.ready
    guard()
    const result = await client.request(method, params, guard)
    guard()
    return result
  }
  async function dispatch({ method, params, id }: z.infer<typeof message>) {
    guard()
    if (id === undefined) {
      if (method !== 'notifications/initialized') invalid()
      return
    }
    switch (method) {
      case 'initialize': {
        const { protocolVersion } = z.object({ protocolVersion: z.string() }).parse(params)
        return { protocolVersion, capabilities: { tools: {} }, serverInfo: { name: item.config.name, version: '1' } }
      }
      case 'ping':
        return {}
      case 'tools/list': {
        const page = z.object({ cursor: z.string().optional() }).parse(params ?? {})
        const result = list.parse(await request(method, page))
        for (const t of result.tools) names.add(t.name)
        return result
      }
      case 'tools/call': {
        const input = call.parse(params)
        if (!names.has(input.name)) invalid()
        const approval = await turn.approve({
          id: 'approval:' + randomUUID(),
          revision: 1,
          kind: 'approval',
          approval: {
            title: item.config.name + ' · ' + input.name,
            detail: JSON.stringify(input.arguments, null, 2),
            state: 'pending',
            options: [
              { id: 'accept', label: 'Allow once', intent: 'allow_once' },
              { id: 'decline', label: 'Deny', intent: 'reject_once' },
            ],
          },
        })
        if (approval !== 'accept') invalid()
        return request(method, input)
      }
      default:
        invalid()
    }
  }
  return { close, dispatch }
}
async function parse(req: IncomingMessage) {
  let body = ''
  req.setEncoding('utf8')
  for await (const chunk of req) {
    body += chunk
    if (body.length > 1_048_576) invalid()
  }
  return message.parse(JSON.parse(body))
}
export function runWithMcp(store: Store, worktreeId: string, provider: LocalProvider, turn: ProviderTurn) {
  const agent = provider.id
  const available = () => servers(store, agent, worktreeId)
  return withMcpBinding(store, turn.sessionId, available, (items) =>
    items.length ? runConnected(store, items, available, provider, turn) : provider.run(turn),
  )
}
async function runConnected(
  store: Store,
  items: Entry[],
  available: () => Entry[],
  provider: LocalProvider,
  turn: ProviderTurn,
) {
  const routes = new Map<string, ReturnType<typeof endpoint>>()
  let host = ''
  const server = createServer(async (req, res) => {
    const route = routes.get(req.url ?? '')
    if (!route || req.headers.host !== host || req.headers.origin !== undefined) return void res.writeHead(403).end()
    if (req.method !== 'POST') return void res.writeHead(405).end()
    let id: string | number | null = null
    res.setHeader('Content-Type', 'application/json')
    try {
      const msg = await parse(req)
      id = msg.id ?? null
      const result = await route.dispatch(msg)
      if (result === undefined) return void res.writeHead(202).end()
      res.end(JSON.stringify({ jsonrpc: '2.0', id, result }))
    } catch {
      res.end(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32603, message: 'The tool could not run.' } }))
    }
  })
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const bound = server.address()
    if (!bound || typeof bound === 'string') invalid()
    host = '127.0.0.1:' + bound.port
    const mcpServers = items.map((item) => {
      const path = '/' + randomUUID()
      routes.set(
        path,
        endpoint(store, item, turn, () => available().some((other) => signature(item) === signature(other))),
      )
      return { name: item.config.name, url: 'http://' + host + path }
    })
    turn.signal.throwIfAborted()
    await provider.run({ ...turn, mcpServers })
  } finally {
    for (const route of routes.values()) route.close()
    server.close()
    server.closeAllConnections()
  }
}
