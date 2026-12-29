import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, renameSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, onTestFinished, test, vi } from 'vitest'
import { DaemonLinks } from '../src/hosts/daemon-links.js'
import { HostsService } from '../src/hosts/hosts-service.js'
import { openStore } from '../src/storage/store.js'
import { Terminals } from '../src/terminals/terminals.js'
import { fakeOrca } from './fake-orca.js'

const daemon = fileURLToPath(new URL('../../daemon/', import.meta.url))
const daemonFile = join(daemon, 'out/app/daemon.mjs')

async function setup(daemonNode = process.execPath) {
  const dataDir = mkdtempSync(join(process.platform === 'win32' ? tmpdir() : '/tmp', 'pt-'))
  const path = join(dataDir, 'project')
  mkdirSync(path)
  writeFileSync(join(path, 'marker.txt'), 'approved-folder\n')
  const store = openStore(dataDir)
  const fake = fakeOrca()
  const deps = { ...fake.deps, disabled: true }
  const daemons = new DaemonLinks(store, () => undefined)
  const hosts = new HostsService(store, deps, () => undefined)
  hosts.start()
  const host = hosts.summaries().find((h) => h.isLocal)!.id
  const { worktree } = await hosts.localProjects(host)!.register(path)
  const connect = () =>
    new Terminals({
      store,
      deps,
      hosts,
      daemons,
      clientId: 'desktop',
      local: { dataDir, daemonFile, daemonNode },
    })
  let terminals = connect()
  const list = async () => (await hosts.tree(host))[0]?.worktrees[0]?.terminals ?? []
  onTestFinished(async () => {
    try {
      for (const t of await list()) await terminals.close(host, t.id)
    } finally {
      await terminals.detach()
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
    worktree,
    path,
    terminals,
    list,
    fake,
    async reconnect() {
      await terminals.detach()
      terminals = connect()
      return terminals
    },
  }
}

test('an unknown or replaced local project cannot start a terminal', async () => {
  const { host, worktree, path, terminals, fake } = await setup()
  await expect(terminals.open(host, path)).rejects.toThrow('Choose the project folder again.')
  renameSync(path, path + '-old')
  mkdirSync(path)
  await expect(terminals.open(host, worktree)).rejects.toThrow('Choose the project folder again.')
  expect(fake.agentCalls).toEqual([])
})

test('the local holder requires its configured Node runtime and never falls back', async () => {
  const { host, worktree, terminals, fake } = await setup(join(daemon, 'missing-node'))
  await expect(terminals.open(host, worktree)).rejects.toThrow('Could not connect to the Pitter daemon')
  expect(fake.agentCalls).toEqual([])
})

test.runIf(['darwin', 'win32'].includes(process.platform))(
  'a local shell stays in its approved project and replays after the server detaches',
  async () => {
    if (!existsSync(daemonFile)) execFileSync(process.execPath, ['scripts/bundle.mjs'], { cwd: daemon })
    if (process.platform !== 'win32') vi.stubEnv('SHELL', '/bin/sh')
    const { host, hosts, worktree, path, terminals, list, fake, reconnect } = await setup()
    const changed = vi.fn()
    hosts.on('tree', changed)
    const id = await terminals.open(host, worktree, undefined, tmpdir())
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
    expect(fake.agentCalls).toEqual([])
  },
  120000,
)
