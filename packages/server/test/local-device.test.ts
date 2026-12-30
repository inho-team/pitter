import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi, onTestFinished } from 'vitest'
import { randomUUID } from 'node:crypto'
import { Hono } from 'hono'
import { LocalProjects } from '../src/projects/local-projects.js'
import { devicePorts } from '../src/hosts/device-ports.js'
import { mountDaemonRoutes } from '../src/hosts/daemon-routes.js'
import { DaemonLinks } from '../src/hosts/daemon-links.js'
import { mountSpeechRoutes } from '../src/agents/speech-routes.js'
import { HostNotFound } from '../src/shared/errors.js'
import { openStore } from '../src/storage/store.js'
import { LocalSessions } from '../src/agents/local-session.js'

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'pitter-device-'))
  const store = openStore(root)
  const projects = new LocalProjects(store, () => {})
  const ports = () => devicePorts(store, projects, async () => [])
  const device = ports()
  const id = randomUUID()
  onTestFinished(() => {
    device.speech.dispose()
    store.close()
    vi.unstubAllEnvs()
    rmSync(root, { recursive: true, force: true })
  })
  return { device, projects, ports, id, root, store }
}
test('local resources and usage do not need a connection', async () => {
  const { device, id, store, root } = fixture()
  const { machine, usage } = device
  expect((await machine.resources()).memory.total).toBeGreaterThan(0)
  const onQuota = vi.fn()
  const sessions = new LocalSessions({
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
  })
  onTestFinished(() => sessions.dispose())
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
  expect(await usage.get()).toContainEqual(
    expect.objectContaining({ engine: 'codex', windows: [expect.objectContaining({ usedPercent: 83 })] }),
  )
  const query = { op: 'read', range: '7d', scope: 'all', provider: 'codex' } as const
  const data = await usage.history(query)
  expect(data).toMatchObject({
    report: { snapshot: { summary: { sessions: 1, input: 5, output: 7, total: 12, cost: null, partial: true } } },
  })
  expect(JSON.stringify(data)).not.toContain('private prompt')
  await usage.history({ op: 'track', provider: 'codex', enabled: false })
  expect(await usage.history(query)).toMatchObject({ report: { enabled: false } })
})
test.skipIf(process.platform === 'win32')(
  'local dictation streams WAV to a private child and forgets completed input',
  async () => {
    const { device, projects, id, root, store } = fixture()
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
    const { speech } = device
    const setup = await speech.setup()
    expect(setup.models[0]?.state).toBe('ready')
    await speech.use(setup.models[0]!.id)
    const { worktree: worktreeId, id: repoId } = await projects.register(root)
    const terms = [{ term: 'Pitter', heardAs: 'hello' }]
    store.setSetting('localProject.' + repoId, { dictationTerms: terms })
    expect(await speech.manage({ op: 'vocabulary' })).toEqual({ terms: [] })
    expect(await speech.manage({ op: 'vocabulary', worktreeId })).toEqual({ terms })
    const app = new Hono()
    mountSpeechRoutes(app, {
      speechFor: (host) => {
        if (host !== id) throw new HostNotFound(host)
        return device
      },
    })
    const path = '/api/v1/hosts/' + id + '/speech'
    const request = (op: string, body: object) =>
      app.request(path + '/' + op, { method: 'POST', body: JSON.stringify(body) })
    expect((await app.request('/api/v1/hosts/unknown/speech')).status).toBe(404)
    expect((await app.request(path)).headers.get('cache-control')).toBe('no-store')
    expect((await request('start', { id, worktreeId })).status).toBe(200)
    expect((await request('chunk', { id, seq: -1, audio: 'AAA=' })).status).toBe(400)
    await expect(speech.chunk({ id, seq: 1, audio: 'AAA=' })).rejects.toThrow()
    expect((await request('chunk', { id, seq: 0, audio: 'AAA=' })).status).toBe(200)
    expect(await (await request('finish', { id })).json()).toEqual({ text: 'Pitter' })
    await expect(speech.finish(id)).rejects.toThrow()
    await speech.start({ id })
    await speech.cancel(id)
    await expect(speech.finish(id)).rejects.toThrow()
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
  const result = await machine.ports()
  expect(result.ports).toMatchObject([
    { port: 8080, owner: { worktreeId: 'p' } },
    { port: 9000, kind: 'external' },
  ])
  expect(await machine.stopPort({ port: 9000, pid: 43 })).toMatchObject({ state: 'refused' })
  inspect.mockResolvedValueOnce({
    ...(await inspect()),
    processes: '42 20 50 1.0 50 Mon Mar 10 10:30:00 2025 node other.js',
  })
  expect(await machine.stopPort({ port: 8080, pid: 42 })).toMatchObject({ state: 'refused' })
  expect(signal).not.toHaveBeenCalled()
  await machine.ports()
  signal.mockImplementationOnce(() => inspect.mockResolvedValue({ listeners: '', processes: '', uid: 50 }))
  expect(await machine.stopPort({ port: 8080, pid: 42 })).toMatchObject({ state: 'stopped' })
  expect(signal).toHaveBeenCalledExactlyOnceWith(42, 'SIGTERM')
})

test('missing speech dependencies and expired quota readings stay unavailable', async () => {
  const { device, id, store } = fixture()
  vi.stubEnv('PITTER_WHISPER_MODEL', '')
  const { speech, usage } = device
  expect(await speech.setup()).toMatchObject({ enabled: false, models: [] })
  await expect(speech.start({ id })).rejects.toThrow()
  store.setSetting('local-quota.antigravity', {
    engine: 'antigravity',
    status: 'ok',
    updatedAt: Date.now() - 10000,
    windows: [{ kind: 'session', usedPercent: 100, resetsAt: Date.now() - 1 }],
  })
  expect(await usage.get()).toContainEqual({ engine: 'antigravity', status: 'unavailable', windows: [] })
})

test('older profiles retain usage across restart without rereading message content', async () => {
  const { ports, store } = fixture()
  const prefix = 'local-chat.session.first'
  store.setSetting('local-chat.sessions', ['first'])
  store.setSetting(prefix, { summary: { agent: 'claude', updatedAt: Date.now() }, cwd: '/tmp/example', count: 1 })
  store.setSetting(prefix + '.item.1', { id: 'one', kind: 'user', observedAt: Date.now(), text: 'private' })
  store.setSetting(prefix + '.usage.one', { input: 42, output: 7 })
  const query = { op: 'read', range: '30d', scope: 'all', provider: 'claude' } as const
  const read = () => ports().usage.history(query)
  expect(await read()).toMatchObject({ report: { snapshot: { summary: { total: 49 } } } })
  const spy = vi.spyOn(store, 'getSetting')
  expect(await read()).toMatchObject({ report: { snapshot: { summary: { total: 49 } } } })
  expect(spy.mock.calls.some(([key]) => key.includes('.item.'))).toBe(false)
})

test('workspace sizes include only registered folders on this device', async () => {
  const { store, root, projects, id } = fixture()
  const folder = join(root, 'sample')
  mkdirSync(folder)
  writeFileSync(join(folder, 'data.bin'), Buffer.alloc(16384, 1))
  writeFileSync(join(root, 'private.txt'), 'private')
  await projects.register(folder)
  const app = new Hono()
  mountDaemonRoutes(
    app,
    {
      localProjects: (host) => (host === id ? projects : undefined),
      requireHost: (host) => {
        if (host !== id) throw new HostNotFound(host)
      },
    },
    new DaemonLinks(store, () => {}),
  )
  const sizes = (host: string) => app.request('/api/v1/hosts/' + host + '/workspace-sizes', { method: 'POST' })
  expect((await sizes('other')).status).toBe(404)
  const response = await sizes(id)
  const data = (await response.json()) as { name: string; bytes: number }[]
  expect(data).toEqual([{ name: 'sample', bytes: expect.any(Number) }])
  expect(data[0]!.bytes).toBeGreaterThan(0)
})
