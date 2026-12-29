import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi, onTestFinished } from 'vitest'
import { HostsService } from '../src/hosts/hosts-service.js'
import { openStore } from '../src/storage/store.js'
import { serverAdapter } from '../src/orca/adapter.js'
import { LocalSessions } from '../src/agents/local-session.js'

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'pitter-device-'))
  const store = openStore(root)
  const hosts = new HostsService(store, serverAdapter({ orcaEnabled: false }, root), () => {})
  hosts.start()
  const id = hosts.summaries()[0]!.id
  onTestFinished(() => {
    hosts.stop()
    store.close()
    vi.unstubAllEnvs()
    rmSync(root, { recursive: true, force: true })
  })
  return { hosts, id, root, store }
}
test('local resources and usage do not need a connection', async () => {
  const { hosts, id, store, root } = fixture()
  const { machine, conn } = hosts.machineFor(id)
  expect((await machine.resources(conn)).memory.total).toBeGreaterThan(0)
  const onQuota = vi.fn()
  const sessions = (hosts.localSessions = new LocalSessions({
    store,
    onQuota,
    resolve: () => root,
    providers: [
      {
        id: 'codex',
        available: async () => true,
        async run(t) {
          t.connected('provider')
          t.started('turn')
          t.usage({ input: 5, output: 7 })
          t.quota?.([{ kind: 'weekly', usedPercent: 83, resetsAt: Date.now() + 60000 }])
        },
      },
    ],
  }))
  await sessions.create({
    v: 1,
    type: 'agent.create',
    hostId: id,
    worktreeId: 'project',
    agent: 'codex',
    reqId: 'create',
    text: 'private prompt',
    permissionMode: 'ask',
  })
  await vi.waitFor(() => expect(sessions.list(id)[0]?.status).toBe('idle'))
  expect(onQuota).toHaveBeenCalledWith(
    id,
    expect.arrayContaining([expect.objectContaining({ engine: 'codex', status: 'ok' })]),
  )
  const { usage } = hosts.usageFor(id)
  expect(await usage.get(undefined)).toContainEqual(
    expect.objectContaining({ engine: 'codex', windows: [expect.objectContaining({ usedPercent: 83 })] }),
  )
  const query = { op: 'read', range: '7d', scope: 'all', provider: 'codex' } as const
  const data = await usage.history(undefined, query)
  expect(data).toMatchObject({
    report: { snapshot: { summary: { sessions: 1, input: 5, output: 7, total: 12, cost: null, partial: true } } },
  })
  expect(JSON.stringify(data)).not.toContain('private prompt')
  await usage.history(undefined, { op: 'track', provider: 'codex', enabled: false })
  expect(await usage.history(undefined, query)).toMatchObject({ report: { enabled: false } })
})
test.skipIf(process.platform === 'win32')(
  'local dictation streams WAV to a private child and forgets completed input',
  async () => {
    const { hosts, id, root, store } = fixture()
    const model = join(root, 'model.bin')
    writeFileSync(model, 'fixture')
    writeFileSync(
      join(root, 'whisper-cli'),
      '#!' +
        process.execPath +
        '\nconst data=require("fs").readFileSync(0);if(data.toString("ascii",0,4)!=="RIFF"||data.length!==46||data.readUInt32LE(24)!==16000)process.exit(1);console.log("hello")',
      { mode: 0o700 },
    )
    vi.stubEnv('PITTER_WHISPER_MODEL', model)
    vi.stubEnv('PATH', root)
    const { speech, conn } = hosts.speechFor(id)
    const setup = await speech.setup(conn, 'en')
    expect(setup.models[0]?.state).toBe('ready')
    await speech.use(conn, setup.models[0]!.id, 'en')
    const projects = hosts.localProjects(id)!
    const { worktree: worktreeId, id: repoId } = await projects.register(root)
    const terms = [{ term: 'Pitter', heardAs: 'hello' }]
    store.setSetting('localProject.' + repoId, { dictationTerms: terms })
    expect(await speech.manage(conn, { op: 'vocabulary' }, 'en')).toEqual({ terms: [] })
    expect(await speech.manage(conn, { op: 'vocabulary', worktreeId }, 'en')).toEqual({ terms })
    await speech.start(conn, { id, worktreeId })
    await expect(speech.chunk(conn, { id, seq: 1, audio: 'AAA=' })).rejects.toThrow()
    await speech.chunk(conn, { id, seq: 0, audio: 'AAA=' })
    expect(await speech.finish(conn, id)).toEqual({ text: 'Pitter' })
    await expect(speech.finish(conn, id)).rejects.toThrow()
    await speech.start(conn, { id })
    await speech.cancel(conn, id)
    await expect(speech.finish(conn, id)).rejects.toThrow()
  },
)

test('only verified descendants of local terminals can be stopped and changed listeners are refused', async () => {
  const { localMachine } = await import('../src/hosts/local-machine.js')
  const inspect = vi.fn(async () => ({
    listeners: 'p42\ncnode\nn*:8080\np43\ncssh\nn127.0.0.1:9000\n',
    processes:
      '42 20 50 1.0 50 Mon Mar 10 10:30:00 2025 node index.js\n43 1 50 0.1 30 Mon Mar 10 10:30:00 2025 ssh localhost',
    uid: 50,
  }))
  const signal = vi.fn()
  const machine = localMachine(
    async () => [{ pid: 20, alive: true, worktreeId: 'p', cwd: '/tmp/project' }],
    inspect,
    signal,
  )
  const result = await machine.ports(undefined)
  expect(result.ports).toMatchObject([
    { port: 8080, owner: { worktreeId: 'p' } },
    { port: 9000, kind: 'external' },
  ])
  expect(await machine.stopPort(undefined, { port: 9000, pid: 43 })).toMatchObject({ state: 'refused' })
  inspect.mockResolvedValueOnce({
    ...(await inspect()),
    processes: '42 20 50 1.0 50 Mon Mar 10 10:30:00 2025 node other.js',
  })
  expect(await machine.stopPort(undefined, { port: 8080, pid: 42 })).toMatchObject({ state: 'refused' })
  expect(signal).not.toHaveBeenCalled()
  await machine.ports(undefined)
  signal.mockImplementationOnce(() => inspect.mockResolvedValue({ listeners: '', processes: '', uid: 50 }))
  expect(await machine.stopPort(undefined, { port: 8080, pid: 42 })).toMatchObject({ state: 'stopped' })
  expect(signal).toHaveBeenCalledExactlyOnceWith(42, 'SIGTERM')
})

test('missing speech dependencies and expired quota readings stay unavailable', async () => {
  const { hosts, id, store } = fixture()
  vi.stubEnv('PITTER_WHISPER_MODEL', '')
  const { speech, usage } = hosts.speechFor(id)
  expect(await speech.setup(undefined, 'en')).toMatchObject({ enabled: false, models: [] })
  await expect(speech.start(undefined, { id })).rejects.toThrow()
  store.setSetting('local-quota.antigravity', {
    engine: 'antigravity',
    status: 'ok',
    updatedAt: Date.now() - 10000,
    windows: [{ kind: 'session', usedPercent: 100, resetsAt: Date.now() - 1 }],
  })
  expect(await usage.get(undefined)).toContainEqual({ engine: 'antigravity', status: 'unavailable', windows: [] })
})

test('older profiles retain usage across restart without rereading message content', async () => {
  const { hosts, id, store } = fixture()
  const prefix = 'local-chat.session.first'
  store.setSetting('local-chat.sessions', ['first'])
  store.setSetting(prefix, { summary: { agent: 'claude', updatedAt: Date.now() }, cwd: '/tmp/example', count: 1 })
  store.setSetting(prefix + '.item.1', { id: 'one', kind: 'user', observedAt: Date.now(), text: 'private' })
  store.setSetting(prefix + '.usage.one', { input: 42, output: 7 })
  const query = { op: 'read', range: '30d', scope: 'all', provider: 'claude' } as const
  const read = () => hosts.usageFor(id).usage.history(undefined, query)
  expect(await read()).toMatchObject({ report: { snapshot: { summary: { total: 49 } } } })
  hosts.stop()
  hosts.start()
  const spy = vi.spyOn(store, 'getSetting')
  expect(await read()).toMatchObject({ report: { snapshot: { summary: { total: 49 } } } })
  expect(spy.mock.calls.some(([key]) => key.includes('.item.'))).toBe(false)
})
