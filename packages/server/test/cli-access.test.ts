import { execFileSync } from 'node:child_process'
import { ticketUrl } from './socket-ticket.js'
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CliTicket, RemoteStatus, ServerMessage, TeamsSnapshot, TicketsSnapshot } from '@pitter/protocol'
import { afterEach, expect, test, vi } from 'vitest'
import WebSocket from 'ws'
import { startPitterServer } from '../src/index.js'
import { TOKEN } from './helpers.js'

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})

type Reply = { ticket: CliTicket; tickets: CliTicket[]; code?: string; message?: string } & Partial<
  import('@pitter/protocol').TicketEventPage
>

async function rig(webRoot?: string) {
  const dataDir = mkdtempSync(join(tmpdir(), 'krill-cli-srv-'))
  const logs: string[] = []
  const server = await startPitterServer({
    dataDir,
    sessionToken: TOKEN,
    port: 0,
    externalPort: 0,
    tailscale: null,
    localProviders: [],
    log: (l) => logs.push(l),
    ...(webRoot ? { webRoot } : {}),
  })
  close = server.close
  const file = join(dataDir, 'cli.json')
  const conn = JSON.parse(readFileSync(file, 'utf8')) as { v: number; url: string; token: string }
  const send = async (base: string, token: string | undefined, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const text = await r.text()
    return { status: r.status, text, body: (text.startsWith('{') ? JSON.parse(text) : {}) as Reply }
  }
  const cli = (method: string, path: string, body?: unknown) => send(server.url, conn.token, method, path, body)
  const ui = async <T>(method: string, path: string, body?: unknown) =>
    (await send(server.url, TOKEN, method, path, body)).body as unknown as T
  return { server, file, conn, logs, send, cli, ui }
}

function expectPrivateFile(file: string) {
  if (process.platform !== 'win32') {
    expect(statSync(file).mode & 0o777).toBe(0o600)
    return
  }
  // Check inherited grants too. Only the current user, SYSTEM and local Administrators are trusted.
  const script = `
    $ErrorActionPreference = 'Stop'
    $acl = Get-Acl -LiteralPath $env:PITTER_TEST_CLI_FILE
    $sid = [Security.Principal.SecurityIdentifier]
    $me = [Security.Principal.WindowsIdentity]::GetCurrent().User
    if ($acl.GetOwner($sid) -ne $me) { throw 'Unexpected cli.json owner' }
    $allowed = @($me.Value, 'S-1-5-18', 'S-1-5-32-544')
    $grants = @($acl.GetAccessRules($true, $true, $sid) | Where-Object { $_.AccessControlType -eq 'Allow' })
    if ($me.Value -notin $grants.IdentityReference.Value) { throw 'Missing owner grant' }
    foreach ($grant in $grants) {
      if ($grant.IdentityReference.Value -notin $allowed) { Write-Output $grant.FileSystemRights.ToString() }
    }
  `
  const powershell = join(
    process.env.SystemRoot ?? 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  )
  const unexpected = execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...process.env, PITTER_TEST_CLI_FILE: file },
    encoding: 'utf8',
    windowsHide: true,
  })
  expect(unexpected.trim(), 'cli.json grants access to unrelated principals').toBe('')
}

test('cli.json is private, holds no session token and is deleted at shutdown', async () => {
  const t = await rig()
  expectPrivateFile(t.file)
  expect(t.conn).toEqual({ v: 1, url: t.server.url, token: expect.stringMatching(/^[0-9a-f]{64}$/) })
  expect(readFileSync(t.file, 'utf8')).not.toContain(TOKEN)
  expect(t.logs.join('\n')).not.toContain(t.conn.token)
  await t.server.close()
  close = undefined
  expect(existsSync(t.file)).toBe(false)
})

test('does not delete a cli.json rewritten by another server', async () => {
  const t = await rig()
  const other = JSON.stringify({ ...t.conn, token: 'other' })
  writeFileSync(t.file, other)
  await t.server.close()
  close = undefined
  expect(readFileSync(t.file, 'utf8')).toBe(other)
})

test('the command token works only on the ticket routes', async () => {
  const t = await rig()
  expect((await t.cli('GET', '/cli/v1/tickets')).body).toEqual({ tickets: [] })
  for (const path of ['/api/v1/hosts', '/api/v1/tickets', '/api/v1/remote'])
    expect((await t.cli('GET', path)).status, path).toBe(401)
  for (const token of [undefined, TOKEN, 'x'])
    expect((await t.send(t.server.url, token, 'GET', '/cli/v1/tickets')).status).toBe(401)
})

test('forwards and Kibitzer require the local command token even on the desktop listener', async () => {
  const t = await rig()
  for (const [method, path, body] of [
    ['GET', '/cli/v1/forwards', undefined],
    ['POST', '/cli/v1/forwards', {}],
    ['POST', '/cli/v1/kibitzer', { op: 'status' }],
  ] as const) {
    for (const token of [undefined, TOKEN])
      expect((await t.send(t.server.url, token, method, path, body)).status, path).toBe(401)
    const result = await t.cli(method, path, body)
    expect(result.status, path).toBe(method === 'POST' && path.endsWith('/forwards') ? 400 : 200)
  }
})

test('ticket activity pages exclude the cursor and other tickets', async () => {
  const t = await rig()
  for (const title of ['First', 'Other']) await t.cli('POST', '/cli/v1/tickets', { title })
  const path = '/cli/v1/tickets/PIT-1/events'
  for (let i = 0; i < 50; i++) await t.cli('POST', '/cli/v1/tickets/PIT-1/comments', { body: String(i) })
  const first = await t.cli('GET', path)
  expect(first.body.events).toHaveLength(50)
  expect(first.body.hasMore).toBe(true)
  const last = await t.cli('GET', path + '?after=e' + first.body.nextAfter)
  expect(last.body.events).toMatchObject([{ kind: 'commented', data: { body: '49' } }])
  expect(last.body.hasMore).toBe(false)
  expect((await t.cli('GET', path + '?after=' + last.body.nextAfter)).body.events).toEqual([])
  expect((await t.cli('GET', path + '?after=e-1')).status).toBe(400)
})

test('creates, reads and moves a ticket', async () => {
  const t = await rig()
  const made = await t.cli('POST', '/cli/v1/tickets', { title: 'First task', body: 'Body' })
  expect(made.body.ticket).toEqual({
    source: 'cli',
    key: 'PIT-1',
    title: 'First task',
    body: 'Body',
    tag: '',
    status: 'todo',
    assignee: null,
    link: '',
    updatedAt: expect.any(Number),
  })
  expect((await t.cli('POST', '/cli/v1/tickets', { title: 'Second' })).body.ticket.key).toBe('PIT-2')
  const moved = await t.cli('PATCH', '/cli/v1/tickets/PIT-1', { status: 'review', link: 'PR #52' })
  expect(moved.body.ticket).toMatchObject({ key: 'PIT-1', status: 'review', link: 'PR #52', title: 'First task' })
  expect((await t.cli('GET', '/cli/v1/tickets?status=review')).body.tickets.map((x) => x.key)).toEqual(['PIT-1'])
  expect((await t.cli('GET', '/cli/v1/tickets')).body.tickets.map((x) => x.key)).toEqual(['PIT-1', 'PIT-2'])
  expect((await t.cli('GET', '/cli/v1/tickets/krl-1')).body.ticket.key).toBe('PIT-1')
})

test('the assignee is given as the member name', async () => {
  const t = await rig()
  const { members } = await t.ui<TeamsSnapshot>('POST', '/api/v1/members', { name: 'Seoha', engine: 'claude' })
  await t.ui<TicketsSnapshot>('POST', '/api/v1/tickets', { title: 'A', assigneeId: members[0]!.id })
  expect((await t.cli('GET', '/cli/v1/tickets/PIT-1')).body.ticket.assignee).toBe('Seoha')
})

test('rejects a bad request', async () => {
  const t = await rig()
  await t.cli('POST', '/cli/v1/tickets', { title: 'A' })
  const bad: [string, string, unknown?][] = [
    ['GET', '/cli/v1/tickets/PIT-0'],
    ['GET', '/cli/v1/tickets?status=doing'],
    ['POST', '/cli/v1/tickets', { title: ' ' }],
    ['POST', '/cli/v1/tickets', { title: 'a', body: 'x'.repeat(8001) }],
    ['POST', '/cli/v1/tickets'],
    ['PATCH', '/cli/v1/tickets/PIT-1', {}],
    ['PATCH', '/cli/v1/tickets/PIT-1', { status: 'doing' }],
    ['PATCH', '/cli/v1/tickets/PIT-1', { status: 'review', title: 'B' }],
  ]
  for (const [method, path, body] of bad) {
    const r = await t.cli(method, path, body)
    expect([r.status, r.body.code], `${method} ${path}`).toEqual([400, 'bad_request'])
  }
  const long = await t.cli('POST', '/cli/v1/tickets', { title: 'a', body: 'x'.repeat(8001) })
  expect(long.body.message).toMatch(/^body .*8000.*char/)
  const none = await t.cli('PATCH', '/cli/v1/tickets/PIT-99', { status: 'review' })
  expect([none.status, none.body.message]).toEqual([404, 'No such ticket: PIT-99.'])
  expect((await t.cli('DELETE', '/cli/v1/tickets/PIT-1')).status).toBe(404)
  expect((await t.cli('GET', '/cli/v1/tickets')).body.tickets).toMatchObject([{ key: 'PIT-1', status: 'todo' }])
})

test('does not return the web page for an unknown command route', async () => {
  const web = mkdtempSync(join(tmpdir(), 'krill-web-'))
  writeFileSync(join(web, 'index.html'), '<!doctype html>')
  const t = await rig(web)
  const r = await t.cli('GET', '/cli/v1/nope')
  expect([r.status, r.body.code]).toEqual([404, 'not_found'])
})

test('a ticket changed by a command reaches the screen at once', async () => {
  const t = await rig()
  await t.cli('POST', '/cli/v1/tickets', { title: 'A' })
  const ws = new WebSocket(await ticketUrl(`${t.server.url.replace('http', 'ws')}/api/v1/ws`), {
    headers: { origin: t.server.url },
  })
  const seen: string[] = []
  ws.on('message', (x) => {
    const m = JSON.parse(String(x)) as ServerMessage
    if (m.type === 'tickets.changed') seen.push(m.tickets.map((y) => y.status).join())
  })
  await new Promise((r) => ws.once('open', r))
  await expect.poll(() => seen).toEqual(['todo'])
  await t.cli('PATCH', '/cli/v1/tickets/PIT-1', { status: 'review' })
  await expect.poll(() => seen).toEqual(['todo', 'review'])
  ws.close()
})

test('the external port has no command routes', async () => {
  const t = await rig()
  const { port } = await t.ui<RemoteStatus>('PATCH', '/api/v1/remote', { enabled: true })
  const r = await t.send(`http://127.0.0.1:${port}`, t.conn.token, 'POST', '/cli/v1/tickets', { title: 'Outside' })
  expect(r.status).toBe(404)
  expect((await t.cli('GET', '/cli/v1/tickets')).body.tickets).toEqual([])
})

test('importing an issue twice returns the linked ticket even when a newer one exists', async () => {
  const t = await rig()
  const path = '/cli/v1/tickets'
  const data = { issue: 'https://github.com/demo/project/issues/13', title: 'Fix' }
  await t.cli('POST', path, data)
  await t.cli('PATCH', path + '/PIT-1', { link: 'PR #18' })
  await t.cli('POST', path, { title: 'Later' })
  const again = await t.cli('POST', path, data)
  expect(again.body.ticket).toMatchObject({ ...data, key: 'PIT-1', link: 'PR #18' })
  expect((await t.cli('GET', path)).body.tickets).toHaveLength(2)
})

test.each([
  ['0', 404],
  ['1', 403],
] as const)('team API is opt-in and requires a connected local chat (%s)', async (flag, status) => {
  vi.stubEnv('PITTER_AGENT_TEAM', flag)
  try {
    const t = await rig()
    const path = '/cli/v1/agent-team'
    expect((await t.cli('POST', path, { action: { op: 'current' } })).status).toBe(status)
    expect((await t.send(t.server.url, TOKEN, 'POST', path, {})).status).toBe(401)
  } finally {
    vi.unstubAllEnvs()
  }
})

test('skills doctor persists only approved review metadata for known models', async () => {
  const t = await rig()
  await t.ui('POST', '/api/v1/members', { name: 'Example', engine: 'codex', model: 'gpt-new' })
  const path = '/cli/v1/skills/doctor'
  const review = { name: 'pitter-team', model: 'gpt-new' }
  expect((await t.cli('POST', path, review)).status).toBe(400)
  expect((await t.cli('POST', path, { ...review, approved: true, body: 'replace' })).status).toBe(400)
  expect((await t.cli('GET', path)).body).toMatchObject({ models: [{ id: 'gpt-new' }], reviewed: {} })
  expect((await t.cli('POST', path, { ...review, approved: true })).status).toBe(200)
  expect((await t.cli('GET', path)).body).toMatchObject({
    reviewed: { 'pitter-team': { model: 'gpt-new', family: 'gpt', at: expect.any(Number) } },
  })
})

test('assigns by name or id, validates changes and shares comments with the board', async () => {
  const t = await rig()
  const { members } = await t.ui<TeamsSnapshot>('POST', '/api/v1/members', { name: 'Seoha', engine: 'claude' })
  const base = '/cli/v1/tickets'
  expect((await t.cli('POST', base, { title: 'A', assignee: 'Seoha', tag: 'a' })).body.ticket).toMatchObject({
    assignee: 'Seoha',
    tag: 'a',
    status: 'todo',
  })
  const key = base + '/PIT-1'
  expect((await t.cli('PATCH', key, { assignee: 'missing' })).status).toBe(400)
  expect((await t.cli('PATCH', key, { assignee: members[0]!.id, tag: 'b' })).body.ticket.tag).toBe('b')
  expect((await t.cli('POST', key + '/comments', { body: ' ' })).status).toBe(400)
  expect((await t.cli('POST', base + '/PIT-99/comments', { body: 'test' })).status).toBe(404)
  await t.cli('POST', key + '/comments', { body: 'Start' })
  const { tickets } = await t.ui<TicketsSnapshot>('GET', '/api/v1/tickets')
  expect(tickets[0]?.comments?.[0]?.body).toBe('Start')
  await t.ui('POST', '/api/v1/tickets/' + tickets[0]!.id + '/comments', { body: 'Review' })
  expect((await t.cli('GET', key)).body.ticket.comments?.map((x) => x.body)).toEqual(['Start', 'Review'])
})

test('with a window waiting, the command is published in the background and still removed at shutdown', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'krill-cli-srv-'))
  const file = join(dataDir, 'cli.json')
  const start = () =>
    startPitterServer({
      dataDir,
      sessionToken: TOKEN,
      port: 0,
      externalPort: 0,
      tailscale: null,
      localProviders: [],
      log: () => {},
      firstPaint: Promise.resolve(),
    })
  const server = await start()
  close = server.close
  await vi.waitFor(() => expect(existsSync(file)).toBe(true), 10_000)
  await server.close()
  // Closing right away must not leave a file that is written afterwards.
  close = (await start()).close
  await close()
  close = undefined
  expect(existsSync(file)).toBe(false)
})
