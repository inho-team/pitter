import { generateKeyPairSync } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hono } from 'hono'
import { expect, onTestFinished, test, vi } from 'vitest'
import { creditedReport, reportPreview } from '@pitter/recovery'
import { GitHubAccount } from '../src/github/account.js'
import { reportBot } from '../src/github/bot.js'
import { Reports } from '../src/github/reports.js'
import { pair, start } from './external-fixture.js'
import { phoneFetch } from './socket-ticket.js'

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-github-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'github-account.enc')
  const box = { seal: async (s: string) => Buffer.from(s).reverse(), open: async (b: Buffer) => b.reverse().toString() }
  let now = 1_000_000
  let scopes = 'read:user'
  let userStatus = 200
  const forms: Record<string, string>[] = []
  const results: unknown[] = []
  const request = vi.fn(async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
    if (String(url).endsWith('/user')) {
      return Response.json(
        { id: 45, login: 'example', avatar_url: 'https://avatars.githubusercontent.com/u/45', email: 'me@example.com' },
        { headers: { 'X-OAuth-Scopes': scopes }, status: userStatus },
      )
    }
    forms.push(Object.fromEntries(new URLSearchParams(String(init?.body))))
    if (String(url).endsWith('/device/code'))
      return Response.json({
        device_code: 'private-device',
        user_code: 'ABCD-EFGH',
        verification_uri: 'https://github.com/login/device',
        expires_in: 900,
        interval: 5,
      })
    return Response.json(
      results.shift() ?? {
        access_token: 'private-access',
        refresh_token: 'private-refresh',
        scope: 'read:user',
        expires_in: 120,
      },
    )
  })
  const options = { file, clientId: 'example', box, request, now: () => now }
  const auth = new GitHubAccount(options)
  const advance = (seconds: number) => {
    now += seconds * 1000
  }
  const login = async (account = auth) => {
    const visible = await account.start('local')
    expect(JSON.stringify(visible)).not.toContain('private-device')
    advance(5)
    return account.poll('local')
  }
  return {
    dir,
    file,
    options,
    forms,
    results,
    request,
    login,
    auth,
    advance,
    setScope: (s: string) => {
      scopes = s
    },
    reject: () => {
      userStatus = 401
    },
  }
}
test('device flow asks only for read:user, enforces intervals and never returns tokens', async () => {
  const f = fixture()
  f.results.push({ error: 'authorization_pending' }, { error: 'slow_down' })
  expect(await f.login()).toEqual({ state: 'pending', interval: 5 })
  expect(f.forms).toEqual([
    { client_id: 'example', scope: 'read:user' },
    { client_id: 'example', device_code: 'private-device', grant_type: 'urn:ietf:params:oauth:grant-type:device_code' },
  ])
  f.advance(5)
  expect(await f.auth.poll('local')).toEqual({ state: 'pending', interval: 10 })
  f.advance(9)
  expect((await f.auth.poll('local')).state).toBe('pending')
  expect(f.forms).toHaveLength(3)
  f.advance(1)
  expect((await f.auth.poll('local')).state).toBe('connected')
  expect(readFileSync(f.file, 'utf8')).not.toContain('private-')
  const restarted = new GitHubAccount(f.options)
  const profile = await restarted.profile(true, true)
  expect(profile.login).toBe('example')
  expect(JSON.stringify(profile)).not.toMatch(/private-|me@example/)
  f.advance(60)
  await Promise.all([restarted.profile(true, true), restarted.profile(true, true)])
  expect(f.forms.at(-1)).toEqual({
    client_id: 'example',
    grant_type: 'refresh_token',
    refresh_token: 'private-refresh',
  })
  expect(f.forms).toHaveLength(5)
  f.reject()
  await expect(restarted.verifiedLogin()).rejects.toThrow()
  expect(await restarted.profile(true, true)).toMatchObject({ connected: false, needsReauth: true })
  expect(existsSync(f.file)).toBe(false)
})
test.each(['read:user, repo', 'public_repo', 'user:email', ''])('rejects unexpected scopes %s', async (scopes) => {
  const f = fixture()
  f.setScope(scopes)
  expect(await f.login()).toEqual({ state: 'error' })
  expect(existsSync(f.file)).toBe(false)
})
test.each([
  ['expired_token', 'expired'],
  ['access_denied', 'denied'],
])('handles %s', async (error, state) => {
  const f = fixture()
  f.results.push({ error })
  expect(await f.login()).toEqual({ state })
})
test('an in-memory sign-in is lost at restart and logout invalidates a pending exchange', async () => {
  const f = fixture()
  const options = { ...f.options, box: undefined }
  const a = new GitHubAccount(options)
  expect(await f.login(a)).toEqual({ state: 'connected' })
  expect(existsSync(f.file)).toBe(false)
  expect((await new GitHubAccount(options).profile(true, true)).connected).toBe(false)
  await f.auth.start('local')
  f.advance(5)
  const late = Promise.withResolvers<Response>()
  f.request.mockImplementationOnce(() => late.promise)
  const pending = f.auth.poll('local')
  f.auth.disconnect()
  late.resolve(Response.json({ access_token: 'private-access' }))
  await pending
  expect((await f.auth.profile(true, true)).connected).toBe(false)
  expect(existsSync(f.file)).toBe(false)
})

test('only confirmed, already masked content reaches a bot with the verified credit, with rate and duplicate limits', async () => {
  const f = fixture()
  await f.login()
  let storage: unknown = []
  const post = vi.fn(async (_title: string, _body: string, beforeWrite: () => void) => {
    beforeWrite()
    return {
      issueNumber: 2,
      issueUrl: 'https://github.com/inho-team/pitter-releases/issues/2',
    }
  })
  const app = new Hono()
  const log = vi.fn()
  const reports = new Reports(
    {
      getSetting: <T>() => storage as T,
      setSetting: (_key: string, v: unknown) => {
        storage = v
      },
    },
    f.auth,
    post,
    f.options.now,
    log,
  )
  reports.mount(app)
  const send = (q: unknown) => app.request('/api/v1/reports', { method: 'POST', body: JSON.stringify(q) })
  const codes = JSON.stringify({
    user_code: 'ABCD-EFGH',
    deviceCode: 'private-device',
    refreshToken: 'private-refresh',
  })
  const preview = reportPreview('Title', '@other gh' + 'r_sample me@example.com\n' + codes)
  expect(preview.body).not.toMatch(/ABCD-EFGH|private-device|private-refresh/)
  expect(preview.counts.secret).toBe(3)
  const q = creditedReport(preview, 'example')
  const count = f.request.mock.calls.length
  for (const invalid of [
    { consent: false },
    { repo: 'other' },
    { body: 'unsafe @other' },
    { title: 'user_code=ABCD-EFGH' },
    creditedReport({ title: 'Title', body: codes }, 'example'),
    { title: 'a'.repeat(121) },
    { body: 'a'.repeat(16001) },
  ]) {
    expect((await send({ ...q, ...invalid })).status).toBe(400)
  }
  expect(f.request).toHaveBeenCalledTimes(count)
  expect(post).not.toHaveBeenCalled()
  expect(q.body).toContain('@\u200bother')
  expect(q.body).toMatch(/Reported via @example$/)
  expect(q.body).not.toContain('me@example.com')
  const replies = await Promise.all([send(q), send(q)])
  expect(replies.map((r) => r.status).sort()).toEqual([200, 409])
  expect(replies[0]?.headers.get('cache-control')).toBe('no-store')
  expect(post).toHaveBeenCalledWith(q.title, q.body, expect.any(Function))
  expect(log.mock.calls).toEqual([['Published GitHub issue #2 (' + q.body.length + ' characters)']])
  expect(JSON.stringify(storage)).not.toMatch(/Title|private-|example/)
  for (let i = 1; i < 5; i++) expect((await send({ ...q, title: 'title' + i })).status).toBe(200)
  expect((await send({ ...q, title: 'sixth' })).status).toBe(429)
  f.advance(3601)
  expect((await send(q)).status).toBe(409)
  f.advance(86400)
  expect((await send(q)).status).toBe(200)
})

test('only the installation token writes to the fixed repository with both labels', async () => {
  const { dir } = fixture()
  const keyFile = join(dir, 'fixture')
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  writeFileSync(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }))
  const requests: Request[] = []
  const post = reportBot({ keyFile, appId: '1', installationId: '2' }, async (url, init) => {
    requests.push(new Request(url, init))
    return Response.json(requests.length === 1 ? { token: 'installation' } : { number: 123 })
  })
  expect(await post('Title', 'preview', vi.fn())).toEqual({
    issueNumber: 123,
    issueUrl: 'https://github.com/inho-team/pitter-releases/issues/123',
  })
  expect(await requests[0]!.json()).toEqual({ repositories: ['pitter-releases'], permissions: { issues: 'write' } })
  expect(requests[1]!.url).toBe('https://api.github.com/repos/inho-team/pitter-releases/issues')
  expect(requests[1]!.headers.get('authorization')).toBe('Bearer installation')
  expect(await requests[1]!.json()).toEqual({ title: 'Title', body: 'preview', labels: ['bug', 'user-report'] })
})
test('a locked phone can view account status but cannot sign in, cancel, or disconnect', async () => {
  const t = await start()
  const ext = 'http://127.0.0.1:' + (await t.enable()).port
  const { cookie } = await pair(t, ext)
  for (const [method, path] of [
    ['POST', '/login'],
    ['GET', '/login'],
    ['DELETE', '/login'],
    ['DELETE', ''],
  ] as const) {
    expect((await phoneFetch(ext + '/api/v1/github' + path, { method, headers: { cookie } })).status).toBe(403)
  }
  const r = await phoneFetch(ext + '/api/v1/github', { headers: { cookie } })
  expect(r.headers.get('cache-control')).toBe('no-store')
  expect(await r.json()).toMatchObject({ canManage: false })
})

test('review: logout cancels a device flow still opening the credential store', async () => {
  const f = fixture()
  const opening = f.auth.start('local')
  f.auth.disconnect()
  await expect(opening).rejects.toThrow()
  expect(f.request).not.toHaveBeenCalled()
})

test('review: an expired device flow cannot save a late credential', async () => {
  const f = fixture()
  const account = new GitHubAccount({
    ...f.options,
    box: {
      ...f.options.box,
      seal: async (s: string) => {
        f.advance(900)
        return f.options.box.seal(s)
      },
    },
  })
  expect((await f.login(account)).state).toBe('expired')
  expect(existsSync(f.file)).toBe(false)
})

test('review: logout while acquiring an installation token stops public submission', async () => {
  const f = fixture()
  await f.login()
  const keyFile = join(f.dir, 'fixture')
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  writeFileSync(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }))
  const requests: string[] = []
  const post = reportBot({ keyFile, appId: '1', installationId: '2' }, async (url) => {
    requests.push(String(url))
    f.auth.disconnect()
    return Response.json({ token: 'installation', number: 42 })
  })
  const app = new Hono()
  let storage: unknown = []
  new Reports(
    {
      getSetting: <T>() => storage as T,
      setSetting: (_key: string, value: unknown) => {
        storage = value
      },
    },
    f.auth,
    post,
  ).mount(app)
  const body = JSON.stringify(creditedReport(reportPreview('Title', 'Body'), 'example'))
  const send = () => app.request('/api/v1/reports', { method: 'POST', body })
  expect((await send()).status).toBe(409)
  expect(requests).toHaveLength(1)
  expect(storage).toEqual([])
  await f.login()
  f.reject()
  expect((await send()).status).toBe(409)
  expect(requests).toHaveLength(1)
})

test.each(['offline', 'timeout', 'malformed', 'profile limit', 'missing scope', 400, 401, 403, 429, 503] as const)(
  'keeps the saved account and retries after a refresh failure: %s',
  async (reason) => {
    const f = fixture()
    await f.login()
    const saved = readFileSync(f.file)
    f.advance(60)
    if (reason === 'offline') f.request.mockRejectedValueOnce(new TypeError('offline'))
    else if (reason === 'timeout') f.request.mockRejectedValueOnce(new DOMException('timeout', 'TimeoutError'))
    else if (reason === 'malformed') f.request.mockResolvedValueOnce(new Response('{'))
    else if (reason === 'profile limit' || reason === 'missing scope') {
      f.request.mockResolvedValueOnce(Response.json({ access_token: 'replacement' }))
      f.request.mockResolvedValueOnce(new Response(null, { status: reason === 'profile limit' ? 403 : 200 }))
    } else {
      const error = reason >= 429 ? 'invalid_grant' : 'temporarily_unavailable'
      f.request.mockResolvedValueOnce(Response.json({ error }, { status: reason }))
    }
    await expect(f.auth.verifiedLogin()).rejects.toThrow('GitHub sign-in unavailable')
    expect(f.auth.connected).toBe(true)
    expect(readFileSync(f.file)).toEqual(saved)
    expect(await new GitHubAccount(f.options).verifiedLogin()).toBe('example')
    expect(f.forms.at(-1)?.grant_type).toBe('refresh_token')
  },
)

test.each([
  [200, 'bad_refresh_token'],
  [400, 'invalid_grant'],
  [401, 'expired_token'],
] as const)('a confirmed refresh rejection requires sign-in: %i %s', async (status, error) => {
  const f = fixture()
  await f.login()
  f.advance(60)
  f.request.mockResolvedValueOnce(Response.json({ error }, { status }))
  expect(await f.auth.profile(true, true)).toMatchObject({ connected: false, needsReauth: true })
  expect(existsSync(f.file)).toBe(false)
})

test('after rotation a temporary profile failure retries only verification before saving', async () => {
  const f = fixture()
  await f.login()
  const saved = readFileSync(f.file)
  f.advance(60)
  f.request.mockResolvedValueOnce(
    Response.json({ access_token: 'replacement', refresh_token: 'rotated', expires_in: 120 }),
  )
  f.request.mockResolvedValueOnce(new Response(null, { status: 503 }))
  const verification = Promise.withResolvers<Response>()
  f.request.mockImplementationOnce(() => verification.promise)
  const pending = f.auth.verifiedLogin()
  await vi.waitFor(() => expect(f.request).toHaveBeenCalledTimes(6))
  expect(readFileSync(f.file)).toEqual(saved)
  expect(f.request.mock.calls.slice(-2).map(([url]) => String(url))).toEqual(
    Array(2).fill('https://api.github.com/user'),
  )
  verification.resolve(
    Response.json(
      { id: 45, login: 'example', avatar_url: 'https://avatars.githubusercontent.com/u/45' },
      { headers: { 'X-OAuth-Scopes': 'read:user' } },
    ),
  )
  expect(await pending).toBe('example')
  f.advance(60)
  await new GitHubAccount(f.options).verifiedLogin()
  expect(f.forms.at(-1)?.refresh_token).toBe('rotated')
})

test.each(['scope', 'identity', 'outage'])('an unverifiable replacement is never saved: %s', async (reason) => {
  const f = fixture()
  await f.login()
  const saved = readFileSync(f.file)
  f.advance(60)
  f.request.mockResolvedValueOnce(Response.json({ access_token: 'replacement', refresh_token: 'rotated' }))
  f.request.mockRejectedValueOnce(new TypeError('offline'))
  if (reason === 'outage') f.request.mockResolvedValueOnce(new Response(null, { status: 503 }))
  else
    f.request.mockResolvedValueOnce(
      Response.json(
        { id: 99, login: 'another', avatar_url: 'https://avatars.githubusercontent.com/u/99' },
        { headers: { 'X-OAuth-Scopes': reason === 'scope' ? 'repo' : 'read:user' } },
      ),
    )
  await expect(f.auth.verifiedLogin()).rejects.toThrow()
  expect(f.request).toHaveBeenCalledTimes(6)
  if (reason === 'outage') expect(readFileSync(f.file)).toEqual(saved)
  else expect(existsSync(f.file)).toBe(false)
})
