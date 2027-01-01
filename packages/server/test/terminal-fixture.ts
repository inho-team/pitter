import { tokenBox } from './token-box.js'
import { CliLookup } from '../src/callers/cli-lookup.js'
import { SshTerminals } from '../src/connections/ssh-terminals.js'
import { ConnectionsStore } from '../src/connections/connections-store.js'
import { createCliTerminals } from '../src/app/terminal-wait-source.js'
import { TerminalRelay } from '../src/terminals/terminal-relay.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, vi } from 'vitest'
import { DaemonLinks } from '../src/hosts/daemon-links.js'
import { HostsService } from '../src/hosts/hosts-service.js'
import { openStore } from '../src/storage/store.js'
import { Terminals } from '../src/terminals/terminals.js'
import { fakeDaemon, session, type TestShells } from './fake-daemon.js'

const until = (f: () => void) => vi.waitFor(f, { timeout: 5000, interval: 10 })
export const WT = { id: 'krill:C:\\p\\krill', repoId: 'repo-1', branch: 'main', path: 'C:\\p\\krill', isMain: true }

export async function setup(daemonOver: NonNullable<Parameters<typeof fakeDaemon>[0]> & TestShells = {}) {
  const { posixShells, supportsWslDistro, windowsShells, ...options } = daemonOver
  const daemon = await fakeDaemon(options)
  daemon.state.shells = { posixShells, supportsWslDistro, windowsShells }
  const dir = mkdtempSync(join(tmpdir(), 'krill-terms-'))
  const store = openStore(dir)
  const daemons = new DaemonLinks(store, () => undefined, undefined, undefined, tokenBox)
  const hosts = new HostsService(store, () => undefined, 60_000, daemons)
  const trees: string[] = []
  hosts.on('tree', (id: string) => trees.push(id))
  const id = 'win'
  store.saveHost({ id, name: 'win', isLocal: false, connection: { fixture: true }, pairedAt: '2026-12-19' })
  hosts.start()
  const terminals = new Terminals({ hosts, daemons })
  onTestFinished(async () => {
    daemons.stop()
    hosts.stop()
    await daemon.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  expect(hosts.summaries().some((h) => h.id === id)).toBe(false)
  await daemons.link(id, daemon.codeText(), 'win')
  await until(() => expect(daemons.get(id)!.state).toBe('connected'))
  expect(hosts.summaries().find((h) => h.id === id)).toMatchObject({ isLocal: false, state: 'connected' })
  const conn = daemons.get(id)!
  conn.sessions = [session('folder', { cwd: WT.path })]
  return { daemon, daemons, hosts, terminals, id, trees, store, dir }
}

export async function cliFixture() {
  const t = await setup()
  const { hosts, store, terminals, daemons } = t
  const log = vi.fn()
  const lookup = new CliLookup(hosts, log)
  const relay = new TerminalRelay({ openStream: (...args) => terminals.openStream(...args) })
  const ssh = new SshTerminals({ store: new ConnectionsStore(store, undefined), log })
  const open = () => createCliTerminals(hosts, lookup, store, log, { terminals, relay, daemons, ssh })
  return { ...t, relay, log, open, cli: open(), me: lookup.local() }
}
