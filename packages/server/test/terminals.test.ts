import { tokenBox } from './token-box.js'
import { PROGRAM_STATUS_REPLY } from '@pitter/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { DaemonLinks } from '../src/hosts/daemon-links.js'
import { Terminals } from '../src/terminals/terminals.js'
import { session } from './fake-daemon.js'
import { setup, WT } from './terminal-fixture.js'
const until = (f: () => void) => vi.waitFor(f, { timeout: 5000, interval: 10 })

test('a new terminal on a device with a daemon is created by the daemon in that worktree folder', async () => {
  const { daemon, terminals, id } = await setup()
  expect(await terminals.open(id, WT.id)).toBe('krill:s1')
  expect(daemon.got).toEqual([expect.objectContaining({ type: 'create', cwd: 'C:\\p\\krill', worktreeId: WT.id })])
  await expect(terminals.open(id, 'missing worktree')).rejects.toThrow('worktree')
})

test('says so when the daemon cannot be reached', async () => {
  const { daemon, daemons, terminals, id } = await setup()
  await daemon.stop()
  await until(() => expect(daemons.get(id)!.state).toBe('disconnected'))
  await expect(terminals.open(id, WT.id)).rejects.toThrow('Could not connect to the Pitter daemon')
})

test('a terminal id must match its owner', async () => {
  const { terminals, id, daemon } = await setup()
  await expect(terminals.input(id, 'ssh:s1', 'x')).rejects.toThrow()
  await expect(terminals.input(id, 's1', 'x')).rejects.toThrow()
  expect(daemon.got).toEqual([])
})

test('during the phone size the desktop size is only remembered, and it is restored when the phone leaves', async () => {
  const { daemon, terminals, id } = await setup()
  const t = await terminals.open(id, WT.id)
  const sizes = () => daemon.got.flatMap((m) => (m.type === 'resize' ? [`${m.cols}x${m.rows}`] : []))
  await terminals.viewport(id, t, 100, 30)
  await terminals.viewport(id, t, 100, 30)
  expect(await terminals.fit(id, t, { cols: 40, rows: 20 })).toEqual({ mode: 'mobile-fit', cols: 40, rows: 20 })
  await terminals.viewport(id, t, 120, 35)
  expect(sizes()).toEqual(['100x30', '40x20'])
  expect(await terminals.fit(id, t, 'restore')).toEqual({ mode: 'desktop-fit', cols: 120, rows: 35 })
  expect(sizes()).toEqual(['100x30', '40x20', '120x35'])
})

test('a terminal the desktop never saw goes back to the size from before the phone attached', async () => {
  const { daemon, daemons, terminals, id } = await setup()
  daemon.state.sessions = [session('s9', { cols: 132, rows: 43 })]
  daemon.send({ type: 'sessions', sessions: daemon.state.sessions })
  await until(() => expect(daemons.get(id)!.sessions[0]?.id).toBe('s9'))
  await terminals.fit(id, 'krill:s9', { cols: 40, rows: 20 })
  await terminals.fit(id, 'krill:s9', { cols: 45, rows: 20 })
  expect(await terminals.fit(id, 'krill:s9', 'restore')).toMatchObject({ cols: 132, rows: 43 })
})

test('even a one-row pane is fitted to the smallest size the daemon accepts', async () => {
  const { daemon, terminals, id } = await setup()
  const t = await terminals.open(id, WT.id)
  expect(await terminals.fit(id, t, { cols: 60, rows: 1 })).toEqual({ mode: 'mobile-fit', cols: 60, rows: 2 })
  await terminals.fit(id, t, 'restore')
  await terminals.viewport(id, t, 80, 1)
  expect(daemon.state.sessions[0]).toMatchObject({ cols: 80, rows: 2 })
})

test('can change to the phone size and back even before the list arrives after creating', async () => {
  const { daemon, terminals, id } = await setup()
  daemon.state.holdList = true
  const t = await terminals.open(id, WT.id)
  await terminals.fit(id, t, { cols: 40, rows: 20 })
  expect(daemon.state.sessions[0]).toMatchObject({ cols: 40, rows: 20 })
  expect(await terminals.fit(id, t, 'restore')).toEqual({ mode: 'desktop-fit', cols: 80, rows: 24 })
  expect(daemon.state.sessions[0]).toMatchObject({ cols: 80, rows: 24 })
})

test('when it cannot change to the phone size, the desktop size stays in use', async () => {
  const { daemon, terminals, id } = await setup()
  const t = await terminals.open(id, WT.id)
  await terminals.viewport(id, t, 100, 30)
  daemon.state.refuseSize = true
  await expect(terminals.fit(id, t, { cols: 40, rows: 20 })).rejects.toThrow('size')
  daemon.state.refuseSize = false
  await terminals.viewport(id, t, 120, 40)
  expect(daemon.state.sessions[0]).toMatchObject({ cols: 120, rows: 40 })
})

test('a size changed while disconnected is applied when it attaches again', async () => {
  const { daemon, daemons, terminals, id } = await setup()
  const t = await terminals.open(id, WT.id)
  await daemon.stop()
  await until(() => expect(daemons.get(id)!.state).toBe('disconnected'))
  await terminals.viewport(id, t, 99, 33)
  await daemon.restart()
  await until(() => expect(daemon.state.sessions[0]).toMatchObject({ cols: 99, rows: 33 }))
})

test('the daemon reports both live and ended terminals under the advertised folder', async () => {
  const { daemon, hosts, terminals, id } = await setup()
  await terminals.open(id, WT.id)
  daemon.state.sessions.push(session('s2', { alive: false, title: 'finished' }))
  daemon.send({ type: 'sessions', sessions: daemon.state.sessions })
  await until(async () =>
    expect((await hosts.tree(id))[0]?.worktrees[0]?.terminals).toEqual([
      { id: 'krill:s1', title: 'PowerShell' },
      { id: 'krill:s2', title: 'finished', ended: true },
    ]),
  )
})

test('a change of only the title does not make the list be read again', async () => {
  const { daemon, terminals, id, trees, daemons } = await setup()
  await terminals.open(id, WT.id)
  // The reply and the list that follows it each change the list once. Count only after both.
  await until(() => expect(daemons.get(id)!.sessions.map((x) => x.id)).toEqual(['s1']))
  const before = trees.length
  expect(before).toBeGreaterThan(0)
  daemon.state.sessions[0]!.title = 'Progress 50%'
  daemon.send({ type: 'sessions', sessions: daemon.state.sessions })
  await until(() => expect(daemons.get(id)!.sessions[0]!.title).toBe('Progress 50%'))
  expect(trees).toHaveLength(before)
})

test('revoking the daemon connection tells the watching screens that it ended', async () => {
  const { daemons, terminals, id } = await setup()
  const t = await terminals.open(id, WT.id)
  const got: string[] = []
  await terminals.openStream(
    id,
    t,
    { cols: 80, rows: 24 },
    {
      onSnapshot: () => got.push('screen'),
      onData: () => undefined,
      onResize: () => undefined,
      onEnd: (why) => got.push(`end ${why.reason}`),
    },
  )
  await until(() => expect(got).toEqual(['screen']))
  await daemons.unlink(id)
  expect(got).toEqual(['screen', 'end end'])
  await expect(terminals.input(id, t, 'x')).rejects.toThrow('No Pitter daemon')
})

const SCREEN_ONLY = { platform: 'darwin', terminals: false, screen: { enabled: false } }

test('a screen-only daemon cannot create terminals', async () => {
  const { id, terminals } = await setup(SCREEN_ONLY)
  await expect(terminals.open(id, WT.id)).rejects.toThrow('Could not connect')
})

test('right after a server restart, the screen-only flag is preserved while disconnected', async () => {
  const { daemon, daemons, hosts, store, id } = await setup(SCREEN_ONLY)
  expect(store.daemons.list()).toEqual([expect.objectContaining({ terminals: false })])
  await daemon.stop()
  daemons.stop()
  const again = new DaemonLinks(store, () => undefined, undefined, undefined, tokenBox)
  onTestFinished(() => again.stop())
  await again.start()
  const restarted = new Terminals({ hosts, daemons: again })
  // No hello has arrived yet.
  expect(again.get(id)!.state).not.toBe('connected')
  expect(again.get(id)!.terminals).toBe(false)
  await expect(restarted.open(id, WT.id)).rejects.toThrow('Could not connect')
})

test('deletes the saved value when the daemon says it takes terminals again', async () => {
  const { daemon, daemons, store, terminals, id } = await setup(SCREEN_ONLY)
  expect(store.daemons.list()[0]).toMatchObject({ terminals: false })
  daemon.state.sessions = [session('folder')]
  daemon.state.terminals = undefined
  daemon.drop()
  await until(() => expect(daemons.get(id)!.terminals).toBe(true))
  expect(store.daemons.list()[0]).not.toHaveProperty('terminals')
  expect(await terminals.open(id, WT.id)).toBe('krill:s2')
})

test('only a shell offered by the Windows daemon can be set, and a reset creates with the default options', async () => {
  const { hosts, terminals, daemon, id } = await setup({ windowsShells: ['cmd.exe', 'pwsh.exe'] })
  expect(hosts.setTerminalShell(id, { shell: 'git-bash' })).toBeUndefined()
  expect(hosts.setTerminalShell(id, { shell: 'pwsh.exe' })?.shell).toBe('pwsh.exe')
  await terminals.open(id, WT.id)
  expect(daemon.got.at(-1)).toMatchObject({ type: 'create', windowsShell: 'pwsh.exe' })
  hosts.setTerminalShell(id, { shell: null })
  await terminals.open(id, WT.id)
  expect(daemon.got.at(-1)).not.toHaveProperty('windowsShell')
})
test('passes a POSIX shell registered on the device and its arguments only to new terminals, and resets it', async () => {
  const { hosts, terminals, daemon, id } = await setup({
    platform: 'darwin',
    posixShells: ['/bin/bash', '/bin/zsh'],
  })
  const posix = { file: '/bin/bash', args: ['--rcfile', '/tmp/my file'] }
  expect(hosts.setTerminalShell(id, { shell: null, posix: { file: '/missing' } })).toBeUndefined()
  expect(hosts.setTerminalShell(id, { shell: null, posix })?.posix).toEqual(posix)
  await terminals.open(id, WT.id)
  expect(daemon.got.at(-1)).toMatchObject({ type: 'create', posix })
  hosts.setTerminalShell(id, { shell: null })
  await terminals.open(id, WT.id)
  expect(daemon.got.at(-1)).not.toHaveProperty('posix')
})
test('on a device that supports WSL distributions, reads an existing string setting and passes on a new distribution', async () => {
  const { hosts, terminals, daemon, id, store } = await setup({
    windowsShells: ['wsl.exe'],
    supportsWslDistro: true,
  })
  store.setSetting('terminalShell.' + id, 'wsl.exe')
  expect(hosts.terminalShell(id).shell).toBe('wsl.exe')
  hosts.setTerminalShell(id, { shell: 'wsl.exe', wslDistro: 'Dev Linux' })
  await terminals.open(id, WT.id)
  expect(daemon.got.at(-1)).toMatchObject({ type: 'create', windowsShell: 'wsl.exe', wslDistro: 'Dev Linux' })
})
test('does not save a profile that an older daemon does not support', async () => {
  const { hosts, id } = await setup({ windowsShells: ['wsl.exe'] })
  expect(hosts.setTerminalShell(id, { shell: 'wsl.exe', wslDistro: 'Ubuntu' })).toBeUndefined()
  expect(hosts.setTerminalShell(id, { shell: null, posix: { file: '/bin/zsh' } })).toBeUndefined()
})

test('a lost daemon terminal resumes only on start, keeping its worktree, size and validated argv', async () => {
  const { daemon, daemons, terminals, id } = await setup()
  const ref = { v: 1, type: 'terminal.resume', hostId: id, terminalId: 'krill:old', reqId: 'r' } as const
  const previous = session('old', {
    worktreeId: WT.id,
    cwd: WT.path,
    cols: 101,
    rows: 32,
    gap: true,
  })
  previous.resume = ['codex', 'resume', 'abc']
  const conn = daemons.get(id)!
  conn.sessions = [previous]
  await expect(terminals.resume.handle({ ...ref, action: 'start' })).rejects.toThrow('cannot be resumed')
  previous.alive = false
  expect(await terminals.resume.handle({ ...ref, action: 'check' })).toMatchObject({ available: true })
  expect(daemon.got).toEqual([])
  expect(await terminals.resume.handle({ ...ref, action: 'start' })).toMatchObject({
    made: { terminalId: 'krill:s1', worktreeId: WT.id },
  })
  expect(daemon.got).toEqual([
    expect.objectContaining({
      type: 'create',
      worktreeId: WT.id,
      cwd: WT.path,
      cols: 101,
      rows: 32,
      command: ['codex', 'resume', 'abc'],
    }),
  ])
})

test('launch validates the resume argument before opening the terminal', async () => {
  const { terminals, id, daemon } = await setup()
  await expect(terminals.launch(id, WT.id, ['codex', 'resume', 'bad;command'])).rejects.toThrow()
  expect(daemon.got).toEqual([])
  await terminals.launch(id, WT.id, ['codex', 'resume', 'abc'])
  expect(daemon.got[0]).toMatchObject({ command: ['codex', 'resume', 'abc'] })
})

test('automatic DA1 and OSC status replies neither start nor finish a human draft', async () => {
  const { terminals, id } = await setup()
  const writes: string[] = []
  const send = () =>
    terminals.drafts.send(
      id,
      'krill:folder',
      true,
      new AbortController().signal,
      async () => {},
      async () => {
        writes.push('sent')
      },
    )
  for (const reply of ['\x1b[?61;4c', PROGRAM_STATUS_REPLY])
    await terminals.input(id, 'krill:folder', reply, 'automatic')
  expect(await send()).toMatchObject({ ok: true })
  await terminals.input(id, 'krill:folder', 'draft')
  const waiting = send()
  await terminals.input(id, 'krill:folder', PROGRAM_STATUS_REPLY, 'automatic')
  expect(writes).toHaveLength(1)
  await terminals.input(id, 'krill:folder', '\r')
  await waiting
  expect(writes).toHaveLength(2)
})

test('linked daemon terminals show the parent and notify it once on shell exit', async () => {
  const { daemon, terminals, hosts, id, daemons } = await setup()
  daemon.state.sessions = [
    session('parent', { worktreeId: WT.id, agent: { state: 'working', at: 1 } }),
    session('child', { worktreeId: WT.id }),
  ]
  daemon.send({ type: 'sessions', sessions: daemon.state.sessions })
  await until(() => expect(daemons.get(id)?.sessions).toHaveLength(2))
  terminals.setParent(id, 'krill:child', 'krill:parent')
  expect((await hosts.tree(id))[0]?.worktrees[0]?.terminals.at(-1)).toMatchObject({ parentTerminalId: 'krill:parent' })
  daemon.state.sessions[1]!.alive = false
  daemon.send({ type: 'sessions', sessions: daemon.state.sessions })
  daemon.send({ type: 'sessions', sessions: daemon.state.sessions })
  await until(() =>
    expect(daemon.got.filter((m) => m.type === 'input')).toEqual([
      { type: 'input', id: 'parent', automatic: 'note', data: '[child child] done ' },
    ]),
  )
})

test('provider locks cover startup, live sessions and failures but never the parent of a fork', async () => {
  const { terminals, id, daemon, daemons } = await setup()
  const busy = () => terminals.providerBusy(id, 'codex', 'abc')
  await expect(terminals.launch(id, 'unknown', ['codex', 'resume', 'abc'])).rejects.toThrow()
  expect(await busy()).toBe(false)
  const request = terminals.launch(id, WT.id, ['codex', 'resume', 'abc'])
  expect(await busy()).toBe(true)
  await expect(terminals.launch(id, WT.id, ['codex', 'resume', 'abc'])).rejects.toThrow('already open')
  await request
  const conn = daemons.get(id)!
  const t = session('resumed', { cwd: WT.path })
  t.resume = ['codex', 'resume', 'abc']
  conn.sessions = [t]
  expect(await busy()).toBe(true)
  expect(await terminals.providerBusy(id, 'claude', 'abc')).toBe(false)
  await expect(terminals.launch(id, WT.id, ['codex', 'resume', 'abc'])).rejects.toThrow('already open')
  await terminals.launch(id, WT.id, ['codex', 'fork', 'abc'])
  expect(daemon.got.at(-1)).toMatchObject({ command: ['codex', 'fork', 'abc'] })
  t.alive = false
  conn.sessions = [t]
  expect(await busy()).toBe(false)
  await expect(terminals.providerBusy('unknown', 'codex', 'abc')).rejects.toThrow()
})
