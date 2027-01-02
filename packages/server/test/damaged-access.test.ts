import { EventEmitter } from 'node:events'
import { DEFAULT_SETTINGS, type EngineUsage } from '@pitter/protocol'
import { Hono } from 'hono'
import { expect, test } from 'vitest'
import { UsageRecovery } from '../src/agents/usage-recovery.js'
import { BotTools } from '../src/channels/bot-tools.js'
import { CliDevices } from '../src/cli/cli-devices.js'
import { ComputerPolicies } from '../src/computer/computer-policy.js'
import { ConnectionsStore } from '../src/connections/connections-store.js'
import { DriveService } from '../src/connections/drive-service.js'
import { localLaunch, savedLaunch } from '../src/hosts/local-launch.js'
import { activePluginEndpoints } from '../src/hosts/local-plugins.js'
import { enabledEntries, type Entry } from '../src/hosts/mcp-state.js'
import { mountSettingsRoutes } from '../src/hosts/settings-routes.js'
import { Kibitzer, kibitzerEnabled } from '../src/kibitzer/service.js'
import { AdminLock } from '../src/remote/admin-lock.js'
import { ExecutionGrants } from '../src/remote/execution-grants.js'
import { RemoteAccess } from '../src/remote/remote.js'
import { UsageGate } from '../src/shared/usage-gate.js'
import { usageLimits } from '../src/storage/assistant-rules.js'
import { mountDelegation, removeDelegation } from '../src/tasks/delegation.js'
import { admit } from '../src/tasks/task-policy.js'
import { TaskStore } from '../src/tasks/task-store.js'
import { control } from './computer-fixture.js'
import { rig } from './settings-rig.js'
import { BROKEN, damagedStore, LEAK } from './damaged-store.js'

const thrown = (run: () => unknown) => {
  try {
    run()
  } catch (e) {
    return String(e)
  }
  throw new Error('Nothing was refused.')
}

test('an unreadable setting or record is refused without repeating the stored text', () => {
  const t = damagedStore()
  t.setting('any', BROKEN)
  expect(thrown(() => t.store.getSetting('any', null))).toMatch(/could not be read/)
  expect(thrown(() => t.store.getSetting('any', null))).not.toContain(LEAK)
  expect(t.store.getSetting('missing', 'default')).toBe('default')
})

// App rules

const policies = (t: ReturnType<typeof damagedStore>) => new ComputerPolicies(t.store, () => {})

test.each([
  ['a mode from a newer version', { appId: 'com.example.bank', mode: 'deny-strict' }],
  ['a missing mode', { appId: 'com.example.bank' }],
  ['a damaged title', { appId: 'com.example.bank', mode: 'deny', title: 7 }],
])('an app rule with %s blocks that app until the user chooses again', (_name, rule) => {
  const t = damagedStore()
  t.row(
    'computer_app_policies',
    'h',
    JSON.stringify({ hostId: 'h', rules: [rule, { appId: 'com.example.notes', mode: 'read' }] }),
  )
  const p = policies(t)
  expect(p.resolve('h', 'com.example.bank')?.mode).toBe('deny')
  expect(p.masks('h')).toContainEqual({ appId: 'com.example.bank' })
  expect(p.resolve('h', 'com.example.notes')?.mode).toBe('read')
  p.change('h', { appId: 'com.example.bank', mode: 'read' }, 'test')
  expect(policies(t).resolve('h', 'com.example.bank')?.mode).toBe('read')
})

test.each([
  ['no rules', '{"hostId":"h"}'],
  ['a rule without an app', '{"hostId":"h","rules":[{"mode":"deny"}]}'],
  ['no list', '{"hostId":"h","rules":"deny"}'],
])('app rules with %s block every app on that computer and do not stop the server', (_name, text) => {
  const t = damagedStore()
  t.row('computer_app_policies', 'h', text)
  const p = policies(t)
  expect(p.resolve('h', 'com.example.any')?.mode).toBe('deny')
  expect(p.unreadable('h')).toBe(true)
  expect(p.list('h')).toEqual([])
  expect(p.resolve('other', 'com.example.any')).toBeUndefined()
  p.change('h', { appId: 'com.example.any', mode: 'read' }, 'test')
  expect(policies(t).resolve('h', 'com.example.any')?.mode).toBe('read')
  expect(p.unreadable('h')).toBe(false)
})

test('unreadable app rules stop app control and the shared screen until a rule is saved', async () => {
  const { c, links, mac, on, me, allowed, store } = await control()
  await allowed()
  expect(c.hidesScreen(mac)).toBe(false)
  store.computerPolicies.save(mac, { hostId: mac, rules: 'deny' } as never, 1)
  Object.assign(links, { policies: new ComputerPolicies(store, () => {}) })
  await expect(c.read({ ...on('Numbers'), shot: false }, me)).rejects.toThrow('could not be read')
  expect(c.hidesScreen(mac)).toBe(true)
  links.updatePolicy(mac, { appId: 'com.example.any', mode: 'deny' }, 'admin')
  expect(c.hidesScreen(mac)).toBe(false)
})

// Delegation

const owner = { hostId: 'h', sessionId: 's', chat: true }
test.each([
  ['broken JSON', BROKEN],
  ['a value of another type', '["s"]'],
  ['an invalid limit', '{"s":{"max":"1","depth":1},"fine":{"max":1,"depth":1}}'],
  ['a field from a newer version', '{"s":{"max":1,"depth":1,"only":"review"},"fine":{"max":1,"depth":1}}'],
])('delegation limits with %s refuse new tasks until they are set again', async (_name, text) => {
  const t = damagedStore()
  const tasks = new TaskStore(t.store)
  expect(admit(tasks, owner, undefined).delegationMax).toBe(4)
  t.setting('delegation:h', text)
  const error = thrown(() => admit(tasks, owner, undefined))
  expect(error).toMatch(/limits/)
  expect(error).not.toContain(LEAK)
  // Closing a chat must not turn the damage into the default.
  removeDelegation(tasks)('h', ['closed'])
  expect(() => admit(tasks, owner, undefined)).toThrow(/limits/)
  const app = new Hono()
  mountDelegation(app, tasks, () => true)
  const at = '/api/v1/task-board/delegation?hostId=h&sessionId=s'
  expect(await (await app.request(at)).json()).toEqual({ setting: null, open: 0 })
  const body = JSON.stringify({ setting: { max: 2, depth: 1 } })
  expect((await app.request(at, { method: 'PATCH', body })).status).toBe(200)
  expect(admit(tasks, owner, undefined).delegationMax).toBe(2)
  if (text.includes('fine')) expect(admit(tasks, { ...owner, sessionId: 'fine' }, undefined).delegationMax).toBe(1)
})

test('choosing the default again also clears unreadable delegation limits', () => {
  const t = damagedStore()
  t.setting('delegation:h', BROKEN)
  const tasks = new TaskStore(t.store)
  tasks.setDelegation('h', 's', null)
  expect(admit(tasks, owner, undefined).delegationMax).toBe(4)
})

// Phones

test('a phone whose permission is unreadable stays restricted and can be changed again', () => {
  const t = damagedStore()
  const first = new RemoteAccess(t.store)
  const ids = ['broken', 'newer', 'old'].map((name) => first.claim(first.createCode().code, name).device.id)
  t.setting('device.restricted.' + ids[0], BROKEN)
  t.setting('device.restricted.' + ids[1], '"view-only"')
  t.setting('device.restricted.' + ids[2], 'false')
  const remote = new RemoteAccess(t.store)
  expect(remote.list().map((d) => d.restricted)).toEqual([true, true, false])
  expect(ids.map((id) => remote.canExecute(id, false))).toEqual([false, false, true])
  expect(remote.canExecute(ids[1]!, true)).toBe(true)
  expect(remote.restrict(ids[0]!, false)).toBe(true)
  expect(new RemoteAccess(t.store).canExecute(ids[0]!, false)).toBe(true)
})

test.each([BROKEN, 'null', '""', '0', '{}'])('a damaged phone key (%s) never binds to another phone', (text) => {
  const t = damagedStore()
  const remote = new RemoteAccess(t.store)
  const { token, device } = remote.claim(remote.createCode().code, 'phone', 'own-key')
  t.setting('device.jkt.' + device.id, text)
  expect(remote.verify(token, 'other-key')).toBeUndefined()
  expect(remote.verify(token, 'own-key')).toBeUndefined()
})

test('a damaged attempt count keeps the PIN locked until it is reset', async () => {
  for (const text of ['{"id":"p","fails":-50,"passkeys":[]}', '{"id":"p","fails":"none","passkeys":"none"}']) {
    const t = damagedStore()
    const lock = new AdminLock(t.store, new RemoteAccess(t.store))
    await lock.setPin('482913')
    t.row('device_locks', 'p', text)
    expect(lock.unlockStatus('p')).toMatchObject({ pinLocked: true, triesLeft: 0, passkey: false })
    await expect(lock.unlockWithPin('p', '482913')).rejects.toThrow('locked')
    lock.resetDevice('p')
    expect((await lock.unlockWithPin('p', '482913')).token).toBeTruthy()
  }
})

test.each([BROKEN, 'false', '{"salt":"c2FsdA=="}'])('an unreadable admin PIN (%s) is not "no PIN"', async (text) => {
  const t = damagedStore()
  const lock = new AdminLock(t.store, new RemoteAccess(t.store))
  t.setting('adminPin', text)
  expect(lock.status().pinSet).toBe(true)
  await expect(lock.unlockWithPin('p', '482913')).rejects.toThrow('could not be read')
  await expect(lock.setPin('482913')).rejects.toThrow('could not be read')
  lock.clearPin()
  expect(lock.status().pinSet).toBe(false)
  await lock.setPin('482913')
  expect((await lock.unlockWithPin('p', '482913')).token).toBeTruthy()
})

test('a damaged command registration is refused without blocking the others', () => {
  const t = damagedStore()
  const hosts = Object.assign(new EventEmitter(), {
    summaries: () => ['a', 'b'].map((id) => ({ id, isLocal: false })),
  }) as never
  const devices = new CliDevices(t.store, hosts)
  const a = devices.claim(devices.createCode('a').code)
  const b = devices.claim(devices.createCode('b').code)
  t.row('cli_devices', 'a', '{"hostId":"a"}')
  devices.start()
  expect(devices.verify(a.token)).toBeUndefined()
  expect(devices.verify(b.token)).toMatchObject({ hostId: 'b', everywhere: false })
})

test('a connection whose scope is unreadable opens nothing', () => {
  const t = damagedStore()
  const grants = new ExecutionGrants(t.store)
  const project = { hostId: 'h', worktreeId: 'w', project: 'p', capabilities: ['chat' as const] }
  const { invite } = grants.invite('https://pitter.example.ts.net', project)
  const id = '11111111-1111-4111-8111-111111111111'
  const made = grants.accept({ version: 1, target: invite.id, id, name: 'laptop', code: invite.code })
  expect(grants.authorize(made.id, made.token, 1, 'chat').id).toBe(made.id)
  const [entry] = t.store.getSetting<{ grant: object }[]>('execution.grants.v1', [])
  for (const capabilities of ['terminal-read', ['terminal', 'newer'], null]) {
    t.store.setSetting('execution.grants.v1', [{ ...entry, grant: { ...entry!.grant, capabilities } }])
    expect(() => grants.authorize(made.id, made.token, 1, 'terminal')).toThrow('Permission denied')
    expect(() => grants.authorize(made.id, made.token, 1)).toThrow('Permission denied')
  }
})

// Usage limits

const full: EngineUsage[] = [
  { engine: 'claude', status: 'ok', windows: [{ kind: 'weekly', usedPercent: 1 }] },
  { engine: 'codex', status: 'ok', windows: [{ kind: 'weekly', usedPercent: 1 }] },
]
const routing = { session: 80, weekly: 80, order: ['claude', 'codex'], consent: false, notify: true }
const saved = (usage: unknown) => JSON.stringify({ theme: 'light', usage })

function usage(text: string) {
  const t = damagedStore()
  t.setting('pitter.settings', text)
  const gate = new UsageGate(() => usageLimits(t.store))
  gate.set('h', full)
  const app = new Hono()
  mountSettingsRoutes(app, {} as never, t.store)
  const patch = async (body: object) =>
    (await app.request('/api/v1/settings', { method: 'PATCH', body: JSON.stringify(body) })).json()
  return { ...t, gate, app, patch, route: () => gate.route('h', 'claude', ['claude', 'codex']) }
}

test.each([
  ['broken JSON', BROKEN],
  ['a value of another type', '[]'],
  ['a damaged group', saved('off')],
  ['an invalid weekly stop', saved({ stopAt50: 'yes', handoff: true, alert80: true })],
  ['an invalid limit switch', saved({ stopAt50: false, handoff: null, alert80: true })],
  ['a routing rule from a newer version', saved({ handoff: true, routing: { ...routing, monthly: 50 } })],
])('usage limits with %s stop new work, and settings still open', async (_name, text) => {
  const t = usage(text)
  expect(t.gate.allowance('h', 'claude')).toBe('paused')
  expect(thrown(t.route)).toMatch(/Usage limits could not be read/)
  expect((await t.app.request('/api/v1/settings')).status).toBe(200)
  // Another change does not replace the unreadable limit with a default.
  expect(await t.patch({ theme: 'dark' })).toMatchObject({ theme: 'dark' })
  expect(t.gate.allowance('h', 'claude')).toBe('paused')
  expect(await t.patch({ usage: { stopAt50: true } })).toMatchObject({ theme: 'dark', usage: { stopAt50: true } })
  expect(t.gate.allowance('h', 'claude')).toBe('ok')
  expect(t.route()).toBeUndefined()
})

test.each([
  ['a new installation', 'null'],
  ['settings saved before usage limits existed', '{"theme":"light"}'],
  ['an old group without routing', saved({ alert80: true })],
  ['a retired engine in routing', saved({ handoff: true, routing: { ...routing, order: ['gemini', 'codex'] } })],
  ['a damaged routing rule while limits are off', saved({ handoff: false, routing: 7 })],
  ['damaged display settings', '{"theme":7,"terminalSize":"big","notify":{"level":"loud"},"usage":{"alert80":"x"}}'],
])('%s keeps working', (_name, text) => {
  const t = usage(text)
  expect(t.gate.allowance('h', 'claude')).toBe('ok')
  expect(t.route()).toBeUndefined()
})

test('unreadable settings keep everything that sends data out turned off', async () => {
  const t = usage(BROKEN)
  const shown = (await (await t.app.request('/api/v1/settings')).json()) as typeof DEFAULT_SETTINGS
  expect(shown).toMatchObject({
    theme: DEFAULT_SETTINGS.theme,
    notify: { level: 'minimal' },
    nativeChatLinkPreviews: false,
    nativeChatPromptSuggestions: false,
  })
  expect(shown.usage.autoResume).toBeUndefined()
})

test('an unreadable withdrawal keeps automatic continuation off', () => {
  const t = damagedStore()
  const recovery = new UsageRecovery({ store: t.store } as never)
  recovery.start({ enabled: () => true } as never)
  const consented = () => (recovery as unknown as { consented(s: object): boolean }).consented({ startedAt: 1 })
  expect(consented()).toBe(true)
  for (const text of [BROKEN, 'null', '"never"']) {
    t.setting('usage.autoResumeRevokedAt', text)
    expect(consented()).toBe(false)
  }
})

// Agents, tools and connections

test('an agent whose switch is unreadable stays off and can be turned on again', async () => {
  const t = damagedStore()
  const sessions = { available: async () => ['claude', 'codex'], models: async () => [] } as never
  const row = (enabled: unknown) => ({ id: 'claude', name: 'Claude', enabled, model: null, effort: null })
  for (const text of [BROKEN, '{"agents":[{"enabled":false}]}', JSON.stringify({ agents: [row('no')] })]) {
    t.setting('localLaunch', text)
    expect(savedLaunch(t.store).agents.find((a) => a.id === 'claude')?.enabled).toBe(false)
    const launch = localLaunch(t.store, sessions)
    expect((await launch.get()).agents.find((a) => a.id === 'claude')?.enabled).toBe(false)
    await launch.change({ kind: 'availability', agent: 'claude', enabled: true })
    expect(savedLaunch(t.store).agents.find((a) => a.id === 'claude')?.enabled).toBe(true)
  }
  t.setting('localLaunch', BROKEN)
  await localLaunch(t.store, sessions).change({ kind: 'availability', agent: 'claude', enabled: true })
  expect(savedLaunch(t.store).agents.find((a) => a.id === 'codex')?.enabled).toBe(false)
})

test('Drive folders open only with a permission that is known', () => {
  const t = damagedStore()
  const folders = () =>
    (new DriveService({} as never, t.store) as unknown as { grants(): Map<string, string> }).grants()
  t.setting('driveAgentFolders', '[["a","read"],["b","upload"],["c","comment"],"d"]')
  expect([...folders()]).toEqual([
    ['a', 'read'],
    ['b', 'upload'],
  ])
  for (const text of [BROKEN, 'null', '{}']) {
    t.setting('driveAgentFolders', text)
    expect(folders().size).toBe(0)
  }
})

test('plugins run only when both switches are really on', () => {
  const t = damagedStore()
  const plugin = { id: 'p', enabled: true, mcpServers: { s: { url: 'https://example.com/mcp' } } }
  const count = (state: unknown) => {
    t.store.setSetting('localPlugins', state)
    return activePluginEndpoints(t.store).length
  }
  expect(count({ enabled: true, installed: [plugin] })).toBe(1)
  expect(count({ enabled: 'off', installed: [plugin] })).toBe(0)
  expect(count({ enabled: true, installed: [{ ...plugin, enabled: 'off' }] })).toBe(0)
})

test('a tool runs only while it is really on and its version is approved', () => {
  const t = damagedStore()
  const files = { 'tool.json': JSON.stringify({ name: 'sum', description: 'd', usage: 'u', run: ['node', 'a.mjs'] }) }
  const first = new BotTools(t.store)
  first.save('m', { ...files, 'a.mjs': '1' })
  const tool = first.snapshot().tools[0]!
  first.act({ kind: 'approve', id: tool.id, n: 1, hash: tool.versions[0]!.hash })
  const good = first.snapshot().tools[0]!
  const run = (over: object) => {
    t.store.botTools.save(good.id, { ...good, ...over }, good.createdAt)
    return new BotTools(t.store).runnable('m', 'sum')
  }
  expect(run({}).n).toBe(1)
  expect(() => run({ off: null })).toThrow('turn it on again')
  expect(() => run({ versions: [{ ...good.versions[0]!, state: 'withdrawn' }] })).toThrow('approve')
})

test('reminders stay off when their budget is unreadable', () => {
  const t = damagedStore()
  for (const text of [BROKEN, '{"engine":"claude","dailyTokens":"none","member":["m"],"task":[]}']) {
    t.setting('kibitzer.policy', text)
    expect(kibitzerEnabled(t.store)).toBe(false)
    const service = new Kibitzer({ store: t.store, watcher: new EventEmitter() } as never)
    expect(service.change({ op: 'enable', engine: 'claude', dailyTokens: 5000 })).toMatchObject({ dailyTokens: 5000 })
    expect(kibitzerEnabled(t.store)).toBe(true)
  }
})

test('a database connection with an unreadable protection is read-only and protected', () => {
  const t = damagedStore()
  const base = { id: 'd', kind: 'db', name: 'db', createdAt: 1, revision: 1, readOnly: false, production: false }
  const read = (over: object) => {
    t.store.connections.save('d', { ...base, ...over } as never, 1)
    return new ConnectionsStore(t.store, undefined).database('d')
  }
  expect(read({})).toMatchObject({ readOnly: false, production: false })
  expect(read({ readOnly: null })).toMatchObject({ readOnly: true })
  expect(read({ production: 0 })).toMatchObject({ readOnly: true, production: true })
})

test('a tool server with unreadable access settings is not offered to an agent', () => {
  const entry = {
    id: 'e',
    config: { name: 'docs', transport: 'http', url: 'https://example.com/mcp', headers: [], fingerprint: '' },
    agentsOff: ['codex'],
    sharedProcess: false,
    later: false,
    exceptions: ['p1'],
  } satisfies Entry
  const names = (over: object, agent = 'claude', project?: string) =>
    enabledEntries([{ ...entry, ...over } as Entry], agent, project).map((e) => e.config.name)
  expect(names({}, 'claude', 'p1')).toEqual(['docs'])
  expect(names({}, 'codex', 'p1')).toEqual([])
  expect(names({}, 'claude', 'p2')).toEqual([])
  for (const over of [{ later: null }, { later: 'off' }, { agentsOff: null }, { exceptions: {} }])
    for (const project of [undefined, 'p2']) expect(names(over, 'claude', project)).toEqual([])
})

test('the server starts with damaged access settings, keeps them closed and accepts a new choice', async () => {
  const t = damagedStore()
  for (const key of ['browser.permissions', 'kibitzer.policy', 'localMcp', 'localPlugins', 'assistantAccess'])
    t.setting(key, BROKEN)
  t.setting('pitter.settings', BROKEN)
  t.setting('remoteEnabled', '"off"')
  t.row('computer_app_policies', 'h', '{"hostId":"h"}')
  t.row('cli_devices', 'h', '{"hostId":"h"}')
  const { req, logs } = await rig({ dataDir: t.dir })
  const json = async (path: string, init?: RequestInit) => {
    const r = await req(path, init)
    expect([path, r.status]).toEqual([path, 200])
    return (await r.json()) as Record<string, unknown>
  }
  expect(await json('/api/v1/remote')).toMatchObject({ enabled: false })
  expect(await json('/api/v1/assistant-connections')).toMatchObject({ enabled: false })
  expect(await json('/api/v1/browser/permissions')).toEqual({ sites: [] })
  const site = { origin: 'https://example.com', kind: 'geolocation', allow: false }
  expect((await req('/api/v1/browser/permissions', { method: 'PUT', body: JSON.stringify(site) })).ok).toBe(true)
  expect(await json('/api/v1/browser/permissions')).toMatchObject({ sites: [{ origin: 'https://example.com' }] })
  const body = JSON.stringify({ usage: { stopAt50: true } })
  expect(await json('/api/v1/settings', { method: 'PATCH', body })).toMatchObject({ usage: { stopAt50: true } })
  expect(logs.join()).not.toContain(LEAK)
})

test('site answers that are not yes or no are asked again', async () => {
  const t = damagedStore()
  t.setting('browser.permissions', '{"https://example.com":{"media":"deny","geolocation":false},"https://x.test":null}')
  const { req } = await rig({ dataDir: t.dir })
  expect(await (await req('/api/v1/browser/permissions')).json()).toEqual({
    sites: [{ origin: 'https://example.com', answers: { geolocation: false } }],
  })
})
