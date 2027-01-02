import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, test, vi } from 'vitest'
import { DaemonError } from '../src/errors.js'
import type { HostHello } from '../src/host/client.js'
import { SessionManager } from '../src/session-manager.js'
import { discardHolderScope, loadScope } from '../src/session-scope.js'
import type { SavedSession } from '../src/session-types.js'

const { newScope, sweepLostHolders, terminalEnv } = vi.hoisted(() => ({
  newScope: vi.fn<() => Promise<string | undefined>>(),
  sweepLostHolders: vi.fn<() => Promise<void>>(),
  terminalEnv: vi.fn((base: NodeJS.ProcessEnv, _scope?: string) => base),
}))
vi.mock('../src/host/sweep.js', () => ({
  newScope,
  terminalEnv,
  sweepLostHolders,
  isScope: (value: unknown) => typeof value === 'string' && value.startsWith('fake-scope-'),
}))
vi.mock('../src/shells.js', () => {
  const shell = { file: '/bin/sh', args: [] }
  return {
    defaultShell: async () => shell,
    posixShells: () => [shell.file],
    windowsShells: () => new Map([['shell', shell]]),
    shellEnv: () => ({ TERM: 'xterm-256color' }),
  }
})

type Command = { op: string; scopeDir?: string; meta?: string }

class FakeHolder extends EventEmitter {
  hello: HostHello
  spawn = vi.fn(async (_cmd: Command) => ({ pid: 123 }))
  call = vi.fn(async (cmd: Command) => {
    if (cmd.op === 'spawn') return this.spawn(cmd)
    if (cmd.op === 'getReplayBuffer') return { dataBase64: '', truncated: false, total: 0 }
    return {}
  })
  write = vi.fn()
  constructor(pid: number, scopeCleanup?: true) {
    super()
    this.hello = { pid, holder: true, scopeCleanup, nextPtyId: 1, sessions: [], exitedSessions: [] }
  }
}

let holder: FakeHolder
vi.mock('../src/host/generations.js', () => ({
  Generations: class {
    private readonly activeHolder = holder
    hosts = new Map([[holder.hello.pid, holder]])
    constructor(_opts: unknown, watch: (h: FakeHolder) => void) {
      watch(this.activeHolder)
    }
    async open() {}
    async drain() {}
    async active() {
      return this.activeHolder
    }
    destroy() {
      this.activeHolder.removeAllListeners()
    }
  },
}))

beforeEach(() => {
  holder = new FakeHolder(901, true)
  newScope.mockReset().mockResolvedValue('fake-scope-first')
  sweepLostHolders.mockReset().mockResolvedValue(undefined)
  terminalEnv.mockClear()
})

type OnFinished = (fn: () => void) => void

function fixture(onFinished: OnFinished) {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-scope-'))
  const managers: SessionManager[] = []
  onFinished(() => {
    for (const manager of managers) manager.destroy()
    rmSync(dir, { recursive: true, force: true })
  })
  const open = async () => {
    const manager = await SessionManager.open({
      dir,
      binary: 'unused',
      onHostLost: () => {},
      readForeground: async () => null,
    })
    managers.push(manager)
    return manager
  }
  const create = (manager: SessionManager) => manager.create({ cwd: dir, cols: 80, rows: 24 })
  const folder = (id: string) => join(dir, 'sessions', id)
  const read = (sessionDir: string): SavedSession => JSON.parse(readFileSync(join(sessionDir, 'session.json'), 'utf8'))
  return { open, create, folder, read }
}

const scopeFile = (dir: string, { hostPid, ptyId }: SavedSession) => join(dir, `session.scope.${hostPid}.${ptyId}`)

test(
  'persists the private scope before launch and clears it before acknowledging a normal exit',
  { concurrent: false },
  async ({ onTestFinished }) => {
    const { open, create, folder, read } = fixture(onTestFinished)
    const manager = await open()
    const beforeLaunch = vi.fn()
    holder.spawn.mockImplementationOnce(async ({ scopeDir, meta }) => {
      const saved = read(scopeDir!)
      beforeLaunch(saved.pid, loadScope(scopeDir!, saved), meta)
      return { pid: 123 }
    })
    const session = await create(manager)
    const dir = folder(session.id)
    const saved = read(dir)
    expect(beforeLaunch).toHaveBeenCalledExactlyOnceWith(0, 'fake-scope-first', expect.any(String))
    expect(holder.spawn.mock.calls[0]![0].meta).not.toContain('fake-scope-first')
    expect(terminalEnv).toHaveBeenCalledExactlyOnceWith({ TERM: 'xterm-256color' }, 'fake-scope-first')
    expect(saved).not.toHaveProperty('scope')
    expect(session).not.toHaveProperty('scope')
    expect(manager.list()[0]).not.toHaveProperty('scope')
    const path = scopeFile(dir, saved)
    if (process.platform !== 'win32') expect(statSync(path).mode & 0o777).toBe(0o600)

    const acknowledged = vi.fn()
    holder.call.mockImplementationOnce(async ({ op }) => {
      acknowledged(op, existsSync(path), read(dir))
      return {}
    })
    holder.emit('exit', saved.ptyId, 7)
    expect(acknowledged).toHaveBeenCalledExactlyOnceWith(
      'ackExit',
      false,
      expect.objectContaining({ alive: false, exitCode: 7 }),
    )
    expect(sweepLostHolders).not.toHaveBeenCalled()
  },
)

test('clears the scope before sending user close commands', { concurrent: false }, async ({ onTestFinished }) => {
  const { open, create, folder, read } = fixture(onTestFinished)
  const manager = await open()
  const { id } = await create(manager)
  const dir = folder(id)
  const file = scopeFile(dir, read(dir))
  const closeSteps = vi.fn()
  const checkStep = async ({ op }: Command) => {
    closeSteps(op, existsSync(file))
    return {}
  }
  holder.call.mockImplementationOnce(checkStep).mockImplementationOnce(checkStep)
  await manager.close(id)
  expect(closeSteps.mock.calls).toEqual([
    ['terminateJob', false],
    ['dispose', false],
  ])
  expect(manager.list()).toEqual([])
  expect(sweepLostHolders).not.toHaveBeenCalled()
})

test(
  'sweeps the missing holder before starting a replacement shell',
  { concurrent: false },
  async ({ onTestFinished }) => {
    const { open, create, folder, read } = fixture(onTestFinished)
    const first = await open()
    const keep = await create(first)
    first.preference(keep.id, 'keep', true)
    first.destroy()
    const dir = folder(keep.id)
    const old = read(dir)
    holder = new FakeHolder(902, true)
    newScope.mockResolvedValue('fake-scope-second')
    const second = await open()
    await vi.waitFor(() => expect(second.list()[0]?.pid).toBe(123))
    expect(sweepLostHolders).toHaveBeenCalledExactlyOnceWith([{ hostPid: old.hostPid, scope: 'fake-scope-first' }])
    expect(sweepLostHolders.mock.invocationCallOrder[0]).toBeLessThan(holder.spawn.mock.invocationCallOrder[0]!)
    expect(existsSync(scopeFile(dir, old))).toBe(false)
    expect(loadScope(dir, read(dir))).toBe('fake-scope-second')
  },
)

test(
  'does not sweep a session whose holder still answers without the terminal',
  { concurrent: false },
  async ({ onTestFinished }) => {
    const { open, create } = fixture(onTestFinished)
    const first = await open()
    await create(first)
    first.destroy()
    const reopened = await open()
    expect(reopened.list()[0]).toMatchObject({ alive: false, gap: true })
    expect(sweepLostHolders).not.toHaveBeenCalled()
  },
)

test(
  'a detached session that exited normally stays out of a later sweep',
  { concurrent: false },
  async ({ onTestFinished }) => {
    const { open, create, folder, read } = fixture(onTestFinished)
    const first = await open()
    const { id } = await create(first)
    first.destroy()
    const dir = folder(id)
    const saved = read(dir)
    const path = scopeFile(dir, saved)
    discardHolderScope(dir, saved.hostPid + 1, saved.ptyId)
    expect(existsSync(path)).toBe(true)
    writeFileSync(path, JSON.stringify({ ...saved, scope: 'fake-scope-first', ptyId: saved.ptyId + 1 }))
    discardHolderScope(dir, saved.hostPid, saved.ptyId)
    expect(existsSync(path)).toBe(true)
    expect(loadScope(dir, saved)).toBeUndefined()
    writeFileSync(path, JSON.stringify({ ...saved, scope: 'fake-scope-first' }))
    discardHolderScope(dir, saved.hostPid, saved.ptyId)
    expect(existsSync(path)).toBe(false)
    holder = new FakeHolder(902, true)
    await open()
    expect(sweepLostHolders).not.toHaveBeenCalled()
  },
)

test(
  'a timed-out keep attempt ends without claiming a replacement shell started',
  { concurrent: false },
  async ({ onTestFinished }) => {
    const { open, create, folder, read } = fixture(onTestFinished)
    const first = await open()
    const { id } = await create(first)
    first.preference(id, 'keep', true)
    first.destroy()
    holder = new FakeHolder(902, true)
    holder.spawn.mockRejectedValue(new DaemonError('host_timeout', 'Synthetic timeout'))
    const second = await open()
    await vi.waitFor(() => expect(second.list()[0]).toMatchObject({ alive: false, recoveryError: 'host_timeout' }))
    expect(holder.spawn).toHaveBeenCalledTimes(1)
    expect(read(folder(id))).toMatchObject({ alive: false, ptyId: 0 })
    expect(existsSync(join(folder(id), 'session.scope.902.1'))).toBe(false)
  },
)

test(
  'keeps the provisional scope if the holder disconnects during spawn',
  { concurrent: false },
  async ({ onTestFinished }) => {
    const { open, create } = fixture(onTestFinished)
    const manager = await open()
    holder.spawn.mockRejectedValueOnce(new DaemonError('host_lost', 'Synthetic disconnect'))
    await expect(create(manager)).rejects.toMatchObject({ failure: 'host_lost' })
    manager.destroy()
    holder = new FakeHolder(902, true)
    await open()
    expect(sweepLostHolders).toHaveBeenCalledExactlyOnceWith([{ hostPid: 901, scope: 'fake-scope-first' }])
  },
)

test(
  'an older holder launches a terminal without private cleanup state',
  { concurrent: false },
  async ({ onTestFinished }) => {
    const { open, create, folder, read } = fixture(onTestFinished)
    holder = new FakeHolder(901)
    const first = await open()
    const { id } = await create(first)
    expect(newScope).not.toHaveBeenCalled()
    expect(holder.spawn.mock.calls[0]![0]).not.toHaveProperty('scopeDir')
    expect(loadScope(folder(id), read(folder(id)))).toBeUndefined()
  },
)
