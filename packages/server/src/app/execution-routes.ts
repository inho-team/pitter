import { mountPeerTransport } from '../remote/peers.js'
import type { Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import * as z from 'zod'
import { tunnelPorts } from '../remote/execution-grants.js'
import { Execution, command } from './execution.js'
import type { ServerServices } from './server-services.js'
import type { ExecutionTunnels } from './execution-tunnels.js'

const base = '/api/v1/execution'
const maxBytes = 2 * 1024 * 1024
const selection = z.strictObject({
  hostId: z.string(),
  worktreeId: z.string(),
  ports: tunnelPorts.optional(),
  capabilities: z.array(z.enum(['terminal', 'chat'])),
})
const answer = z.union([
  z.strictObject({ open: z.boolean(), output: z.string() }),
  z.strictObject({
    open: z.boolean(),
    working: z.boolean(),
    items: z
      .array(
        z.object({
          id: z.string(),
          kind: z.enum(['user', 'assistant', 'approval', 'status']),
          revision: z.int(),
          text: z.string().optional(),
          approval: z
            .object({
              state: z.string(),
              title: z.string(),
              detail: z.string().optional(),
              options: z.array(z.object({ id: z.string(), label: z.string(), intent: z.string().optional() })),
            })
            .optional(),
        }),
      )
      .max(60),
  }),
])
async function post(address: string, path: string, body: unknown, token?: string) {
  const res = await fetch(address + base + path, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify(body),
  })
  if (!res.ok || !res.body) {
    await res.body?.cancel()
    throw Error()
  }
  const reader = res.body.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.length
      if (size > maxBytes) throw Error()
      parts.push(value)
    }
  } finally {
    await reader.cancel()
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8')) as unknown
}
async function reply(c: Context, fn: () => unknown) {
  c.header('cache-control', 'no-store')
  try {
    return c.json((await fn()) as object)
  } catch {
    return c.json(
      { code: 'forbidden', message: 'Check the connection and project permissions on both computers.' },
      403,
    )
  }
}
export function executionRoutes({ store, hosts, terminals, peers }: ServerServices, tunnels: ExecutionTunnels) {
  const { grants } = tunnels
  const owner = new Execution(store, grants, hosts, terminals)
  const enabled = !!hosts.localSessions
  function transport(app: Hono) {
    mountPeerTransport(app, peers)
    if (!enabled) return
    app.use(base + '/peer/*', bodyLimit({ maxSize: 256 * 1024 }))
    app.post(base + '/peer/claim', (c) =>
      reply(c, async () => {
        if (c.req.header('origin') !== undefined) throw Error()
        return grants.accept(await c.req.json())
      }),
    )
    app.post(base + '/peer/run', (c) =>
      reply(c, async () => {
        const token = /^Bearer (\S+)$/.exec(c.req.header('authorization') ?? '')?.[1]
        if (!token || c.req.header('origin') !== undefined) throw Error()
        return owner.run(await c.req.json(), token)
      }),
    )
  }
  function client(app: Hono, canExecute?: (c: Context) => boolean) {
    app.get(base + '/available', (c) =>
      reply(c, () => ({ grants: enabled ? grants.list().filter((g) => g.role === 'caller') : [] })),
    )
    if (!enabled) return
    app.post(base + '/:id/command', (c) =>
      reply(c, async () => {
        const input = command.parse(await c.req.json())
        const { id, token, address } = await grants.caller(z.uuid().parse(c.req.param('id')))
        const locked = canExecute && !canExecute(c)
        if (locked && ['terminal.input', 'chat.start', 'chat.send', 'terminal.open'].includes(input.op)) throw Error()
        const result = await post(
          address,
          '/peer/run',
          { id, version: 1, command: input, ...(locked && input.op === 'chat.approve' ? { denyOnly: true } : {}) },
          token,
        )
        if (!grants.get(id)) throw Error()
        return answer.parse(result)
      }),
    )
  }
  function admin(app: Hono, url: () => Promise<string | undefined>) {
    client(app)
    if (!enabled) return
    app.get(base, (c) => reply(c, async () => ({ projects: await owner.projects(), grants: grants.list() })))
    app.post(base + '/invite', (c) =>
      reply(c, async () => {
        const s = selection.parse(await c.req.json())
        const selected = (await owner.projects()).find((p) => p.hostId === s.hostId && p.worktreeId === s.worktreeId)
        const origin = await url()
        if (!selected || !origin) throw Error()
        if (s.ports?.some(tunnels.blocked)) throw Error()
        return grants.invite(origin, { ...selected, ...s })
      }),
    )
    app.post(base + '/join', (c) =>
      reply(c, async () => {
        const input: unknown = await c.req.json()
        const { address, body } = grants.prepare(input)
        return grants.save(input, await post(address, '/peer/claim', body))
      }),
    )
    app.delete(base + '/:id', (c) => reply(c, () => ({ ok: tunnels.revoke(z.uuid().parse(c.req.param('id'))) })))
  }
  return { transport, client, admin, tunnelListener: enabled ? () => tunnels.listener(hosts) : undefined }
}
