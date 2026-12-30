import { createHash, randomBytes } from 'node:crypto'
import type { AssistantApprovalCode } from '@pitter/protocol'
import { expect, test, vi } from 'vitest'
import { ADDRESS, API, start } from './assistant-door-fixture.js'
import { cleanup } from './cli-fixture.js'

// A client of its own that follows the MCP authorization steps, the way ChatGPT connects.

const REDIRECT = 'https://chatgpt.com/connector/oauth/abc'
const form = (values: Record<string, string>) => ({ method: 'POST', body: new URLSearchParams(values) })

async function oauth() {
  const t = await start()
  await t.enable()
  const { connection } = await t.add('dots')
  const code = async () => (await t.ui<AssistantApprovalCode>('POST', `${API}/${connection.id}/code`)).body.code
  /** The server speaks of its public address. Send the request to the local port behind it. */
  const at = (url: string) => {
    expect(url.startsWith(ADDRESS)).toBe(true)
    return url.slice(ADDRESS.length)
  }
  const challenge401 = (await t.call('/mcp', { method: 'POST', body: '{}' })).headers.get('www-authenticate')!
  const metadataUrl = /resource_metadata="([^"]+)"/.exec(challenge401)![1]!
  const resource = (await (await t.call(at(metadataUrl))).json()) as {
    resource: string
    authorization_servers: string[]
  }
  const server = (await (
    await t.call(at(resource.authorization_servers[0]!) + '/.well-known/oauth-authorization-server')
  ).json()) as Record<string, string>
  const register = (redirect_uris: string[] = [REDIRECT]) =>
    t.call(at(server.registration_endpoint!), {
      method: 'POST',
      body: JSON.stringify({ client_name: '<b>ChatGPT</b>', redirect_uris }),
    })
  const client_id = ((await (await register()).json()) as { client_id: string }).client_id
  const verifier = randomBytes(32).toString('base64url')
  const request: Record<string, string> = {
    response_type: 'code',
    client_id,
    redirect_uri: REDIRECT,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    resource: resource.resource,
    state: '"><script>alert(1)</script>',
  }
  const ask = (over: Record<string, string> = {}, headers: Record<string, string> = {}) =>
    t.call(`${at(server.authorization_endpoint!)}?${new URLSearchParams({ ...request, ...over })}`, { headers })
  const allow = async (over: Record<string, string> = {}) =>
    t.call(
      at(server.authorization_endpoint!),
      form({ ...request, pitter_code: over.pitter_code ?? (await code()), ...over }),
    )
  const answer = (r: Response) => new URL(r.headers.get('location')!).searchParams
  const token = async (values: Record<string, string>) => {
    const r = await t.call(at(server.token_endpoint!), form(values))
    return { status: r.status, body: (await r.json()) as Record<string, string> }
  }
  const exchange = (authCode: string, over: Record<string, string> = {}) =>
    token({
      grant_type: 'authorization_code',
      code: authCode,
      redirect_uri: REDIRECT,
      client_id,
      code_verifier: verifier,
      resource: resource.resource,
      ...over,
    })
  const refresh = (refresh_token: string, over: Record<string, string> = {}) =>
    token({ grant_type: 'refresh_token', refresh_token, client_id, ...over })
  const signIn = async () => (await exchange(answer(await allow()).get('code')!)).body
  const works = async (access: string) => (await t.call('/v1/tasks', {}, access)).status === 200
  return {
    ...t,
    connection,
    code,
    server,
    resource,
    register,
    request,
    ask,
    allow,
    answer,
    exchange,
    refresh,
    signIn,
    works,
  }
}

test('a client signs in from the 401 alone, uses the tools and renews its access', async () => {
  const t = await oauth()
  expect(t.resource.resource).toBe(`${ADDRESS}/mcp`)
  expect(t.server).toMatchObject({ issuer: ADDRESS, code_challenge_methods_supported: ['S256'] })
  const page = await t.ask()
  expect(page.status).toBe(200)
  const allowed = await t.allow({ pitter_code: (await t.code()).toLowerCase().replace(/^(.{4})/, '$1-') })
  expect(allowed.status).toBe(303)
  expect(allowed.headers.get('location')!.startsWith(REDIRECT + '?')).toBe(true)
  expect(t.answer(allowed).get('state')).toBe(t.request.state)
  expect(t.answer(allowed).get('iss')).toBe(ADDRESS)
  const { status, body } = await t.exchange(t.answer(allowed).get('code')!)
  expect([status, body.token_type]).toEqual([200, 'Bearer'])
  const listed = await t.call(
    '/mcp',
    { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) },
    body.access_token,
  )
  expect(await listed.json()).toMatchObject({ result: { tools: [{ name: 'start_task' }, {}, {}, {}] } })
  const renewed = await t.refresh(body.refresh_token!)
  expect(renewed.status).toBe(200)
  expect(await t.works(renewed.body.access_token!)).toBe(true)
  expect(await t.works(renewed.body.refresh_token!)).toBe(false)
  await t.ui('DELETE', `${API}/${t.connection.id}`)
  await t.add()
  expect(await t.works(renewed.body.access_token!)).toBe(false)
  expect((await t.refresh(renewed.body.refresh_token!)).status).toBe(400)
  expect(t.logs.join('\n')).not.toMatch(/pitter_(access|refresh)_/)
})

test('the approval page names who gets access and lets nothing in as markup', async () => {
  const t = await oauth()
  const page = await t.ask()
  const text = await page.text()
  expect(text).toContain('chatgpt.com')
  expect(text).not.toContain('<script>')
  expect(text).toContain('&lt;script&gt;')
  const policy = page.headers.get('content-security-policy')!
  expect(policy).toContain("default-src 'none'")
  expect(policy).toContain("form-action 'self' https://chatgpt.com;")
  expect(policy).toContain("frame-ancestors 'none'")
  const korean = await (await t.ask({}, { 'accept-language': 'ko-KR,ko;q=0.9' })).text()
  expect(korean).toContain('<html lang="ko">')
  expect(korean).toMatch(/chatgpt\.com[^<]*[가-힣]/)
})

test('nobody gets in without the code from Pitter', async () => {
  const t = await oauth()
  const wrong = await t.allow({ pitter_code: 'AAAAAAAA' })
  expect([wrong.status, wrong.headers.get('location')]).toEqual([400, null])
  expect(await wrong.text()).toContain('role="alert"')
  const replaced = await t.code()
  await t.code()
  expect((await t.allow({ pitter_code: replaced })).status).toBe(400)
  const denied = await t.allow({ decision: 'deny' })
  expect([t.answer(denied).get('error'), t.answer(denied).get('code')]).toEqual(['access_denied', null])
  const good = await t.code()
  const use = { method: 'POST', body: new URLSearchParams({ ...t.request, pitter_code: good }) }
  expect((await t.call('/oauth/authorize', use)).status).toBe(303)
  expect((await t.call('/oauth/authorize', use)).status).toBe(400)
})

test('a request for another address or client is never sent there', async () => {
  const t = await oauth()
  const others: Record<string, string>[] = [
    { redirect_uri: REDIRECT + '/' },
    { redirect_uri: 'https://evil.example/' },
    { client_id: 'unknown' },
  ]
  for (const over of others) {
    const r = await t.ask(over)
    expect([r.status, r.headers.get('location')]).toEqual([400, null])
    const posted = await t.allow(over)
    expect([posted.status, posted.headers.get('location')]).toEqual([400, null])
  }
  for (const uri of ['http://chatgpt.com/', 'https://a.example/#x', 'https://u:p@a.example/', 'https://a;b/', 'nope'])
    expect([uri, (await t.register([uri])).status]).toEqual([uri, 400])
})

test('requires S256 and this resource', async () => {
  const t = await oauth()
  for (const [over, error] of [
    [{ code_challenge_method: 'plain' }, 'invalid_request'],
    [{ code_challenge: 'short' }, 'invalid_request'],
    [{ resource: 'https://other.example/mcp' }, 'invalid_target'],
    [{ response_type: 'token' }, 'unsupported_response_type'],
  ] as const) {
    const r = await t.ask(over)
    expect([r.status, t.answer(r).get('error')]).toEqual([303, error])
    expect(t.answer(await t.allow(over)).get('code')).toBeNull()
  }
  const code = async () => t.answer(await t.allow()).get('code')!
  const mismatches: Record<string, string>[] = [
    { code_verifier: 'x'.repeat(43) },
    { redirect_uri: 'https://evil.example/' },
    { client_id: 'other' },
    { resource: 'https://other.example/mcp' },
  ]
  for (const over of mismatches) expect((await t.exchange(await code(), over)).status).toBe(400)
})

test('using an authorization code twice takes back the access it gave', async () => {
  const t = await oauth()
  const code = t.answer(await t.allow()).get('code')!
  const { body } = await t.exchange(code)
  expect(await t.works(body.access_token!)).toBe(true)
  expect((await t.exchange(code)).body.error).toBe('invalid_grant')
  expect(await t.works(body.access_token!)).toBe(false)
})

test('using an old refresh token ends the sign-in for everyone who holds it', async () => {
  const t = await oauth()
  const first = await t.signIn()
  const second = (await t.refresh(first.refresh_token!)).body
  expect((await t.refresh(second.refresh_token!, { client_id: 'other' })).status).toBe(400)
  expect(await t.works(second.access_token!)).toBe(true)
  expect((await t.refresh(first.refresh_token!)).body.error).toBe('invalid_grant')
  expect(await t.works(second.access_token!)).toBe(false)
  expect((await t.refresh(second.refresh_token!)).status).toBe(400)
})

test('access ends by itself, and approving again replaces the earlier sign-in', async () => {
  const t = await oauth()
  const first = await t.signIn()
  const second = await t.signIn()
  expect(await t.works(first.access_token!)).toBe(false)
  expect(await t.works(second.access_token!)).toBe(true)
  const now = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => now + 3_601_000)
  cleanup.push(() => vi.restoreAllMocks())
  expect(await t.works(second.access_token!)).toBe(false)
  expect((await t.refresh(second.refresh_token!)).status).toBe(200)
})

test('strangers who register cannot push out a client that signed in', async () => {
  const t = await oauth()
  const { access_token, refresh_token } = await t.signIn()
  expect((await t.register()).status).toBe(201)
  const statuses = new Set<number>()
  for (let i = 0; i < 130; i++) {
    const r = await t.call('/oauth/register', {
      method: 'POST',
      headers: { 'x-forwarded-for': `192.0.2.${i}` },
      body: JSON.stringify({ redirect_uris: ['https://stranger.example/'] }),
    })
    statuses.add(r.status)
  }
  expect([...statuses]).toEqual([201])
  expect(await t.works(access_token!)).toBe(true)
  expect((await t.refresh(refresh_token!)).status).toBe(200)
  const same = []
  for (let i = 0; i < 12; i++) same.push((await t.register()).status)
  expect(same.at(-1)).toBe(429)
})
