import { createCliTerminals } from '../src/app/terminal-wait-source.js'
import { CliLookup } from '../src/callers/cli-lookup.js'
import { ConnectionsStore } from '../src/connections/connections-store.js'
import { SshTerminals } from '../src/connections/ssh-terminals.js'
import { TerminalRelay } from '../src/terminals/terminal-relay.js'
import { fakeDaemon, session } from './fake-daemon.js'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, onTestFinished, test, vi } from 'vitest'
import { DaemonLinks } from '../src/hosts/daemon-links.js'
import { HostsService } from '../src/hosts/hosts-service.js'
import { openStore } from '../src/storage/store.js'
import { Terminals } from '../src/terminals/terminals.js'

const daemon = fileURLToPath(new URL('../../daemon/', import.meta.url))
const daemonFile = join(daemon, 'out/app/daemon.mjs')

async function setup(daemonNode = process.execPath) {
  const dataDir = mkdtempSync(join(process.platform === 'win32' ? tmpdir() : '/tmp', 'pt-'))
  const path = join(dataDir, 'project')
  mkdirSync(path)
  writeFileSync(join(path, 'marker.txt'), 'approved-folder\n')
  const store = openStore(dataDir)
  const daemons = new DaemonLinks(store, () => undefined)
  const hosts = new HostsService(store, () => undefined, 60_000, daemons)
  hosts.start()
  const host = hosts.summaries().find((h) => h.isLocal)!.id
  const { worktree } = await hosts.localProjects(host)!.register(path)
  const connect = () =>
    new Terminals({
      hosts,
      daemons,
      local: { dataDir, daemonFile, daemonNode },
    })
  let terminals = connect()
  const lookup = new CliLookup(hosts, vi.fn())
  const cli = () => {
    const relay = new TerminalRelay({ openStream: (...args) => terminals.openStream(...args) })
    const ssh = new SshTerminals({ store: new ConnectionsStore(store, undefined), log: vi.fn() })
    return createCliTerminals(hosts, lookup, store, vi.fn(), { terminals, relay, daemons, ssh })
  }
  const list = async () => (await hosts.tree(host))[0]?.worktrees[0]?.terminals ?? []
  onTestFinished(async () => {
    try {
      for (const t of await list()) await terminals.close(host, t.id)
    } finally {
      await terminals.detach()
      daemons.stop()
      hosts.stop()
      store.close()
      vi.unstubAllEnvs()
      // On Windows the idle holder keeps its current folder open for up to 15 seconds.
      await rm(dataDir, { recursive: true, force: true, maxRetries: 22, retryDelay: 100 })
    }
  }, 35000)
  return {
    host,
    hosts,
    cli,
    me: lookup.local(),
    daemons,
    worktree,
    path,
    terminals,
    list,
    async reconnect() {
      await terminals.detach()
      terminals = connect()
      return terminals
    },
  }
}

test('an unknown or replaced local project cannot start a terminal', async () => {
  const { host, worktree, path, terminals } = await setup()
  await expect(terminals.open(host, path)).rejects.toThrow('Choose the project folder again.')
  renameSync(path, path + '-old')
  mkdirSync(path)
  await expect(terminals.open(host, worktree)).rejects.toThrow('Choose the project folder again.')
})

test('the local holder requires its configured Node runtime and never falls back', async () => {
  const { host, worktree, terminals } = await setup(join(daemon, 'missing-node'))
  await expect(terminals.open(host, worktree)).rejects.toThrow('Could not connect to the Pitter daemon')
})

test.runIf(['darwin', 'win32'].includes(process.platform))(
  'a local shell stays in its approved project and replays after the server detaches',
  async () => {
    if (!existsSync(daemonFile)) execFileSync(process.execPath, ['scripts/bundle.mjs'], { cwd: daemon })
    if (process.platform !== 'win32') vi.stubEnv('SHELL', '/bin/sh')
    const { host, hosts, worktree, path, terminals, list, reconnect } = await setup()
    const changed = vi.fn()
    hosts.on('tree', changed)
    const id = await terminals.open(host, worktree)
    expect(await list()).toMatchObject([{ id }])
    await vi.waitFor(() => expect(changed).toHaveBeenCalledWith(host))
    const size = { cols: 80, rows: 24 }
    const sink = { onSnapshot: vi.fn(), onData: vi.fn(), onResize: vi.fn(), onEnd: vi.fn() }
    await expect(terminals.openStream(host, id.replace('krill:', 'ssh:'), size, sink)).rejects.toThrow()
    const stream = await terminals.openStream(host, id, size, sink)
    await terminals.viewport(host, id, 92, 28)
    await terminals.fit(host, id, { cols: 44, rows: 20 })
    expect(sink.onResize).toHaveBeenCalledWith(expect.objectContaining({ cols: 44, rows: 20 }))
    await terminals.fit(host, id, 'restore')
    const readMarker = process.platform === 'win32' ? 'type marker.txt\r' : 'cat marker.txt\r'
    await terminals.input(host, id, readMarker)
    await vi.waitFor(() => expect(sink.onData.mock.calls.flat().join('')).toContain('approved-folder'), {
      timeout: 60000,
    })
    stream.close()
    const restored = await reconnect()
    expect(await list()).toMatchObject([{ id }])
    const again = await restored.openStream(host, id, size, sink)
    expect(sink.onSnapshot).toHaveBeenLastCalledWith(
      expect.objectContaining({ cols: 92, rows: 28, serialized: expect.stringContaining('approved-folder') }),
    )
    writeFileSync(join(path, 'marker.txt'), 'still-running\n')
    sink.onData.mockClear()
    await restored.input(host, id, readMarker)
    await vi.waitFor(() => expect(sink.onData.mock.calls.flat().join('')).toContain('still-running'), {
      timeout: 10000,
    })
    if (process.platform !== 'win32') {
      renameSync(path, path + '-old')
      try {
        expect(await list()).toEqual([])
        await expect(restored.input(host, id, 'ignored')).rejects.toThrow('Choose the project folder again.')
      } finally {
        renameSync(path + '-old', path)
      }
    }
    await restored.close(host, id)
    again.close()
    expect(await list()).toEqual([])
  },
  120000,
)

test('a linked screen cannot take local terminal requests when the local holder is missing', async () => {
  const { hosts, host, daemons } = await setup()
  const screen = await fakeDaemon()
  onTestFinished(() => screen.stop())
  screen.state.sessions = [session('same')]
  await daemons.link(host, screen.codeText())
  await vi.waitFor(() => expect(daemons.get(host)?.state).toBe('connected'))
  const missing = new Terminals({ hosts, daemons })
  expect(await missing.sessions(host)).toEqual([])
  await expect(missing.input(host, 'krill:same', 'blocked')).rejects.toThrow()
  await expect(missing.open(host, 'krill:' + screen.state.sessions[0]!.cwd)).rejects.toThrow()
  await expect(missing.history(host, 'krill:same', 2)).rejects.toThrow()
  expect(screen.got).toEqual([])
})

test.runIf(['darwin', 'win32'].includes(process.platform))(
  'CLI reattaches, reads history and continues typing after the local holder detaches',
  async () => {
    if (!existsSync(daemonFile)) execFileSync(process.execPath, ['scripts/bundle.mjs'], { cwd: daemon })
    if (process.platform !== 'win32') vi.stubEnv('SHELL', '/bin/sh')
    const { cli, me, worktree, reconnect } = await setup()
    const request = { requestId: '14a4d8df-a54d-4063-b04d-db19bcdd6e28', retry: false, worktreeId: worktree }
    const first = cli()
    const { id } = await first.create(request, me)
    const read = () => first.read(id, { limit: 20, screen: false, history: true }, me)
    await first.send(
      id,
      { enter: true, interrupt: false, text: process.platform === 'win32' ? 'type marker.txt' : 'cat marker.txt' },
      me,
    )
    await vi.waitFor(async () => expect((await read()).lines.join(' ')).toContain('approved-folder'), {
      timeout: 10000,
    })
    await reconnect()
    const again = cli()
    expect((await again.create({ ...request, retry: true }, me)).id).toBe(id)
    expect((await again.list({})).terminals).toMatchObject([{ id, made: true }])
    await again.send(id, { enter: true, interrupt: false, text: 'echo continued' }, me)
    await vi.waitFor(
      async () =>
        expect((await again.read(id, { limit: 20, screen: true }, me)).lines.join(' ')).toContain('continued'),
      { timeout: 10000 },
    )
    await again.close(id, undefined, me)
  },
  60000,
)

test.runIf(process.platform === 'darwin')(
  'direct agents keep prompts off argv and preserve the provider lock across reconnection',
  async () => {
    if (!existsSync(daemonFile)) execFileSync(process.execPath, ['scripts/bundle.mjs'], { cwd: daemon })
    const { host, worktree, path, terminals, reconnect } = await setup()
    const bin = join(path, 'bin')
    mkdirSync(bin)
    writeFileSync(
      join(bin, 'codex'),
      `#!${process.execPath}
const fs = require('node:fs')
fs.writeFileSync('args.json', JSON.stringify(process.argv.slice(2)))
process.stdin.setRawMode(true)
process.stdout.write('?', () => process.stdout.write(' for shortcuts\\r\\n\\x1b[?2004h› '))
process.stdin.on('data', chunk => fs.appendFileSync('input', chunk))
`,
      { mode: 0o700 },
    )
    vi.stubEnv('PATH', bin)
    const text = 'a long message\n'.repeat(3000)
    await expect(terminals.launchAgent(host, worktree, { agent: 'codex', text: 'bad\x1b[201~' })).rejects.toThrow()
    const launched = await terminals.launchAgent(host, worktree, {
      agent: 'codex',
      model: 'example',
      effort: 'high',
      text,
    })
    expect(launched.delivered).toBe(true)
    expect(readFileSync(join(path, 'args.json'), 'utf8')).toBe(
      JSON.stringify(['--model', 'example', '-c', 'model_reasoning_effort="high"']),
    )
    await vi.waitFor(() => expect(readFileSync(join(path, 'input'), 'utf8')).toBe('\x1b[200~' + text + '\x1b[201~\r'))
    await terminals.close(host, launched.terminalId)
    const id = await terminals.launch(host, worktree, ['codex', 'resume', 'example'])
    const again = await reconnect()
    expect(await again.providerBusy(host, 'codex', 'example')).toBe(true)
    await expect(again.launch(host, worktree, ['codex', 'resume', 'example'])).rejects.toThrow('already open')
    await again.close(host, id)
    expect(await again.providerBusy(host, 'codex', 'example')).toBe(false)
  },
  60000,
)

test.runIf(process.platform === 'darwin')(
  'a first message waits for the agent to start, and is never typed while the agent waits for a person',
  async () => {
    if (!existsSync(daemonFile)) execFileSync(process.execPath, ['scripts/bundle.mjs'], { cwd: daemon })
    const { host, worktree, path, terminals, reconnect } = await setup()
    const bin = join(path, 'bin')
    mkdirSync(bin)
    writeFileSync(
      join(bin, 'codex'),
      `#!${process.execPath}
const fs = require('node:fs')
const mode = process.argv[3]
const say = (state) => process.stdout.write('\\x1b]7501;state=' + state + '\\x07')
fs.writeFileSync(mode, '')
process.stdin.setRawMode(true)
say(mode === 'asks' ? 'blocked' : 'idle')
process.stdout.write('\\x1b[?2004h› ')
process.stdin.on('data', (chunk) => {
  fs.appendFileSync(mode, chunk)
  if (mode !== 'works' || !String(chunk).endsWith('\\r')) return
  say('working')
  say('idle')
})
`,
      { mode: 0o700 },
    )
    vi.stubEnv('PATH', bin)
    const launch = (model: string) => terminals.launchAgent(host, worktree, { agent: 'codex', model, text: 'hello' })
    const typed = (mode: string) => readFileSync(join(path, mode), 'utf8')
    const message = '\x1b[200~hello\x1b[201~\r'

    expect(await launch('asks')).toMatchObject({ delivered: false, reason: 'agent_blocked' })
    expect(typed('asks')).toBe('')
    expect(await launch('silent')).toMatchObject({ delivered: false, reason: 'agent_prompt_stalled' })
    expect(typed('silent')).toBe(message)
    const works = await launch('works')
    expect(works.delivered).toBe(true)
    expect(typed('works')).toBe(message)

    const counts = async (from: Terminals) => (await from.sessions(host)).map((s) => s.completionSeq)
    await vi.waitFor(async () => expect(await counts(terminals)).toEqual([0, 0, 1]))
    expect(await counts(await reconnect())).toEqual([0, 0, 1])
  },
  60000,
)
