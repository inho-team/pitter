import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCliRoutes, type CliServices } from '../src/cli/cli-access.js'
import { expect, test } from 'vitest'
import { agent, at, down, failure, from, repo, rig, wt } from './cli-fixture.js'

test('the device list holds neither addresses nor the raw reason for a disconnect', async () => {
  const t = await rig([
    { name: 'mac', local: true },
    { name: 'mini', state: down },
  ])
  expect(t.lookup.hosts(t.lookup.local())).toEqual([
    { id: t.ids[0], name: 'mac', isLocal: true, state: 'connected' },
    { id: t.ids[1], name: 'mini', isLocal: false, state: 'disconnected' },
  ])
})

test('merges the sessions of all devices, those that need a person first', async () => {
  const t = await rig([
    {
      name: 'mac',
      agents: [
        agent({ sessionId: 'idle', status: 'idle', updatedAt: 9 }),
        agent({ sessionId: 'old', updatedAt: 1 }),
        agent({ sessionId: 'new', updatedAt: 3 }),
      ],
    },
    { name: 'mini', agents: [agent({ sessionId: 'waiting', status: 'attention', updatedAt: 2 })] },
  ])
  const r = await t.lookup.sessions({})
  expect(r.hosts).toEqual([
    { id: t.ids[0], name: 'mac' },
    { id: t.ids[1], name: 'mini' },
  ])
  expect(r.sessions.map((s) => [s.host, s.id])).toEqual([
    ['mini', 'waiting'],
    ['mac', 'new'],
    ['mac', 'old'],
    ['mac', 'idle'],
  ])
  expect(r.sessions[1]).toEqual({
    hostId: t.ids[0],
    host: 'mac',
    id: 'new',
    kind: 'chat',
    agent: 'claude',
    status: 'working',
    repo: 'krill',
    workspace: 'krill',
    worktreeId: 'r1::/p/krill',
    title: 'Title',
    updatedAt: 3,
  })
  expect((await t.lookup.sessions({ status: 'idle' })).sessions.map((s) => s.id)).toEqual(['idle'])
  expect((await t.lookup.sessions({ worktree: 'r1::/other' })).sessions).toEqual([])
})

test('tells which devices could not be read and why, and gives the rest', async () => {
  const t = await rig(
    [
      { name: 'mac', agents: [agent()], truncated: true },
      { name: 'down', state: down },
      { name: 'joining', state: 'connecting' },
      { name: 'silent' },
      { name: 'odd' },
    ],
    50,
  )
  const read = t.hosts.openAgents.bind(t.hosts)
  t.hosts.openAgents = async (id) => {
    if (id === t.ids[3]) return new Promise<never>(() => undefined)
    if (id === t.ids[4]) throw new Error('connect ws://secret-address/6')
    return read(id)
  }
  const r = await t.lookup.sessions({})
  expect(r.sessions).toHaveLength(1)
  expect(r.hosts.map((h) => [h.name, h.error ?? h.truncated])).toEqual([
    ['mac', true],
    ['down', 'Disconnected.'],
    ['joining', 'Still connecting.'],
    ['silent', 'Did not answer within 0.05 seconds.'],
    ['odd', 'Could not be read.'],
  ])
  expect(JSON.stringify(r) + t.logs.filter((l) => l.startsWith('lookup failed')).join()).not.toContain('secret-address')
})

test('fails when no device, or the given device, could be read', async () => {
  const t = await rig([{ name: 'mac' }, { name: 'mini', state: down }])
  expect(await failure(t.lookup.sessions({ host: 'mini' }))).toEqual({ status: 502, message: 'mini: Disconnected.' })
  expect(await failure(t.lookup.worktrees({ host: t.ids[1]! }))).toMatchObject({ status: 502 })
  const all = await rig([
    { name: 'a', state: down },
    { name: 'b', state: 'connecting' },
  ])
  expect(await failure(all.lookup.sessions({}))).toEqual({
    status: 502,
    message: 'a: Disconnected. / b: Still connecting.',
  })
})

test('says so when no devices are registered', async () => {
  const t = await rig([])
  expect(t.lookup.hosts(t.lookup.local())).toEqual([])
  const none = { status: 404, message: 'No devices are registered. Connect a device in Pitter first.' }
  expect(await failure(t.lookup.sessions({}))).toEqual(none)
  expect(await failure(t.lookup.worktrees({}))).toEqual(none)
})

test('a device is chosen by ID or name, and the ID is required when names are the same', async () => {
  const t = await rig([
    { name: 'mac', agents: [agent()] },
    { name: 'twin' },
    { name: 'twin', agents: [agent({ sessionId: 's3' })] },
  ])
  expect((await t.lookup.sessions({ host: 'mac' })).hosts).toEqual([{ id: t.ids[0], name: 'mac' }])
  expect((await t.lookup.sessions({ host: t.ids[2]! })).sessions.map((s) => s.id)).toEqual(['s3'])
  const dup = await failure(t.lookup.sessions({ host: 'twin' }))
  expect(dup.status).toBe(400)
  expect(dup.message).toContain(t.ids[1])
  expect(dup.message).toContain(t.ids[2])
  expect((await failure(t.lookup.sessions({ host: 'nope' }))).status).toBe(404)
})

test('the worktree list filters by repository', async () => {
  const t = await rig([
    {
      name: 'mac',
      repos: [repo(), repo({ id: 'r2', name: 'docs' })],
      worktrees: [
        wt('/w/feat', { branch: 'feat/x', displayName: 'feat/x' }),
        wt('/p/krill', { isMain: true, displayName: 'Main' }),
        wt('/p/docs', { id: 'r2::/p/docs', repoId: 'r2' }),
      ],
    },
  ])
  const all = (await t.lookup.worktrees({})).worktrees
  expect(all.map((w) => w.path)).toEqual(['/p/krill', '/w/feat', '/p/docs'])
  expect(all[0]).toEqual({
    hostId: t.ids[0],
    host: 'mac',
    id: 'r1::/p/krill',
    repo: 'krill',
    name: 'Main',
    branch: 'main',
    path: '/p/krill',
    isMain: true,
  })
  expect(all[1]!.name).toBe('feat/x')
  for (const r of ['docs', 'r2'])
    expect((await t.lookup.worktrees({ repo: r })).worktrees.map((w) => w.path)).toEqual(['/p/docs'])
})

test('finds the deepest worktree that contains the current folder', async () => {
  const t = await rig([
    { name: 'mini', worktrees: [wt('/p/krill/src/deep')] },
    {
      name: 'mac',
      local: true,
      repos: [repo(), repo({ id: 'r3', name: 'old' })],
      worktrees: [
        wt('/p/krill'),
        wt('/p/krill/nested'),
        wt('/p/..odd'),
        wt('/p/old', { id: 'r3::/p/old', repoId: 'r3' }),
        wt('/p/same', { id: 'a' }),
        wt('/p/same', { id: 'b' }),
      ],
    },
  ])
  const find = async (p: string) => (await t.lookup.current(at(p), t.lookup.local())).path
  expect(await find('/p/krill')).toBe('/p/krill')
  expect(await find('/p/krill/src/deep')).toBe('/p/krill')
  expect(await find('/p/krill/nested/a')).toBe('/p/krill/nested')
  expect(await find('/p/old/x')).toBe('/p/old')
  expect(await find('/p/..odd/x')).toBe('/p/..odd')
  for (const p of ['/p/krill-old', '/p', '/'])
    expect(await failure(t.lookup.current(at(p), t.lookup.local()))).toEqual({
      status: 404,
      message: 'Open the current folder in Pitter and try again.',
    })
  expect(await failure(t.lookup.current(at('/p/same'), t.lookup.local()))).toEqual({
    status: 400,
    message: 'Several worktrees share the same folder: a, b',
  })
})

test('finds the current worktree through a path with links too', async () => {
  const real = realpathSync(mkdtempSync(join(tmpdir(), 'krill-real-')))
  mkdirSync(join(real, 'repo/src'), { recursive: true })
  symlinkSync(join(real, 'repo'), join(real, 'link'))
  const byLink = await rig([{ name: 'mac', local: true, worktrees: [wt(join(real, 'link'))] }])
  expect((await byLink.lookup.current(at(join(real, 'repo/src')), byLink.lookup.local())).path).toBe(join(real, 'link'))
  const byReal = await rig([{ name: 'mac', local: true, worktrees: [wt(join(real, 'repo'))] }])
  expect(
    (await byReal.lookup.current(at(join(real, 'link/src'), { real: join(real, 'repo/src') }), byReal.lookup.local()))
      .path,
  ).toBe(join(real, 'repo'))
})

test('does not answer the outer worktree for a linked worktree that is not in the list', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'krill-hidden-')))
  const dir = (p: string, git?: string) => {
    mkdirSync(join(root, p, 'src'), { recursive: true })
    if (git) writeFileSync(join(root, p, '.git'), `gitdir: ${git}\n`)
    return join(root, p)
  }
  const scratch = dir('.claude/worktrees/a', join(root, '.git/worktrees/a'))
  const sub = dir('vendor/lib', '../../.git/modules/lib')
  mkdirSync(join(dir('clone'), '.git'))
  const t = await rig([{ name: 'mac', local: true, worktrees: [wt(root)] }])
  expect(await failure(t.lookup.current(at(join(scratch, 'src'), { linked: scratch }), t.lookup.local()))).toEqual({
    status: 404,
    message: `Open this folder in Pitter and try again: ${scratch}`,
  })
  // A submodule or another repository kept inside belongs to the outer worktree.
  expect((await t.lookup.current(at(join(sub, 'src')), t.lookup.local())).path).toBe(root)
  expect((await t.lookup.current(at(join(root, 'clone/src')), t.lookup.local())).path).toBe(root)
  const listed = await rig([{ name: 'mac', local: true, worktrees: [wt(root), wt(scratch)] }])
  expect((await listed.lookup.current(at(join(scratch, 'src'), { linked: scratch }), listed.lookup.local())).path).toBe(
    scratch,
  )
})

test('does not claim that the folder is unmanaged when the list was cut', async () => {
  const t = await rig([{ name: 'mac', local: true, truncated: true }])
  expect((await t.lookup.current(at('/p/krill'), t.lookup.local())).path).toBe('/p/krill')
  expect(await failure(t.lookup.current(at('/elsewhere'), t.lookup.local()))).toEqual({
    status: 502,
    message: 'mac: the worktree list is long and only part of it was read. The current worktree cannot be determined.',
  })
})

test('finds my session by its first ID from before /clear, and says unknown when it does not know', async () => {
  const agents = [agent({ sessionId: 'first' }), agent({ sessionId: 'other' })]
  const unknown = () => Promise.reject(new Error('unknown'))
  const cleared = await rig([{ name: 'mac', local: true, agents, root: async (id) => (id === 'now' ? 'first' : id) }])
  expect((await cleared.lookup.sessions({ me: 'now' }, cleared.lookup.local())).self).toBe('first')
  expect((await cleared.lookup.session('other', undefined, 'now', cleared.lookup.local())).self).toBe('first')
  expect((await cleared.lookup.sessions({})).self).toBeNull()
  const failing = await rig([{ name: 'mac', local: true, agents, root: unknown }])
  expect((await failing.lookup.sessions({ me: 'now' }, failing.lookup.local())).self).toBeNull()
  // Even when it cannot ask, the same ID in the list means it is me.
  expect((await failing.lookup.sessions({ me: 'other' }, failing.lookup.local())).self).toBe('other')
  const remote = await rig([{ name: 'mini', agents }])
  expect((await remote.lookup.sessions({ me: 'now' }, remote.lookup.local())).self).toBeNull()
})

test('an empty worktree ID does not mean all', async () => {
  const t = await rig([{ name: 'mac', agents: [agent()] }])
  expect((await t.lookup.sessions({ worktree: '' })).sessions).toEqual([])
})

test('a call from another device sees only that device as this computer', async () => {
  const same = [wt('/p/krill', { id: 'x' })]
  const t = await rig([
    { name: 'mac', local: true, worktrees: same, agents: [agent()] },
    {
      name: 'mini',
      worktrees: [wt('/p/krill', { id: 'y' }), wt('C:\\Work\\A', { id: 'w' })],
      agents: [agent({ sessionId: 'first' })],
      root: async () => 'first',
    },
    { name: 'off', state: down },
  ])
  const mini = from(t.ids[1]!)
  expect(t.lookup.hosts(mini).map((h) => h.isLocal)).toEqual([false, true, false])
  expect((await t.lookup.current(at('/p/krill/src'), mini)).id).toBe('y')
  expect((await t.lookup.current(at('/p/krill/src'), t.lookup.local())).id).toBe('x')
  expect((await t.lookup.current(at('c:/work/a/src'), mini)).id).toBe('w')
  expect((await t.lookup.sessions({ me: 'now' }, mini)).self).toBe('first')
  // A hidden worktree is recognized from a listed path that goes through a link too.
  const hidden = { real: '/private/p/krill/.x/t/src', linked: '/private/p/krill/.x/t' }
  expect((await failure(t.lookup.current(at('/p/krill/.x/t/src', hidden), mini))).message).toContain('Open this folder')
  expect(await failure(t.lookup.current(at('/p/krill'), from(t.ids[2]!)))).toMatchObject({ status: 502 })
  expect(await failure(t.lookup.current(at('/p/krill'), from('gone')))).toMatchObject({ status: 404 })
})

test('the current place is unknown when this computer is not connected', async () => {
  const none = await rig([{ name: 'mini' }])
  expect(await failure(none.lookup.current(at('/p/krill'), none.lookup.local()))).toEqual({
    status: 404,
    message: 'Open Pitter on this computer and try again.',
  })
  const off = await rig([{ name: 'mac', local: true, state: down }])
  expect(await failure(off.lookup.current(at('/p/krill'), off.lookup.local()))).toEqual({
    status: 502,
    message: 'mac: Disconnected.',
  })
})

test('a single session includes the last answer', async () => {
  const t = await rig([
    { name: 'mac', agents: [agent(), agent({ worktreeId: 'r1::/w/2' })] },
    { name: 'mini', state: down },
  ])
  const r = await t.lookup.session('s1')
  expect(r.sessions.map((s) => [s.worktreeId, s.lastMessage])).toEqual([
    ['r1::/p/krill', 'secret answer'],
    ['r1::/w/2', 'secret answer'],
  ])
  expect(await failure(t.lookup.session('none'))).toEqual({
    status: 404,
    message: 'No such session: none. Devices not read: mini',
  })
  expect(await failure(t.lookup.session('none', 'mac'))).toEqual({ status: 404, message: 'No such session: none' })
})

test('looks up through the command route and checks the token and the input', async () => {
  const { lookup, ids } = await rig([{ name: 'mac', agents: [agent({ sessionId: 's/1' })] }])
  const id = ids[0]!
  const app = createCliRoutes({ lookup, sessions: { marks: () => [] } } as unknown as CliServices, (token) =>
    token === 'allowed' ? lookup.local() : undefined,
  )
  const get = async (path: string, auth = 'allowed') => {
    const r = await app.request(path, { headers: { authorization: 'Bearer ' + auth } })
    return { status: r.status, body: (await r.json()) as Record<string, unknown> }
  }
  const hosts = [{ id, name: 'mac' }]
  expect((await get('/hosts')).body).toMatchObject({ hosts: [{ id, name: 'mac', state: 'connected' }] })
  expect((await get(`/worktrees?host=${id}&repo=krill`)).body).toMatchObject({
    hosts,
    worktrees: [{ path: '/p/krill' }],
  })
  const list = (await get('/sessions?status=working&me=s%2F1')).body
  expect(list).toMatchObject({ hosts, sessions: [{ id: 's/1' }], self: 's/1' })
  expect(JSON.stringify(list)).not.toContain('secret answer')
  expect((await get('/sessions/s%2F1?host=mac')).body).toMatchObject({
    hosts,
    sessions: [{ id: 's/1', lastMessage: 'secret answer' }],
  })
  // The registered device is not this computer.
  expect(await get('/worktrees/current?cwd=%2Fp%2Fkrill&real=%2Fp%2Fkrill')).toMatchObject({
    status: 404,
    body: { code: 'not_found', message: 'Open Pitter on this computer and try again.' },
  })
  for (const bad of [
    '/sessions?status=done',
    '/worktrees/current',
    '/worktrees/current?cwd=src&real=src',
    '/worktrees/current?cwd=%2Fp',
  ])
    expect(await get(bad), bad).toMatchObject({ status: 400, body: { code: 'bad_request' } })
  for (const path of ['/hosts', '/worktrees', '/worktrees/current?cwd=%2Fp&real=%2Fp', '/sessions', '/sessions/x'])
    expect((await get(path, 'wrong')).status, path).toBe(401)
})
