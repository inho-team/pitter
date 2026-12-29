import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { providerEnvironment, type ProviderTurn } from '../src/agents/local-provider.js'
import { LocalSessions } from '../src/agents/local-session.js'
import { providerAccounts } from '../src/hosts/local-provider-accounts.js'
import { type ManagedEngine, type ProfileHome } from '../src/hosts/local-profile-files.js'
import { QuotaReached, recordQuota } from '../src/hosts/local-quota.js'
import { openStore } from '../src/storage/store.js'

const first = { id: 'private-1', label: 'Studio' }
const second = { id: 'private-2', label: 'Notebook' }
const create = { v: 1, type: 'agent.create', hostId: 'host', worktreeId: 'work', text: 'hello' } as const
const send = (sessionId: string) => ({ v: 1, type: 'agent.send', hostId: 'host', sessionId, text: 'continue' }) as const
function rig(engine: ManagedEngine = 'codex') {
  const dataDir = realpathSync.native(mkdtempSync(join(tmpdir(), 'profiles-')))
  const folder = join(dataDir, 'provider-profiles')
  const path = (name: string) => join(folder, engine, name)
  const file = join(folder, engine + '.json')
  const configure = (profiles: unknown = [first, second]) => writeFileSync(file, JSON.stringify({ profiles }))
  const home = engine === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR'
  vi.stubEnv(home, 'inherited-default')
  const homes: (string | undefined)[] = []
  const probes: (string | undefined)[] = []
  const provider = {
    id: engine,
    readQuota: vi.fn(async (_home?: ProfileHome): Promise<import('@pitter/protocol').UsageWindow[]> => []),
    available: vi.fn(async (profile?: ProfileHome) => {
      probes.push(providerEnvironment(undefined, profile)[home])
      return true
    }),
    models: vi.fn(async (profile?: ProfileHome) => [
      { id: 'm', label: providerEnvironment(undefined, profile)[home]!, efforts: [], isDefault: true },
    ]),
    run: vi.fn(async (turn: ProviderTurn) => {
      homes.push(providerEnvironment(turn)[home])
      turn.connected(turn.providerId ?? turn.sessionId)
      turn.started('turn')
    }),
  }
  let store = openStore(dataDir)
  const start = () =>
    new LocalSessions({
      store,
      dataDir,
      providers: [provider],
      providerBusy: async () => false,
      resolve: () => dataDir,
    })
  let owner = start()
  onTestFinished(() => {
    owner.dispose()
    store.close()
    vi.unstubAllEnvs()
    rmSync(dataDir, { recursive: true, force: true })
  })
  function accounts() {
    return providerAccounts(store, [engine]).items
  }
  function change(index: number, action: 'up' | 'pause' | 'resume') {
    const { id, version } = accounts()[index]!
    return providerAccounts(
      store,
      [engine],
      action === 'up'
        ? { kind: 'moveProvider', id, version, direction: 'up' }
        : { kind: 'pauseProvider', id, version, paused: action === 'pause' },
    )
  }
  function prepare() {
    for (const item of [first, second]) mkdirSync(path(item.id), { recursive: true })
    configure()
  }
  return {
    provider,
    homes,
    probes,
    accounts,
    change,
    prepare,
    configure,
    path,
    file,
    folder,
    get store() {
      return store
    },
    get owner() {
      return owner
    },
    create: (reqId: string) => owner.create({ ...create, agent: engine, reqId }),
    restart() {
      owner.dispose()
      store.close()
      store = openStore(dataDir)
      owner = start()
    },
  }
}

test.each(['codex', 'claude'] as const)('%s uses the first allowed profile for new chats only', async (engine) => {
  const r = rig(engine)
  const original = await r.create('before')
  expect(r.homes).toEqual(['inherited-default'])
  r.prepare()
  expect(await r.owner.available()).toEqual([engine])
  expect(r.accounts().map((x) => x.name)).toEqual(['Studio', 'Notebook'])
  expect(JSON.stringify(r.accounts())).not.toContain('private-')
  const a = await r.create('a')
  r.change(1, 'up')
  const b = await r.create('b')
  r.change(0, 'pause')
  await r.create('c')
  expect(await r.owner.models(engine)).toMatchObject([{ label: r.path(first.id) }])
  r.restart()
  expect(await r.create('a')).toBe(a)
  await r.owner.send(send(b))
  await r.owner.send(send(original))
  expect(r.homes).toEqual([
    'inherited-default',
    r.path(first.id),
    r.path(second.id),
    r.path(first.id),
    r.path(second.id),
    'inherited-default',
  ])
  expect(r.probes.slice(-2)).toEqual([r.path(second.id), 'inherited-default'])
  expect(JSON.stringify(r.owner.list('host'))).not.toContain('private-')
  r.change(1, 'pause')
  await expect(r.create('paused')).rejects.toThrow(/profile/)
  await r.owner.send(send(a))
  expect(r.homes.at(-1)).toBe(r.path(first.id))
  r.change(0, 'resume')
  await r.create('resumed')
  expect(r.homes.at(-1)).toBe(r.path(second.id))
})

test('a reserved automation chat stays pinned before its first message and after restart', async () => {
  const r = rig()
  r.prepare()
  const chat = { hostId: 'host', sessionId: 'job', worktreeId: 'work', agent: 'codex' }
  await r.owner.ensureAutomation(chat)
  r.change(1, 'up')
  r.restart()
  await r.owner.ensureAutomation(chat)
  await r.owner.submitAutomation({ ...chat, text: 'go', requestId: 'unique' })
  expect(r.homes).toEqual([r.path(first.id)])
})

test('a removed registration or replaced directory cannot resume as a different account', async () => {
  const r = rig()
  r.prepare()
  const session = await r.create('new')
  r.configure([second])
  await expect(r.owner.send(send(session))).rejects.toThrow(/profile/)
  r.configure()
  renameSync(r.path(first.id), r.path('saved'))
  await expect(r.owner.send(send(session))).rejects.toThrow(/profile/)
  mkdirSync(r.path(first.id))
  r.restart()
  await expect(r.owner.send(send(session))).rejects.toThrow(/profile/)
  rmSync(r.file)
  await expect(r.create('missing')).rejects.toThrow(/profile/)
  r.configure([])
  await r.create('default')
  expect(r.homes).toEqual([r.path(first.id), 'inherited-default'])
})

test.each(['../outside', '..', '/outside', 'x\\other', 'default', 'NUL'])(
  'rejects unsafe profile ID %s before a probe',
  async (id) => {
    const r = rig()
    r.prepare()
    r.configure([{ id }])
    await expect(r.create('new')).rejects.toThrow(/profile/)
    expect(r.provider.available).not.toHaveBeenCalled()
  },
)

test.each(['root', 'engine', 'profile', 'file'])('rejects a symlink in the %s path', async (part) => {
  const r = rig()
  r.prepare()
  const target =
    part === 'root'
      ? r.folder
      : part === 'engine'
        ? join(r.folder, 'codex')
        : part === 'profile'
          ? r.path(first.id)
          : r.file
  renameSync(target, target + '-real')
  symlinkSync(target + '-real', target, part === 'file' ? 'file' : 'junction')
  await expect(r.create('new')).rejects.toThrow(/profile/)
  expect(r.provider.run).not.toHaveBeenCalled()
})

test('a change in selection during a probe cancels the request without retrying', async () => {
  const r = rig()
  r.prepare()
  r.provider.available.mockImplementationOnce(async () => {
    r.change(1, 'up')
    return true
  })
  await expect(r.create('race')).rejects.toThrow(/profile/)
  expect(r.provider.run).not.toHaveBeenCalled()
  expect(r.owner.list('host')).toEqual([])
})

test('a quota or uncertain turn never dispatches to a second profile', async () => {
  const r = rig()
  r.prepare()
  r.provider.run.mockImplementationOnce(async (t) => {
    t.connected(t.sessionId)
    t.started('limited')
    throw new QuotaReached()
  })
  const id = await r.create('quota')
  expect(r.owner.snapshot('host', id).items).toContainEqual(
    expect.objectContaining({ kind: 'status', text: expect.stringContaining('usage limit') }),
  )
  expect(await r.create('quota')).toBe(id)
  expect(r.provider.run).toHaveBeenCalledOnce()
  r.provider.run.mockImplementationOnce(async (t) => {
    t.connected(t.sessionId)
    throw new Error('connection lost')
  })
  const uncertain = await r.create('uncertain')
  r.change(1, 'up')
  await expect(r.owner.send(send(uncertain))).rejects.toThrow(/interrupted/)
  expect(r.provider.run).toHaveBeenCalledTimes(2)
})

test('an in-flight reply and its queued follow-up never switch profiles after a pause', async () => {
  const r = rig()
  r.prepare()
  const gate = Promise.withResolvers<void>()
  r.provider.run.mockImplementationOnce(async (t) => {
    t.connected(t.sessionId)
    t.started('first')
    await gate.promise
  })
  const id = await r.create('first')
  await r.owner.send(send(id))
  r.change(0, 'pause')
  expect(r.provider.run).toHaveBeenCalledOnce()
  gate.resolve()
  await vi.waitFor(() => expect(r.homes).toEqual([r.path(first.id)]))
  expect(r.provider.run).toHaveBeenCalledTimes(2)
  await r.owner.setOption({ ...send(id), type: 'agent.setOption', key: 'model', value: 'm' })
  expect(r.provider.models.mock.calls.at(-1)?.[0]?.().path).toBe(r.path(first.id))
})

test('a directory swap after the last availability check is rejected before spawning the CLI', async () => {
  const r = rig()
  r.prepare()
  r.provider.run.mockImplementationOnce(async (turn) => {
    renameSync(r.path(first.id), r.path('saved'))
    mkdirSync(r.path(first.id))
    providerEnvironment(turn)
    throw new Error('unexpected launch')
  })
  const id = await r.create('one')
  const profile = r.provider.run.mock.calls[0]![0].profile
  expect(() => profile?.()).toThrow(/profile/)
  expect(r.owner.snapshot('host', id).items.at(-1)).toMatchObject({ kind: 'turn', label: 'failed' })
  expect(r.provider.run).toHaveBeenCalledOnce()
})

test('malformed, ambiguous and oversized opt-ins do not fall back to a default account', async () => {
  const r = rig()
  r.prepare()
  for (const rows of [
    [first, { ...first, id: first.id.toUpperCase() }],
    [{ ...first, path: '/another' }],
    Array(33).fill(first),
  ]) {
    r.configure(rows)
    await expect(r.create('one')).rejects.toThrow(/profile/)
  }
  writeFileSync(r.file, ' '.repeat(16385))
  expect(await r.owner.available()).toEqual([])
  expect(await r.owner.models('codex')).toEqual([])
  expect(r.provider.available).not.toHaveBeenCalled()
})

test('a failed availability probe does not select a different profile', async () => {
  const r = rig()
  r.prepare()
  r.provider.available.mockResolvedValueOnce(false)
  await expect(r.create('one')).rejects.toThrow(/not available/)
  expect(r.provider.available).toHaveBeenCalledOnce()
  expect(r.provider.run).not.toHaveBeenCalled()
})

test.each(['codex', 'claude'] as const)(
  '%s keeps the original home for terminal handoff and rejects a missing profile',
  async (engine) => {
    const r = rig(engine)
    r.prepare()
    const sessionId = await r.create('transfer')
    r.change(0, 'pause')
    r.restart()
    const launch = vi.fn(async () => 'term')
    const resume = () =>
      r.owner.terminal.resume(
        { v: 1, type: 'agent.terminal', hostId: 'host', sessionId, reqId: 'one' },
        { launch, launchAgent: vi.fn() },
        vi.fn(),
      )
    await expect(resume()).resolves.toBe('term')
    expect(launch).toHaveBeenCalledWith('host', 'work', expect.any(Array), expect.objectContaining({ id: first.id }))
    expect(await r.owner.terminal.validate({ agent: engine })).toMatchObject({ id: second.id })
    r.configure([second])
    await expect(resume()).rejects.toThrow(/profile/)
    expect(launch).toHaveBeenCalledOnce()
  },
)

test('a different account reading never unlocks a continuation and quota probes stay pinned', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  const r = rig()
  r.prepare()
  const reading = (usedPercent: number) => [{ kind: 'session' as const, usedPercent, resetsAt: Date.now() + 1000 }]
  r.owner.recovery.start({ enabled: () => true, lang: () => 'en', check: vi.fn(), notify: vi.fn() })
  r.provider.run.mockImplementationOnce(async (turn) => {
    turn.connected(turn.sessionId)
    turn.started('limit')
    turn.quota?.(reading(100))
    throw new QuotaReached()
  })
  const id = await r.create('quota')
  await vi.waitFor(() => expect(r.owner.snapshot('host', id).items.at(-1)).toMatchObject({ recovery: 'pending' }))
  r.change(0, 'pause')
  vi.setSystemTime(Date.now() + 1100)
  recordQuota(r.store, 'codex', reading(5))
  await r.owner.recovery.tick()
  expect(r.provider.run).toHaveBeenCalledOnce()
  expect(r.provider.readQuota.mock.calls[0]?.[0]?.().path).toBe(r.path(first.id))
  vi.setSystemTime(Date.now() + 61000)
  r.provider.readQuota.mockResolvedValueOnce(reading(5))
  await r.owner.recovery.tick()
  expect(r.homes).toEqual([r.path(first.id)])
})
