import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { cliFixture, WT } from './terminal-fixture.js'
import { session } from './fake-daemon.js'

const requestId = '7d0e1c2a-0000-4000-8000-000000000001'
const q = { requestId, retry: false, worktreeId: WT.id }
const enter = (text: string) => ({ text, enter: true, interrupt: false })

test('only the creating CLI can send or close, including after reconnect', async () => {
  const { cli, me, open, daemon } = await cliFixture()
  await expect(cli.send('krill:folder', enter('ls'), me)).rejects.toMatchObject({ status: 400 })
  await expect(cli.close('krill:folder', undefined, me)).rejects.toMatchObject({ status: 400 })
  const made = await cli.create(q, me)
  expect(made).toEqual({ hostId: 'win', host: 'win', id: 'krill:s1', requestId })
  const again = open()
  await again.send(made.id, enter('ls'), me)
  await again.send(made.id, { enter: false, interrupt: true }, me)
  expect(await again.close(made.id, undefined, me)).toMatchObject({ stopped: true })
  expect(daemon.got.filter((m) => m.type === 'input')).toEqual([
    { type: 'input', id: 's1', data: 'ls\r' },
    { type: 'input', id: 's1', data: '\x03' },
  ])
})

test('a nonlocal caller cannot use another device’s terminal or adopt its creation request', async () => {
  const { cli, me, daemon } = await cliFixture()
  const other = { local: false, everywhere: false, hostId: 'other' }
  await expect(cli.create(q, other)).rejects.toMatchObject({ status: 403 })
  const { id } = await cli.create(q, me)
  await expect(cli.create(q, other)).rejects.toMatchObject({ status: 403 })
  await expect(cli.send(id, enter('ls'), other)).rejects.toMatchObject({ status: 403 })
  await expect(cli.read(id, { limit: 10, screen: true }, other)).rejects.toMatchObject({ status: 403 })
  expect(daemon.got.map((m) => m.type)).toEqual(['create'])
})

test('concurrent requests and retries do not replay a command', async () => {
  const { cli, me, daemon, open } = await cliFixture()
  const request = { ...q, command: 'echo one', title: 'test shell' }
  const [a, b] = await Promise.all([cli.create(request, me), cli.create(request, me)])
  expect(a).toEqual(b)
  expect((await cli.list({ host: 'win' })).terminals.find((t) => t.id === a.id)?.title).toBe('test shell')
  expect(await open().create({ ...request, retry: true }, me)).toEqual(a)
  await expect(cli.create({ ...request, command: 'echo two' }, me)).rejects.toMatchObject({ status: 400 })
  await vi.waitFor(() => expect(daemon.got.map((m) => m.type)).toEqual(['create', 'input']))
})

test('a lost reply or forgotten request cannot create a second shell', async () => {
  const { cli, me, terminals, open } = await cliFixture()
  const create = vi.spyOn(terminals, 'open').mockRejectedValueOnce(new Error('offline'))
  await expect(cli.create(q, me)).rejects.toMatchObject({ status: 504 })
  await expect(open().create({ ...q, retry: true }, me)).rejects.toMatchObject({ status: 504 })
  await expect(open().create({ ...q, retry: true, requestId: 'another' }, me)).rejects.toMatchObject({ status: 404 })
  expect(create).toHaveBeenCalledOnce()
})

test('an agent, a failed check or an ended session blocks typing and closing', async () => {
  const { cli, me, daemon, daemons, terminals } = await cliFixture()
  const { id } = await cli.create(q, me)
  const conn = daemons.get('win')!
  conn.sessions = [session('s1', { agent: { state: 'working', at: 1 } })]
  await expect(cli.send(id, enter('ls'), me)).rejects.toThrow('An agent is running')
  await expect(cli.close(id, undefined, me)).rejects.toThrow('An agent is running')
  conn.sessions = [
    { ...session('s1'), agentInputGuard: true, foreground: { pid: 1, name: 'sh', argv: ['sh'], cwd: '/tmp' } },
  ]
  await expect(cli.send(id, enter('ls'), me)).rejects.toThrow('Could not check')
  await expect(cli.close(id, undefined, me)).rejects.toThrow('Could not check')
  expect((await cli.list({})).terminals.find((t) => t.id === id)).toMatchObject({
    program: 'sh',
    cwd: '/tmp',
    agent: null,
  })
  vi.spyOn(terminals, 'sessions').mockResolvedValueOnce(conn.sessions).mockRejectedValueOnce(new Error('lost'))
  await expect(cli.send(id, { ...enter('ls'), host: 'win' }, me)).rejects.toMatchObject({ status: 502 })
  conn.sessions = [session('s1', { alive: false })]
  await expect(cli.read(id, { limit: 1, screen: true }, me)).rejects.toMatchObject({ status: 404 })
  await expect(cli.close(id, undefined, me)).rejects.toMatchObject({ status: 404 })
  expect(daemon.got.map((m) => m.type)).toEqual(['create'])
})

test('live terminal list and screen reflect the device, with no duplicate command or resize', async () => {
  const { cli, me, daemon } = await cliFixture()
  const { id } = await cli.create(q, me)
  // The daemon sends its new list after the reply to the create.
  await vi.waitFor(async () =>
    expect((await cli.list({ worktree: WT.id })).terminals).toMatchObject([
      { id, made: true, agent: false, worktreeId: WT.id },
    ]),
  )
  expect((await cli.list({ worktree: 'missing' })).terminals).toEqual([])
  expect(await cli.read(id, { limit: 5, screen: true }, me)).toMatchObject({
    lines: ['screen s1'],
    screenUnavailable: false,
  })
  expect(daemon.got.some((m) => m.type === 'resize')).toBe(false)
  await expect(cli.read(id, { limit: 1, screen: true, history: true }, me)).rejects.toMatchObject({ status: 400 })
})

test('a human draft delays a CLI write, and cancellation leaves it untouched', async () => {
  const { terminals, cli, me, daemon } = await cliFixture()
  const { id } = await cli.create(q, me)
  await terminals.input('win', id, 'draft')
  const abort = new AbortController()
  const pending = cli.send(id, enter('blocked'), me, abort.signal)
  await vi.waitFor(() => expect(daemon.got.some((m) => m.type === 'input')).toBe(true))
  abort.abort()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  expect(daemon.got.filter((m) => m.type === 'input')).toEqual([{ type: 'input', id: 's1', data: 'draft' }])
})

test('neither commands, titles nor input appear in the CLI records or logs', async () => {
  const { cli, me, dir, log, terminals } = await cliFixture()
  const { id } = await cli.create({ ...q, command: 'SECRET-COMMAND', title: 'SECRET-TITLE' }, me)
  await cli.send(id, enter('SECRET-INPUT'), me)
  vi.spyOn(terminals, 'input').mockRejectedValueOnce(new Error('SECRET-ERROR'))
  await expect(cli.send(id, enter('SECRET-INPUT'), me)).rejects.toMatchObject({ status: 502 })
  const contents = readdirSync(dir, { withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => readFileSync(join(dir, f.name), 'latin1'))
    .join('')
  expect(contents).toContain(requestId)
  expect(contents + JSON.stringify(log.mock.calls)).not.toContain('SECRET')
})

test('only the most recent 1000 ownership records survive', async () => {
  const { cli, me, store } = await cliFixture()
  store.transaction(() => {
    for (let i = 0; i < 1000; i++) store.cliTerminals.save('old-' + i, { requestId: 'old-' + i }, i)
  })
  await cli.create(q, me)
  const rows = store.cliTerminals.list()
  expect(rows).toHaveLength(1000)
  expect(rows[0]).toMatchObject({ requestId: 'old-1' })
  expect(rows.at(-1)).toMatchObject({ requestId })
})
