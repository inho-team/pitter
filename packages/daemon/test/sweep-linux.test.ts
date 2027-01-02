import { endianness } from 'node:os'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { linuxSnapshot, linuxStamp, sameLinuxProcess } from '../src/host/sweep-linux.js'
import type { SweepProcess } from '../src/host/sweep-types.js'

const proc = vi.hoisted(() => ({
  close: vi.fn<() => Promise<void>>(),
  open: vi.fn<(path: string, flags: number) => Promise<{ fd: number; close(): Promise<void> }>>(),
  read: vi.fn<(path: string, encoding?: string) => Promise<string | Buffer>>(),
  readdir: vi.fn<(path: string) => Promise<string[]>>(),
  getuid: vi.fn<() => number | undefined>(),
  geteuid: vi.fn<() => number | undefined>(),
}))

vi.mock('node:process', () => ({ default: { pid: 123, arch: 'x64', getuid: proc.getuid, geteuid: proc.geteuid } }))
vi.mock('node:fs/promises', () => ({ open: proc.open, readFile: proc.read, readdir: proc.readdir }))

const scope = '500-0123456789abcdef0123456789abcdef'
const oldest = 500
const scopes = new Set([scope])
const names: string[] = []
const files = new Map<string, string | Buffer | (() => Buffer)>()

function path(pid: number, file: string): string {
  return `/proc/self/fd/${pid + 1000}/${file}`
}

function identity(pid: number, { started = 500, parent = 1, state = 'S' } = {}): string {
  const ignored = Array(17).fill(0).join(' ')
  return `${pid} (example) with\nspaces) ${state} ${parent} ${ignored} ${started} 0\n`
}

function addProcess(
  pid: number,
  {
    started = 500,
    parent = 1,
    state = 'S',
    uids = '1000\t1000\t1000\t1000',
    environment = `PITTER_SCOPE=${scope}\0`,
  } = {},
) {
  names.push(String(pid))
  files.set(path(pid, 'stat'), identity(pid, { started, parent, state }))
  files.set(path(pid, 'status'), `Name:\texample\nUid:\t${uids}\n`)
  files.set(path(pid, 'environ'), Buffer.from(environment))
}

function auxv(frequency: bigint) {
  const bytes = Buffer.alloc(48)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const littleEndian = endianness() === 'LE'
  view.setBigUint64(0, 6n, littleEndian)
  view.setBigUint64(8, 4096n, littleEndian)
  view.setBigUint64(16, 17n, littleEndian)
  view.setBigUint64(24, frequency, littleEndian)
  return bytes
}

describe('Linux scoped process discovery', { concurrent: false }, () => {
  beforeEach(() => {
    names.length = 0
    files.clear()
    files.set('/proc/self/status', 'Name:\texample\nNSpid:\t123\n')
    proc.close.mockReset().mockResolvedValue(undefined)
    proc.getuid.mockReset().mockReturnValue(1000)
    proc.geteuid.mockReset().mockReturnValue(1000)
    proc.readdir.mockReset().mockImplementation(async () => [...names])
    proc.open.mockReset().mockImplementation(async (directory) => {
      const name = directory.match(/^\/proc\/(\d+)$/)?.[1]
      if (!name || !names.includes(name)) throw new Error('ENOENT')
      return { fd: Number(name) + 1000, close: proc.close }
    })
    proc.read.mockReset().mockImplementation(async (file) => {
      const value = files.get(file)
      if (value === undefined) throw new Error('ENOENT')
      if (typeof value === 'function') return value()
      return typeof value === 'string' ? value : Buffer.from(value)
    })
  })

  test('converts uptime to the tick rate in the Linux auxiliary vector', async () => {
    files.set('/proc/self/auxv', auxv(250n))
    files.set('/proc/uptime', '12.03 47.27\n')
    expect(await linuxStamp()).toBe(3007)
    files.set('/proc/uptime', '12.04 47.27\n')
    expect(await linuxStamp()).toBe(3010)
  })

  test.each([
    ['invalid uptime', 'invalid', 100n],
    ['zero uptime', '0.00 0.00\n', 100n],
    ['zero rate', '5.00 0.00\n', 0n],
    ['unsafe ticks', '9007199254740991.99 0.00\n', 100n],
  ] as const)('does not stamp a process scope with %s', async (_case, uptime, rate) => {
    files.set('/proc/self/auxv', auxv(rate))
    files.set('/proc/uptime', uptime)
    expect(await linuxStamp()).toBeUndefined()
  })

  test('skips cleanup if procfs describes a different PID namespace', async () => {
    files.set('/proc/self/status', 'NSpid:\t404\t123\n')
    expect(await linuxSnapshot(scopes, oldest)).toEqual([])
    expect(proc.readdir).not.toHaveBeenCalled()
  })

  test('recognizes exact markers without returning any unrelated environment entries', async () => {
    addProcess(200, { environment: `OTHER=placeholder\0PITTER_SCOPE=${scope}\0` })
    addProcess(201, { parent: 200, environment: `PITTER_RUNTIME=1\0PITTER_SCOPE=${scope}\0` })
    addProcess(202, { parent: 200, environment: 'PITTER_SCOPE_EXTRA=example\0OTHER=PITTER_RUNTIME=1\0' })
    expect(await linuxSnapshot(scopes, oldest)).toEqual([
      { pid: 200, ppid: 1, started: 500, runtime: false, scope },
      { pid: 201, ppid: 200, started: 500, runtime: true },
      { pid: 202, ppid: 200, started: 500, runtime: false },
    ])
    expect(proc.close).toHaveBeenCalledTimes(3)
  })

  test.each([
    `PITTER_SCOPE=${scope}-suffix\0`,
    `PITTER_SCOPE=${scope}\0PITTER_SCOPE=${scope}\0`,
    'PITTER_SCOPE=\0',
    'PITTER_RUNTIME=0\0',
    `PITTER_SCOPE=${scope}`,
  ])('protects a process with a foreign or ambiguous marker (%j)', async (environment) => {
    addProcess(200, { environment })
    expect(await linuxSnapshot(scopes, oldest)).toEqual([
      { pid: 200, ppid: 1, started: 500, runtime: false, protected: true },
    ])
  })

  test('skips environment reads for old, exited, foreign and self PIDs', async () => {
    names.push('.', 'self', '001')
    addProcess(1)
    addProcess(123)
    addProcess(200, { started: 499 })
    addProcess(201, { state: 'Z' })
    addProcess(202, { uids: '1000\t1001\t1000\t1000' })
    addProcess(203)
    files.delete(path(203, 'status'))
    expect(await linuxSnapshot(scopes, oldest)).toEqual([
      { pid: 200, ppid: 1, started: 499, runtime: false },
      { pid: 201, ppid: 0, started: 0, runtime: false, protected: true },
      { pid: 202, ppid: 0, started: 0, runtime: false, protected: true },
      { pid: 203, ppid: 0, started: 0, runtime: false, protected: true },
    ])
    expect(proc.read.mock.calls.some(([file]) => file.endsWith('/environ'))).toBe(false)
    expect(proc.open.mock.calls.map(([file]) => file)).toEqual(['/proc/200', '/proc/201', '/proc/202', '/proc/203'])
  })

  test.each([
    ['stat', identity(200, { started: 700 })],
    ['stat', identity(200, { parent: 300 })],
    ['status', 'Uid:\t1000\t1000\t1001\t1000\n'],
  ])('protects a process when %s changes during its environment read', async (file, contents) => {
    addProcess(200)
    files.set(path(200, 'environ'), () => {
      files.set(path(200, file), contents)
      return Buffer.from(`PITTER_SCOPE=${scope}\0`)
    })
    expect(await linuxSnapshot(scopes, oldest)).toEqual([
      { pid: 200, ppid: 1, started: 500, runtime: false, protected: true },
    ])
  })

  test('rechecks process identity and marker before allowing a signal', async () => {
    addProcess(200)
    const candidate: SweepProcess = { pid: 200, ppid: 1, started: 500, runtime: false, scope }
    expect(await sameLinuxProcess(candidate)).toBe(true)
    files.set(path(200, 'environ'), Buffer.from('PITTER_SCOPE=foreign\0'))
    expect(await sameLinuxProcess(candidate)).toBe(false)
    files.delete(path(200, 'environ'))
    expect(await sameLinuxProcess(candidate)).toBe(false)
    files.set(path(200, 'environ'), Buffer.from(`PITTER_SCOPE=${scope}\0`))
    files.set(path(200, 'stat'), identity(200, { started: 501 }))
    expect(await sameLinuxProcess(candidate)).toBe(false)
    files.set(path(200, 'stat'), identity(200, { state: 'Z' }))
    expect(await sameLinuxProcess(candidate)).toBe(false)
  })

  test('allows a marker-free descendant only while it keeps the same identity and classification', async () => {
    addProcess(200, { parent: 300, environment: '' })
    const candidate: SweepProcess = { pid: 200, ppid: 300, started: 500, runtime: false }
    expect(await sameLinuxProcess(candidate)).toBe(true)
    files.set(path(200, 'environ'), Buffer.from('PITTER_RUNTIME=1\0'))
    expect(await sameLinuxProcess(candidate)).toBe(false)
  })
})
