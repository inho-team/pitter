import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { netError, REQUEST, rig, ticket, TOKEN } from './helpers.js'

const BASE = 'http://127.0.0.1:47800/cli/v1/tickets'
const page = {
  events: [
    {
      id: 42,
      createdAt: 1,
      kind: 'commented',
      actor: { kind: 'member', name: 'A' },
      data: { body: 'hello\n\u001b[31m' },
    },
  ],
  nextAfter: 42,
  hasMore: true,
}
test.each(['events', 'show'])('%s reads one exclusive page', async (command) => {
  const r = rig({ reply: page })
  expect(await run(['ticket', command, 'pit-12', '--after', 'e41', '--json'], r.io)).toBe(0)
  expect(r.calls[0]?.url).toBe(BASE + '/PIT-12/events?after=41')
  expect(JSON.parse(r.out())).toEqual(page)
})
test('prints a continuation and escapes control characters', async () => {
  const r = rig({ reply: page })
  expect(await run(['ticket', 'events', 'PIT-12'], r.io)).toBe(0)
  expect(r.out()).toContain('--after e42')
  expect(r.out()).not.toContain('\u001b')
})
test.each(['-1', 'e', '1.1', '9007199254740992'])('rejects invalid cursor %s locally', async (after) => {
  const r = rig()
  expect(await run(['ticket', 'show', 'PIT-12', '--after', after], r.io)).not.toBe(0)
  expect(r.calls).toHaveLength(0)
})
const OFF = 'The Pitter app is not running. Open the app and try again.\n'
const SANDBOX =
  'The sandbox blocked the connection to Pitter. Ask the user how to allow the connection before retrying.\n'

test.each([
  [
    [
      'ticket',
      'create',
      '--title',
      'X',
      '--room',
      'dm:a',
      '--team',
      't',
      '--tag',
      'dev',
      '--assignee',
      'A',
      '--status',
      'review',
    ],
    'POST',
    BASE,
    { title: 'X', roomId: 'dm:a', teamId: 't', tag: 'dev', assignee: 'A', status: 'review' },
  ],
  [
    ['ticket', 'update', 'PIT-12', '--tag', 'dev', '--assignee', 'A'],
    'PATCH',
    BASE + '/PIT-12',
    { tag: 'dev', assignee: 'A' },
  ],
  [
    ['ticket', 'list', '--room', 'dm:a', '--team', 'b', '--status', 'todo'],
    'GET',
    `${BASE}?status=todo&roomId=dm%3Aa&teamId=b`,
    undefined,
  ],
  [['ticket', 'list'], 'GET', BASE, undefined],
  [['ticket', 'list', '--status', 'todo'], 'GET', `${BASE}?status=todo`, undefined],
  [['ticket', 'show', 'pit-12'], 'GET', `${BASE}/PIT-12`, undefined],
  [['ticket', 'create', '--title', 'New work'], 'POST', BASE, { title: 'New work' }],
  [
    ['ticket', 'update', 'PIT-12', '--status', 'review', '--link', 'PR #52'],
    'PATCH',
    `${BASE}/PIT-12`,
    { status: 'review', link: 'PR #52' },
  ],
  [
    ['ticket', 'create', '--title', 'X', '--worktree', 'r1::/p', '--host', 'mac'],
    'POST',
    BASE,
    { title: 'X', worktreeId: 'r1::/p', host: 'mac' },
  ],
  [
    ['ticket', 'update', 'PIT-12', '--title', 'New', '--worktree', 'r1::/p'],
    'PATCH',
    `${BASE}/PIT-12`,
    { title: 'New', worktreeId: 'r1::/p' },
  ],
  [['ticket', 'update', 'PIT-12', '--link', ''], 'PATCH', `${BASE}/PIT-12`, { link: '' }],
])('sends %j to the server', async (argv, method, url, body) => {
  const r = rig()
  expect(await run(argv, r.io)).toBe(0)
  expect(r.calls).toEqual([{ method, url, auth: `Bearer ${TOKEN}`, body }])
  expect(r.err()).toBe('')
})

test('--json prints only the same JSON as the server response', async () => {
  const list = rig()
  await run(['ticket', 'list', '--json'], list.io)
  expect(JSON.parse(list.out())).toEqual({ tickets: [ticket] })
  const show = rig()
  await run(['ticket', 'show', 'PIT-12', '--json'], show.io)
  expect(JSON.parse(show.out())).toEqual({ ticket })
})

test('output for people', async () => {
  const list = rig({ reply: { tickets: [ticket, { ...ticket, key: 'PIT-3', assignee: null, title: 'two\nlines' }] } })
  await run(['ticket', 'list'], list.io)
  expect(list.out()).toBe('PIT-12  review  Fix sign-in  Seoha\nPIT-3  review  two lines  unassigned\n')
  const empty = rig({ reply: { tickets: [] } })
  await run(['ticket', 'list'], empty.io)
  expect(empty.out()).toBe('No tickets.\n')
  const show = rig()
  await run(['ticket', 'show', 'PIT-12'], show.io)
  expect(show.out()).toBe(
    'PIT-12  Fix sign-in\nStatus: review\nAssignee: Seoha\nTag: GUI\nLink: PR #52\n\nFirst line of the body\nSecond line\n',
  )
})

test('reads the body from a file or stdin', async () => {
  const file = rig()
  const path = join(file.dir, 'body.md')
  writeFileSync(path, 'file body')
  await run(['ticket', 'create', '--title', 'a', '--body-file', path], file.io)
  expect(file.calls[0]!.body).toEqual({ title: 'a', body: 'file body' })
  const note = rig({ stdin: 'Hi' })
  expect(await run(['ticket', 'comment', 'PIT-12', '--body-file', '-'], note.io)).toBe(0)
  expect(note.calls[0]).toMatchObject({ url: BASE + '/PIT-12/comments', body: { body: 'Hi' } })
  const stdin = rig({ stdin: 'standard input' })
  await run(['ticket', 'create', '--title', 'a', '--body-file', '-'], stdin.io)
  expect(stdin.calls[0]!.body).toEqual({ title: 'a', body: 'standard input' })
})

test('update replaces the body but never with an empty one', async () => {
  const r = rig({ stdin: 'New body' })
  expect(await run(['ticket', 'update', 'PIT-12', '--body-file', '-'], r.io)).toBe(0)
  expect(r.calls[0]!.body).toEqual({ body: 'New body' })
  const empty = rig({ stdin: ' \n' })
  expect(await run(['ticket', 'update', 'PIT-12', '--body-file', '-'], empty.io)).toBe(1)
  expect(empty.err()).toBe('The body is empty, so nothing was changed.\n')
  expect(empty.calls).toEqual([])
})

test('show names the work location', async () => {
  const workspace = { hostId: 'h1', host: 'mac', worktreeId: 'r1::/p/krill' }
  const r = rig({ reply: { ticket: { ...ticket, workspace } } })
  await run(['ticket', 'show', 'PIT-12'], r.io)
  expect(r.out()).toContain('\nDevice: mac\nWorktree: r1::/p/krill\n')
})

test('create --file sends every ticket in one call, and a ticket overrides the shared flags', async () => {
  const rows = [
    { title: 'A', body: 'Goal' },
    { title: 'B', tag: 'api', room: 'r2', team: 't2', worktree: 'r1::/p/b' },
  ]
  const r = rig({ stdin: JSON.stringify(rows), reply: { tickets: [ticket, { ...ticket, key: 'PIT-13' }] } })
  const flags = ['--tag', 'dev', '--room', 'r1', '--status', 'todo', '--host', 'mac']
  expect(await run(['ticket', 'create', '--file', '-', ...flags], r.io)).toBe(0)
  const shared = { tag: 'dev', roomId: 'r1', status: 'todo' }
  expect(r.calls).toMatchObject([{ method: 'POST', url: `${BASE}/set` }])
  expect(r.calls[0]!.body).toEqual({
    requestId: REQUEST,
    rows: [
      { ...shared, title: 'A', body: 'Goal' },
      { ...shared, title: 'B', tag: 'api', roomId: 'r2', teamId: 't2', worktreeId: 'r1::/p/b', host: 'mac' },
    ],
  })
  expect(r.out()).toBe('PIT-12  review  Fix sign-in  Seoha\nPIT-13  review  Fix sign-in  Seoha\n')
})

test.each(['not json', '{"title":"A"}', '[]', JSON.stringify(Array(21).fill({ title: 'A' })), '[{"title":"A"},"B"]'])(
  'create --file refuses %s before sending',
  async (stdin) => {
    const r = rig({ stdin })
    expect(await run(['ticket', 'create', '--file', '-'], r.io)).toBe(2)
    expect(r.calls).toEqual([])
  },
)

test('a lost answer to create --file gives a request ID, and --retry sends the same one', async () => {
  const file = (r: ReturnType<typeof rig>) => {
    const path = join(r.dir, 'tickets.json')
    writeFileSync(path, '[{"title":"A"}]')
    return path
  }
  const lost = rig({ fail: netError('ECONNRESET') })
  expect(await run(['ticket', 'create', '--file', file(lost)], lost.io)).toBe(1)
  expect(lost.err()).toContain(`--retry ${REQUEST}`)
  const id = '7d0e1c2a-0000-4000-8000-00000000000f'
  const again = rig({ reply: { tickets: [ticket] } })
  expect(await run(['ticket', 'create', '--file', file(again), '--retry', id], again.io)).toBe(0)
  expect(again.calls[0]!.body).toEqual({ requestId: id, rows: [{ title: 'A' }] })
})

test('does not create a ticket when the body file is missing', async () => {
  const r = rig()
  expect(await run(['ticket', 'create', '--title', 'a', '--body-file', join(r.dir, 'none.md')], r.io)).toBe(1)
  expect(r.err()).toContain('Cannot read the body file')
  expect(r.calls).toEqual([])
})

test('does not create a ticket when a body was announced but is empty', async () => {
  const r = rig({ stdin: ' \n' })
  expect(await run(['ticket', 'create', '--title', 'a', '--body-file', '-'], r.io)).toBe(1)
  expect(r.err()).toBe('The body is empty, so no ticket was created.\n')
  expect(r.calls).toEqual([])
})

test.each([
  [[]],
  [['nope']],
  [['ticket']],
  [['ticket', 'delete', 'PIT-1']],
  [['ticket', 'list', '--status', 'doing']],
  [['ticket', 'list', 'extra']],
  [['ticket', 'show']],
  [['ticket', 'show', 'PIT-0']],
  [['ticket', 'show', 'PIT-1', 'PIT-2']],
  [['ticket', 'create']],
  [['ticket', 'create', '--title', ' ']],
  [['ticket', 'update', 'PIT-1']],
  [['ticket', 'update', 'PIT-1', '--title', ' ']],
  [['ticket', 'update', 'PIT-1', '--host', 'mac']],
  [['ticket', 'create', '--title', 'x', '--host', 'mac']],
  [['ticket', 'create', '--title', 'x', '--retry', REQUEST]],
  [['ticket', 'create', '--title', 'x', '--file', 'tickets.json']],
])('%j is a usage error', async (argv) => {
  const r = rig()
  expect(await run(argv, r.io)).toBe(2)
  expect(r.err()).not.toBe('')
  expect(r.out()).toBe('')
  expect(r.calls).toEqual([])
})

test.each([[['--help']], [['-h']], [['ticket', '--help']], [['ticket', 'show', '-h']], [['skills', 'get', '--help']]])(
  '%j prints the usage and exits with 0',
  async (argv) => {
    const r = rig()
    expect(await run(argv, r.io)).toBe(0)
    expect(r.out()).toContain('pitter ticket update')
    expect(r.calls).toEqual([])
  },
)

test('--help in place of an option value is not help', async () => {
  const missing = rig()
  expect(await run(['ticket', 'create', '--title', '--help'], missing.io)).toBe(2)
  expect(missing.out()).toBe('')
  const literal = rig()
  expect(await run(['ticket', 'create', '--title=--help'], literal.io)).toBe(0)
  expect(literal.calls[0]!.body).toEqual({ title: '--help' })
})

test('line breaks in a one-line value cannot imitate another line', async () => {
  const r = rig({ reply: { ticket: { ...ticket, title: 'A\nStatus: done', tag: 'x\ny', link: 'PR\nAssignee: me' } } })
  await run(['ticket', 'show', 'PIT-12'], r.io)
  expect(r.out().split('\n').slice(0, 5)).toEqual([
    'PIT-12  A Status: done',
    'Status: review',
    'Assignee: Seoha',
    'Tag: x y',
    'Link: PR Assignee: me',
  ])
})

test('says to open the app when it is not running (no file, stale file)', async () => {
  for (const r of [rig({ noFile: true }), rig({ fail: netError('ECONNREFUSED') })]) {
    expect(await run(['ticket', 'list'], r.io)).toBe(1)
    expect(r.err()).toBe(OFF)
  }
})

test.each(['darwin', 'win32'] as const)('reads Pitter then krill connection info on %s', async (platform) => {
  const r = rig()
  const home = mkdtempSync(join(tmpdir(), 'pitter-home-'))
  const put = (name: string, token: string) => {
    const dir = join(home, platform === 'win32' ? 'User Data' : 'Library/Application Support', name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'cli.json'), JSON.stringify({ v: 1, url: 'http://127.0.0.1:47800', token }))
  }
  const io = { ...r.io, platform, env: platform === 'win32' ? { APPDATA: join(home, 'User Data') } : {}, home }
  const [old, now] = ['o'.repeat(TOKEN.length), 'n'.repeat(TOKEN.length)]
  put('krill', old)
  expect(await run(['ticket', 'list'], io)).toBe(0)
  put('Pitter', now)
  expect(await run(['ticket', 'list'], io)).toBe(0)
  expect(r.calls.map((c) => c.auth)).toEqual([`Bearer ${old}`, `Bearer ${now}`])
})

test('asks the user for help when the sandbox blocks the connection', async () => {
  const unreadable = rig()
  chmodSync(join(unreadable.dir, 'cli.json'), 0o000)
  for (const r of [unreadable, rig({ fail: netError('EPERM') }), rig({ fail: netError('EACCES') })]) {
    expect(await run(['ticket', 'list'], r.io)).toBe(1)
    expect(r.err()).toBe(SANDBOX)
  }
})

test('passes on the server error text as is', async () => {
  const r = rig({ status: 404, reply: { code: 'not_found', message: 'No such ticket: PIT-99' } })
  expect(await run(['ticket', 'show', 'PIT-99'], r.io)).toBe(1)
  expect(r.err()).toBe('No such ticket: PIT-99\n')
})

test('does not silently accept a response of a different shape', async () => {
  const r = rig({ reply: { tickets: [{ key: 1 }] } })
  expect(await run(['ticket', 'list'], r.io)).toBe(1)
  expect(r.err()).toContain('unknown response')
  expect(r.out()).toBe('')
})

test('says to open the app when another program uses the port of an app that quit', async () => {
  const cases = [
    rig({ reply: '<html>' }),
    rig({ status: 404, reply: '404 page not found' }),
    rig({ status: 404, reply: { error: 'nope' } }),
    rig({ status: 302, reply: '' }),
    rig({ fail: netError('HPE_INVALID_CONSTANT') }),
  ]
  for (const r of cases) {
    expect(await run(['ticket', 'list'], r.io)).toBe(1)
    expect(r.err()).toBe(
      'The Pitter app does not seem to be running (another program answered). Open the app and try again.\n',
    )
  }
})

test('does not follow a response that redirects elsewhere', async () => {
  const r = rig()
  let redirect: string | undefined
  const inner = r.io.fetch
  r.io.fetch = (input, init) => {
    redirect = init?.redirect
    return inner(input, init)
  }
  await run(['ticket', 'list'], r.io)
  expect(redirect).toBe('manual')
})

test('does not print the token in errors either', async () => {
  const cases = [
    rig({ fail: new Error(`bad ${TOKEN}`) }),
    rig({ status: 500, reply: { code: 'internal', message: `x ${TOKEN}` } }),
    rig({ reply: `<${TOKEN}>` }),
  ]
  const broken = rig()
  writeFileSync(join(broken.dir, 'cli.json'), `{"token":"${TOKEN}"`)
  for (const r of [...cases, broken]) {
    expect(await run(['ticket', 'list'], r.io)).toBe(1)
    expect(r.out() + r.err()).not.toContain(TOKEN)
  }
})

test('ticket replies carry the calling session but never accept an author ID', async () => {
  const note = rig({ stdin: 'Checked' })
  note.io.env.PITTER_AGENT_SESSION_ID = 'session-1'
  expect(await run(['ticket', 'comment', 'PIT-12', '--body-file', '-', '--reply-to', 'c1'], note.io)).toBe(0)
  expect(note.calls[0]!.body).toEqual({ body: 'Checked', replyTo: 'c1', me: 'session-1' })
})
