import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { once } from 'node:events'
import * as z from 'zod'
import { mcpReturnQuery, type McpOperation, type McpState } from '@pitter/protocol'
import type { Store } from '../storage/store.js'
import { read, save, sign, open, seal, type Entry } from './mcp-state.js'
import { send } from './mcp-http.js'
import { invalid } from './settings-error.js'

type Login = NonNullable<McpState['login']>
type Client = { client_id: string; endpoint: string; resource: string }
type Flow = {
  login: Login
  id: string
  version: string
  client: Client
  verifier: string
  receiver: Server
  query?: string
  timer: NodeJS.Timeout
}
const flows = new WeakMap<Store, Flow>()
const https = z.url({ protocol: /^https$/ }).refine((value) => {
  const u = new URL(value)
  return !u.username && !u.password && !u.hash
})
const metadata = z.object({
  issuer: https,
  authorization_endpoint: https,
  token_endpoint: https,
  registration_endpoint: https,
  code_challenge_methods_supported: z.array(z.string()).optional(),
})
const protectedResource = z.object({
  resource: https,
  authorization_servers: z.array(https).min(1),
  scopes_supported: z.array(z.string()).optional(),
})
const text = z
  .string()
  .min(1)
  .max(16384)
  .regex(/^[^\s]+$/)
const tokens = z.object({
  access_token: text,
  token_type: z.string().regex(/^bearer$/i),
  expires_in: z.number().positive().optional(),
  refresh_token: text.optional(),
})
function form(data: Record<string, string>) {
  return {
    body: new URLSearchParams(data).toString(),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  }
}
async function discover(address: string) {
  const url = new URL(https.parse(address))
  let issuer = url.origin
  let scope = ''
  for (const path of new Set([url.pathname, ''])) {
    const res = await send(url.origin + '/.well-known/oauth-protected-resource' + path)
    if (res.status !== 200) continue
    const info = protectedResource.parse(res.data)
    if (new URL(info.resource).href !== url.href) invalid()
    issuer = info.authorization_servers[0]!
    scope = info.scopes_supported?.join(' ') ?? ''
    break
  }
  const auth = new URL(issuer)
  const path = auth.pathname.replace(/\/$/, '')
  const result = await send(auth.origin + '/.well-known/oauth-authorization-server' + path)
  const meta = metadata.parse(
    result.status === 200 ? result.data : (await send(auth.origin + path + '/.well-known/openid-configuration')).data,
  )
  if (
    new URL(meta.issuer).href !== auth.href ||
    (meta.code_challenge_methods_supported && !meta.code_challenge_methods_supported.includes('S256'))
  )
    invalid()
  return { meta, scope }
}
export function discard(store: Store, id?: string) {
  const flow = flows.get(store)
  if (!flow || (id && flow.id !== id)) return
  flows.delete(store)
  clearTimeout(flow.timer)
  flow.receiver.close()
}
function receiver(store: Store, token: string) {
  return createServer((req, res) => {
    const flow = flows.get(store)
    const login = flow?.login
    const path = req.url ?? ''
    const valid =
      login?.token === token &&
      req.method === 'GET' &&
      req.headers.host === new URL(login.redirectUri).host &&
      path.startsWith('/callback?')
    const query = valid && mcpReturnQuery(login.redirectUri + path.slice('/callback'.length), login)
    if (!flow || !query || flow.query) return void res.writeHead(400).end()
    if (login?.routed) flow.query = query
    res.writeHead(200, {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
    })
    const ko = req.headers['accept-language']?.startsWith('ko')
    res.end(
      login?.routed
        ? ko
          ? 'Pitter로 돌아가세요.'
          : 'Return to Pitter.'
        : ko
          ? '이 주소를 복사해 Pitter에 붙여 넣으세요.'
          : 'Copy this address and paste it in Pitter.',
    )
  })
}
export async function startLogin(store: Store, item: Entry, routed?: true): Promise<McpState> {
  if (item.config.transport !== 'http' || Object.keys(item.secrets ?? {}).length) invalid()
  const resource = item.config.url
  const { meta, scope } = await discover(resource)
  const token = randomUUID()
  const server = receiver(store, token)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const bound = server.address()
    if (!bound || typeof bound === 'string') invalid()
    const redirectUri = 'http://127.0.0.1:' + bound.port + '/callback'
    const registration = await send(meta.registration_endpoint, {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Pitter',
        redirect_uris: [redirectUri],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      }),
    })
    const { client_id } = z.object({ client_id: text }).parse(registration.data)
    const verifier = randomBytes(48).toString('base64url')
    const auth = new URL(meta.authorization_endpoint)
    const params = {
      response_type: 'code',
      client_id,
      redirect_uri: redirectUri,
      state: randomUUID(),
      resource,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      ...(scope ? { scope } : {}),
    }
    for (const [key, value] of Object.entries(params)) auth.searchParams.set(key, value)
    const login = { token, routed, authorizationUrl: auth.href, redirectUri, expiresAt: Date.now() + 300_000 }
    const current = read(store).items.find((i) => i.id === item.id)
    if (!current || sign(current) !== sign(item)) invalid()
    discard(store)
    const timer = setTimeout(() => discard(store), 300_000)
    timer.unref()
    server.unref()
    flows.set(store, {
      login,
      id: item.id,
      version: sign(item),
      verifier,
      receiver: server,
      timer,
      client: { client_id, endpoint: meta.token_endpoint, resource },
    })
    return { login }
  } catch (error) {
    server.close()
    throw error
  }
}
async function exchange(store: Store, client: Client, params: Record<string, string>) {
  const { endpoint, ...fields } = client
  const result = await send(endpoint, form({ ...fields, ...params }))
  const auth = tokens.parse(result.data)
  const expires = auth.expires_in ? Date.now() + auth.expires_in * 1000 : undefined
  const blob = await seal(
    store,
    JSON.stringify({ client, expires, access: auth.access_token, refresh: auth.refresh_token ?? params.refresh_token }),
  )
  return { blob, access: auth.access_token }
}
export async function completeLogin(
  store: Store,
  op: Extract<McpOperation, { op: 'finish' | 'waitLogin' | 'cancel' }>,
): Promise<McpState> {
  const flow = flows.get(store)
  if (!flow || flow.login.token !== op.token) invalid()
  const { login, verifier, client } = flow
  if (op.op === 'cancel') {
    discard(store)
    return {}
  }
  if (Date.now() >= login.expiresAt || !!login.routed !== (op.op === 'waitLogin')) invalid()
  const query = op.op === 'finish' ? op.query : flow.query
  if (!query) return { login }
  if (mcpReturnQuery(login.redirectUri + '?' + query, login) !== query) invalid()
  discard(store)
  const params = new URLSearchParams(query)
  const code = params.get('code')
  if (!code || params.has('error')) return { loginFailed: true }
  try {
    const { blob } = await exchange(store, client, {
      code,
      redirect_uri: login.redirectUri,
      grant_type: 'authorization_code',
      code_verifier: verifier,
    })
    const state = read(store),
      before = sign(state)
    const item = state.items.find((i) => i.id === flow.id)
    if (!item || sign(item) !== flow.version) invalid()
    item.authRevision = randomUUID()
    item.oauth = blob
    save(store, state, before)
    return {}
  } catch {
    return { loginFailed: true }
  }
}
const refreshing = new WeakMap<Store, Map<string, Promise<string>>>()
export async function bearer(store: Store, item: Entry) {
  if (!item.oauth || item.config.transport !== 'http') invalid()
  const { client, access, expires, refresh } = z
    .object({
      client: z.object({ client_id: text, endpoint: https, resource: https }),
      access: text,
      expires: z.number().optional(),
      refresh: text.optional(),
    })
    .parse(JSON.parse(await open(store, item.oauth)))
  if (client.resource !== item.config.url) invalid()
  if (!expires || expires > Date.now() + 5000) return access
  if (!refresh) invalid()
  const group = refreshing.get(store) ?? new Map<string, Promise<string>>()
  refreshing.set(store, group)
  const key = sign(item)
  const pending = group.get(key)
  if (pending) return pending
  const task = exchange(store, client, { grant_type: 'refresh_token', refresh_token: refresh })
    .then(({ blob, access }) => {
      const state = read(store),
        before = sign(state)
      const current = state.items.find((e) => e.id === item.id)
      if (!current || sign(current) !== key) invalid()
      current.oauth = blob
      save(store, state, before)
      return access
    })
    .finally(() => group.delete(key))
  group.set(key, task)
  return task
}
