import { TitleStatus } from '../src/title-status.js'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, describe, test, vi } from 'vitest'
import { formatProgramStatus } from '@pitter/protocol'
import { SessionManager } from '../src/session-manager.js'
import { SessionLog } from '../src/session-log.js'
import { recoveryWindow } from '../src/keep.js'

// Only the transport is substituted. Session files, replays and xterm use the normal manager.
const spawn = vi.fn(async (_command: object) => ({ pid: 123 }))
const host = Object.assign(new EventEmitter(), {
  hello: { pid: 901, sessions: [], exitedSessions: [], nextPtyId: 1, holder: true },
  call: async (cmd: { op: string }) => (cmd.op === 'spawn' ? spawn(cmd) : {}),
  write: vi.fn(),
})
vi.mock('../src/host/generations.js', () => ({
  Generations: class {
    hosts = new Map([[901, host]])
    constructor(_opts: unknown, watch: (h: typeof host) => void) {
      watch(host)
    }
    async open() {}
    async drain() {}
    async active() {
      return host
    }
    destroy() {
      host.removeAllListeners()
    }
  },
}))
vi.mock('../src/shells.js', () => ({
  posixShells: () => ['/bin/sh'],
  windowsShells: () => new Map([['shell', { file: '/bin/sh', args: [] }]]),
  defaultShell: async () => ({ file: '/bin/sh', args: [] }),
  shellEnv: () => ({}),
}))

const managers: SessionManager[] = []
const folders: string[] = []
afterEach(() => {
  for (const m of managers.splice(0)) m.destroy()
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true })
  vi.useRealTimers()
  spawn.mockReset()
  host.write.mockClear()
})
async function open(dir: string) {
  const manager = await SessionManager.open({ dir, binary: 'unused', onHostLost: () => {} })
  managers.push(manager)
  return manager
}
async function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'synthetic-keep-'))
  folders.push(dir)
  const manager = await open(dir)
  const session = await manager.create({
    cwd: dir,
    cols: 73,
    rows: 12,
    shell: { file: '/bin/sh', args: ['-c', 'never repeat'] },
  })
  const folder = join(dir, 'sessions', session.id)
  const path = join(folder, 'session.json')
  const read = () => JSON.parse(readFileSync(path, 'utf8'))
  const output = async (text: string) => {
    host.emit('data', read().ptyId, Buffer.from(text))
    return manager.history(session.id, 100)
  }
  return { dir, manager, id: session.id, folder, path, read, output }
}

describe('synthetic holder', { concurrent: false }, () => {
  test('lost keep sessions get the same shell, size and cwd with a divider and an independent byte counter', async () => {
    const { dir, manager, folder, id, read, path, output } = await fixture()
    await output('old screen\x1b]7501;state=working\x07')
    manager.preference(id, 'keep', true)
    const other = await manager.create({ cwd: dir, cols: 50, rows: 8, shell: { file: '/bin/sh', args: [] } })
    manager.destroy()
    writeFileSync(path, JSON.stringify({ ...read(), resume: ['codex', 'resume', 'ignored'] }))
    spawn.mockClear()
    const next = await open(dir)
    await vi.waitFor(() => expect(read().pid).toBe(123))
    expect(spawn).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ file: '/bin/sh', args: [], cwd: dir, cols: 73, rows: 12 }),
    )
    expect(next.list().find((s) => s.id === other.id)?.alive).toBe(false)
    expect(read().resume).toBeUndefined()
    host.emit('data', read().ptyId, Buffer.from('fresh'))
    const text = (await next.history(id, 100)).lines.join('\n')
    expect(text).toMatch(/old screen[\s\S]*New shell[\s\S]*fresh/)
    expect(next.list().find((s) => s.id === id)?.agent).toBeUndefined()
    expect(SessionLog.open(folder).outputBytes).toBe(5)
    expect(host.write).not.toHaveBeenCalled()
  })

  test('retries with bounded backoff and records the terminal failure across restarts', async () => {
    const { dir, manager, id, read } = await fixture()
    manager.preference(id, 'keep', true)
    manager.destroy()
    vi.useFakeTimers()
    spawn.mockClear().mockRejectedValue(new Error('synthetic failure'))
    const next = await open(dir)
    await vi.advanceTimersByTimeAsync(100)
    expect(spawn).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1399)
    expect(spawn).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(100)
    expect(spawn).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(3000)
    expect(spawn).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(recoveryWindow)
    expect(next.list()[0]).toMatchObject({ alive: false, recoveryError: 'start_failed' })
    expect(read().alive).toBe(false)
    const calls = spawn.mock.calls.length
    await vi.advanceTimersByTimeAsync(recoveryWindow)
    expect(spawn).toHaveBeenCalledTimes(calls)
  })

  test.each([
    ['Claude Code', 'claude-code'],
    ['Codex', 'codex'],
  ])('title hints for %s are opt-in, delayed, and subordinate to explicit reports', async (name, app) => {
    const { manager, id, output, read } = await fixture()
    const title = '\x1b]2;⠋ ' + name + '\x07'
    await output(title)
    expect(manager.list()[0]?.agent).toBeUndefined()
    manager.preference(id, 'detectTitle', true)
    await output('\x1b]2;unrelated\x07')
    expect(manager.list()[0]?.agent).toBeUndefined()
    await output(title)
    expect(manager.list()[0]?.agent).toBeUndefined()
    await vi.waitFor(() => expect(manager.list()[0]?.agent).toMatchObject({ state: 'working', app }), { timeout: 3500 })
    expect(read().status).toBeUndefined()
    manager.write(id, 'test', 'note')
    expect(host.write).not.toHaveBeenCalled()
    await output(formatProgramStatus({ state: 'blocked', app: 'pitter' }))
    expect(manager.list()[0]?.agent).toMatchObject({ state: 'blocked', app: 'pitter' })
    await output(formatProgramStatus({ state: 'clear' }))
    manager.preference(id, 'detectTitle', false)
    expect(manager.list()[0]?.agent).toBeUndefined()
    await output(formatProgramStatus({ state: 'working', id: 'worker', progress: 28 }))
    expect(manager.list()[0]?.agent).toMatchObject({ state: 'working', progress: 28 })
  })

  test('an explicit opt-out during backoff cancels the next attempt', async () => {
    const { dir, manager, id } = await fixture()
    manager.preference(id, 'keep', true)
    manager.destroy()
    vi.useFakeTimers()
    spawn.mockClear().mockRejectedValue(new Error('synthetic failure'))
    const next = await open(dir)
    await vi.advanceTimersByTimeAsync(100)
    next.preference(id, 'keep', false)
    await vi.advanceTimersByTimeAsync(recoveryWindow)
    expect(spawn).toHaveBeenCalledTimes(1)
    expect(next.list()[0]).toMatchObject({ alive: false, keep: false })
  })

  test('a lost full-screen program remains readable above the new prompt in the viewer snapshot', async () => {
    const { dir, manager, id, output } = await fixture()
    await output('\x1b[?1049h\x1b[Hprevious page\x1b]2;unfinished')
    manager.preference(id, 'keep', true)
    manager.destroy()
    const next = await open(dir)
    await vi.waitFor(() => expect(next.list()[0]?.pid).toBe(123))
    let snapshot = ''
    await next.attach(id, {
      snapshot: (s) => {
        snapshot = s.serialized
      },
      data: () => {},
      resize: () => {},
      exit: () => {},
    })
    expect(snapshot).toMatch(/previous page[\s\S]*New shell/)
  })

  test('title detection ignores transient and ambiguous matches and cancels pending timers', () => {
    vi.useFakeTimers()
    const changed = vi.fn()
    const status = new TitleStatus(changed)
    status.observe('⠋ Codex')
    vi.advanceTimersByTime(1999)
    status.observe('⠋ Codex project')
    vi.advanceTimersByTime(2000)
    expect(changed).not.toHaveBeenCalled()
    status.observe('Claude Code - Waiting for approval')
    vi.advanceTimersByTime(2000)
    expect(status.current).toMatchObject({ state: 'blocked', app: 'claude-code' })
    status.observe('⠸ Codex')
    status.reset()
    vi.advanceTimersByTime(2000)
    expect(status.current).toBeUndefined()
  })
})
