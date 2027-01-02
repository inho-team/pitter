import { readFile, readlink } from 'node:fs/promises'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { readLinuxForeground } from '../src/foreground-posix.js'

vi.mock('node:fs/promises', () => ({ readFile: vi.fn(), readlink: vi.fn() }))

const files = new Map<string, string>()
const read = vi.mocked(readFile)
const cwd = vi.mocked(readlink)

function stat(
  pid: number,
  { name = 'job', state = 'S', group = pid, session = 100, terminal = 34816, foreground = 200, started = 500 } = {},
) {
  const ignored = Array(13).fill(0).join(' ')
  return `${pid} (${name}) ${state} 1 ${group} ${session} ${terminal} ${foreground} ${ignored} ${started} 0\n`
}

describe('Linux foreground jobs', { concurrent: false }, () => {
  beforeEach(() => {
    files.clear()
    files.set('/proc/100/stat', stat(100, { name: 'bash', started: 100 }))
    files.set('/proc/200/stat', stat(200, { name: 'job) with \nspaces' }))
    files.set('/proc/200/cmdline', 'job\0argument with spaces\0\0last\0')
    read.mockReset()
    read.mockImplementation(async (path) => {
      const value = files.get(String(path))
      if (value === undefined) throw new Error('ENOENT')
      return value
    })
    cwd.mockReset()
    cwd.mockResolvedValue('/home/me/current job')
  })

  test('reads the foreground group leader and preserves argument boundaries', async () => {
    expect(await readLinuxForeground(100)).toEqual({
      pid: 200,
      name: 'job) with \nspaces',
      argv: ['job', 'argument with spaces', '', 'last'],
      cwd: '/home/me/current job',
    })
  })

  test('returns the root when its group regains the terminal', async () => {
    files.set('/proc/100/stat', stat(100, { name: 'bash', foreground: 100 }))
    files.set('/proc/100/cmdline', 'bash\0--noprofile\0')
    expect(await readLinuxForeground(100)).toMatchObject({ pid: 100, name: 'bash', argv: ['bash', '--noprofile'] })
    expect(read).not.toHaveBeenCalledWith('/proc/200/stat', expect.anything())
  })

  test.each([
    { state: 'Z' },
    { state: 'X' },
    { group: 400 },
    { session: 400 },
    { terminal: 34567 },
    { foreground: 400 },
  ])('rejects a process that cannot represent the foreground job (%o)', async (fields) => {
    files.set('/proc/200/stat', stat(200, fields))
    expect(await readLinuxForeground(100)).toBeNull()
    expect(cwd).not.toHaveBeenCalled()
  })

  test('returns null when the leader or its command line is unavailable', async () => {
    files.delete('/proc/200/cmdline')
    expect(await readLinuxForeground(100)).toBeNull()
    files.delete('/proc/200/stat')
    expect(await readLinuxForeground(100)).toBeNull()
  })

  test('keeps process metadata when cwd is unavailable', async () => {
    cwd.mockRejectedValue(new Error('EACCES'))
    expect(await readLinuxForeground(100)).toMatchObject({ pid: 200, cwd: null })
  })

  test.each([
    ['/proc/100/stat', stat(100, { name: 'bash', foreground: 100, started: 100 })],
    ['/proc/200/stat', stat(200, { name: 'job) with \nspaces', started: 900 })],
  ])('discards metadata when %s changes during the read', async (path, changed) => {
    cwd.mockImplementation(async () => {
      files.set(path, changed)
      return '/home/me/current job'
    })
    expect(await readLinuxForeground(100)).toBeNull()
  })
})
