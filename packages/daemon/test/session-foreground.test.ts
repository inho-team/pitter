import { afterEach, expect, describe, test, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { createHmac } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { SessionManager } from '../src/session-manager.js'
import { foregroundInterval, shellRoot, type ForegroundReader } from '../src/session-foreground.js'
import { reportedDirectory } from '../src/reported-directory.js'
import { pickShell } from '../src/shells.js'

const PID = 123
const PTY = 1
const HOST = 901
const shell = { pid: PID, name: 'sh', argv: ['/bin/sh'], cwd: null }
const job = { pid: 234, name: 'build', argv: ['build', '--token', 'example-secret'], cwd: null }
const status = (state: string) => `\x1b]7501;state=${state}\x07`
const windows = process.platform === 'win32'
const directory = windows ? 'C:\\tests\\space here' : '/tests/space here'
const directoryUri = windows ? '/C:/tests/space%20here' : '/tests/space%20here'

const holder = Object.assign(new EventEmitter(), {
  hello: { pid: HOST, sessions: [] as object[], exitedSessions: [], nextPtyId: PTY, holder: true },
  outputBytes: 0,
  write: vi.fn(),
  async call({ op }: { op: string }) {
    if (op === 'spawn') return { pid: PID }
    if (op === 'getReplayBuffer') return { dataBase64: '', truncated: false, total: this.outputBytes }
    return {}
  },
})
vi.mock('../src/host/generations.js', () => ({
  Generations: class {
    hosts = new Map([[HOST, holder]])
    constructor(_options: unknown, watch: (host: typeof holder) => void) {
      watch(holder)
    }
    async open() {}
    async drain() {}
    async active() {
      return holder
    }
    destroy() {
      holder.removeAllListeners()
    }
  },
}))

const managers: SessionManager[] = []
const folders: string[] = []
afterEach(() => {
  for (const manager of managers.splice(0)) manager.destroy()
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true })
  holder.hello.nextPtyId = PTY
  holder.hello.sessions = []
  holder.outputBytes = 0
  holder.write.mockClear()
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

const advance = (ms = 510) => vi.advanceTimersByTimeAsync(ms)

async function fixture() {
  vi.useFakeTimers()
  vi.stubEnv('PITTER_FOREGROUND_MS', '500')
  const dir = mkdtempSync(join(tmpdir(), 'foreground-test-'))
  folders.push(dir)
  const read = vi.fn<ForegroundReader>().mockResolvedValue(job)
  const open = async () => {
    const manager = await SessionManager.open({ dir, binary: 'unused', readForeground: read, onHostLost: () => {} })
    managers.push(manager)
    return manager
  }
  const manager = await open()
  const { id } = await manager.create({ cwd: dir, cols: 80, rows: 24, shell: { file: '/bin/sh', args: [] } })
  const output = async (text: string, destination = manager) => {
    const bytes = Buffer.from(text)
    holder.outputBytes += bytes.length
    holder.emit('data', PTY, bytes)
    const history = destination.history(id, 100)
    await advance(20)
    await history
  }
  return { manager, id, read, output, open, file: join(dir, 'sessions', id, 'session.json') }
}

test.each([
  'file://elsewhere/path',
  'file://localbox/path%',
  'file://localbox//path',
  'file://localbox/%2Fpath',
  'file://localbox/%5Cpath',
  'file://localbox/path%00',
  'file://localbox/%C2%85',
  'file://localbox/path?query',
  'file://localbox:888/path',
  'file://user@localbox/path',
  'file:relative',
])('rejects an invalid or nonlocal directory report %s', (report) => {
  expect(reportedDirectory(report, 'localbox', 'linux')).toBeUndefined()
})

test('accepts URI-encoded local POSIX and Windows directories', () => {
  expect(reportedDirectory('file://LOCALBOX/a/b%20c', 'localbox', 'linux')).toBe('/a/b c')
  expect(reportedDirectory('kitty-shell-cwd://localbox/%23test', 'localbox', 'darwin')).toBe('/#test')
  expect(reportedDirectory('file://localbox/D%3A/a%20b', 'localbox', 'win32')).toBe('D:\\a b')
  expect(reportedDirectory('file://localbox/a/b', 'localbox', 'win32')).toBeUndefined()
})

test('recognizes interactive shell roots and rejects command invocations', async () => {
  for (const argv of [
    ['/bin/bash', '-ic', 'echo hello'],
    ['/bin/zsh', '-c', 'echo hello'],
    ['fish', '--command=build'],
    ['nu', '-C', 'build'],
    ['sh', './script.sh'],
    ['pwsh.exe', '-NoExit', '-Command', 'Invoke-Something'],
    ['cmd.exe', '/c', 'dir'],
    ['program'],
    [],
  ])
    expect(shellRoot(argv)).toBe(false)
  expect(shellRoot(['/bin/bash', '--login', '-i'])).toBe(true)
  expect(shellRoot(['-zsh'])).toBe(true)
  expect(shellRoot(['pwsh.exe', '-NoLogo'])).toBe(true)
  const profile = await pickShell(async () => true)
  expect(shellRoot([profile.file, ...profile.args])).toBe(true)
  const cmd = await pickShell(async () => false)
  expect(shellRoot([cmd.file, ...cmd.args])).toBe(true)
})

describe('polling a live terminal', { concurrent: false }, () => {
  test('publishes sanitized facts and uses a local report when the OS cannot read the directory', async () => {
    const { manager, read, output, file } = await fixture()
    const changed = vi.fn()
    manager.onChange(changed)
    const cwd = `\x1b]7;kitty-shell-cwd://${hostname()}${directoryUri}\x1b\\`
    await output(cwd.slice(0, -1))
    await output(cwd.slice(-1) + '\x1b]7;file://elsewhere/ignored\x07')
    await advance()
    expect(manager.list()[0]).toMatchObject({
      foreground: { pid: job.pid, name: job.name, cwd: directory },
      lastCwd: directory,
    })
    expect(manager.list()[0]!.foreground!.argv.join(' ')).not.toContain('example-secret')
    expect(readFileSync(file, 'utf8')).not.toContain('example-secret')
    changed.mockClear()
    await advance()
    expect(changed).not.toHaveBeenCalled()

    const osCwd = windows ? 'C:\\os' : '/os'
    read.mockResolvedValue({ ...job, cwd: osCwd })
    await advance()
    expect(manager.list()[0]).toMatchObject({ foreground: { cwd: osCwd }, lastCwd: osCwd })
    expect(changed).toHaveBeenCalledOnce()
    read.mockRejectedValue(new Error('process went away'))
    await advance()
    expect(manager.list()[0]).toMatchObject({ foreground: null, lastCwd: osCwd })
  })

  test('a root shell return clears both kinds of status and survives replay', async () => {
    const { manager, id, read, output, open, file } = await fixture()
    manager.preference(id, 'detectTitle', true)
    await output('\x1b]133;A\x07\x1b]2;Codex | Approval required\x07')
    await advance(2100)
    expect(manager.list()[0]?.agent?.state).toBe('blocked')
    await output(status('working'))
    expect(manager.list()[0]?.agent?.state).toBe('working')
    const resume = ['codex', 'resume', 'example-session']
    const { resumeKey } = JSON.parse(readFileSync(file, 'utf8')) as { resumeKey: string }
    const payload = JSON.stringify([Date.now(), resume])
    const mac = createHmac('sha256', resumeKey).update(payload).digest('hex')
    await output(`\x1b]7577;${mac};${payload}\x07`)
    read.mockResolvedValue(shell)
    await advance()
    expect(manager.list()[0]).toMatchObject({
      pid: PID,
      foreground: { pid: PID, name: shell.name },
      agentInputGuard: true,
      resume,
    })
    expect(manager.list()[0]?.agent).toBeUndefined()
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    expect(saved).not.toHaveProperty('status')
    expect(saved).toMatchObject({ hostPid: HOST, ptyId: PTY, pid: PID, resume })
    expect(holder.write).not.toHaveBeenCalled()
    manager.write(id, 'typed')
    manager.write(id, 'automatic note', 'note')
    expect(holder.write).toHaveBeenCalledExactlyOnceWith(PTY, Buffer.from('typed'))

    manager.destroy()
    holder.hello.sessions.push({ pid: PID, ptyId: PTY, cols: 80, rows: 24 })
    const restored = await open()
    expect(restored.list()[0]).toMatchObject({
      foreground: { pid: PID, name: shell.name },
      agentInputGuard: true,
      resume,
    })
    await advance(2200)
    expect(restored.list()[0]?.agent).toBeUndefined()
    expect(restored.list()[0]?.agentInputGuard).toBe(true)
    await output('\x1b]133;A\x07', restored)
    expect(restored.list()[0]?.agentInputGuard).toBeUndefined()
  })

  test('waits for an in-flight sample and ignores it if its terminal ended', async () => {
    const { manager, read } = await fixture()
    expect(foregroundInterval('250')).toBe(250)
    for (const value of ['', '0', '-1', '250.1', 'junk', '2147483648']) expect(foregroundInterval(value)).toBe(500)
    let reply!: (sample: Awaited<ReturnType<ForegroundReader>>) => void
    read.mockReturnValueOnce(new Promise((resolve) => (reply = resolve)))
    await advance(499)
    expect(read).not.toHaveBeenCalled()
    await advance(1)
    expect(read).toHaveBeenCalledExactlyOnceWith(PID)
    await advance(2000)
    expect(read).toHaveBeenCalledTimes(1)
    holder.emit('exit', PTY, 0)
    reply(job)
    await advance()
    expect(manager.list()[0]).toMatchObject({ alive: false, exitCode: 0 })
    expect(manager.list()[0]?.foreground).toBeUndefined()
    expect(read).toHaveBeenCalledTimes(1)
  })

  test('a shell sample keeps a new program report that arrived during the lookup', async () => {
    const { manager, read, output } = await fixture()
    await advance()
    let reply!: (sample: Awaited<ReturnType<ForegroundReader>>) => void
    read.mockReturnValueOnce(new Promise((resolve) => (reply = resolve)))
    await advance()
    await output(status('blocked'))
    reply(shell)
    await advance(20)
    expect(manager.list()[0]?.agent?.state).toBe('blocked')
    await advance()
    expect(manager.list()[0]?.foreground?.pid).toBe(job.pid)
    expect(manager.list()[0]?.agent?.state).toBe('blocked')
  })
})
