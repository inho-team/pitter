import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { boot, dial, launch, run } from '../src/devices/local-tools.js'

const tools = vi.hoisted(() => ({ execFile: vi.fn(), spawn: vi.fn(), connect: vi.fn(), existsSync: vi.fn() }))
vi.mock('node:child_process', () => ({ execFile: tools.execFile, spawn: tools.spawn }))
vi.mock('node:net', () => ({ connect: tools.connect }))
vi.mock('node:fs', () => ({ existsSync: tools.existsSync }))
vi.mock('node:os', () => ({ homedir: () => '/fixture/home' }))
afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllEnvs()
})

test('prefers the configured SDK and writes input through stdin, without putting it in command arguments', async () => {
  vi.stubEnv('ANDROID_HOME', '/fixture/sdk')
  vi.stubEnv('ANDROID_SDK_ROOT', '/fixture/other')
  const adb = join('/fixture/sdk', 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb')
  tools.existsSync.mockImplementation((file) => file === adb)
  const stdin = Object.assign(new EventEmitter(), { end: vi.fn() })
  tools.execFile.mockImplementation((_file, _args, _options, done) => {
    queueMicrotask(() => done(null, 'ok'))
    return { stdin }
  })
  const signal = new AbortController().signal
  expect(await run('adb', ['shell', 'input'], signal, 'sample text')).toBe('ok')
  expect(tools.execFile).toHaveBeenCalledWith(
    adb,
    ['shell', 'input'],
    expect.objectContaining({ timeout: 15000, signal }),
    expect.any(Function),
  )
  expect(stdin.end).toHaveBeenCalledWith('sample text')
  await run('xcrun', ['simctl', 'bootstatus', 'fixture'])
  expect(tools.execFile).toHaveBeenLastCalledWith(
    '/usr/bin/xcrun',
    expect.any(Array),
    expect.objectContaining({ timeout: 180000 }),
    expect.any(Function),
  )
  tools.execFile.mockImplementationOnce((_file, _args, _options, done) => {
    queueMicrotask(() => done(Error('failed')))
    return { stdin }
  })
  await expect(run('axe', ['list'])).rejects.toThrow('failed')
  expect(tools.execFile.mock.calls.at(-1)?.[0]).toBe('axe')
})
test('waits for the emulator spawn event before detaching and terminates a failed video stream', async () => {
  vi.stubEnv('ANDROID_HOME', '')
  vi.stubEnv('ANDROID_SDK_ROOT', '')
  tools.existsSync.mockReturnValue(false)
  const child = Object.assign(new EventEmitter(), { unref: vi.fn(), stdout: new PassThrough() })
  tools.spawn.mockReturnValue(child)
  const pending = boot('Fixture Device')
  expect(child.unref).not.toHaveBeenCalled()
  expect(tools.spawn).toHaveBeenCalledWith(
    'emulator',
    ['-avd', 'Fixture Device'],
    expect.objectContaining({ detached: true }),
  )
  child.emit('spawn')
  await pending
  expect(child.unref).toHaveBeenCalledOnce()
  const signal = new AbortController().signal
  const stream = launch('adb', ['logcat'], signal)
  expect(stream).toBe(child.stdout)
  expect(tools.spawn).toHaveBeenLastCalledWith('adb', ['logcat'], expect.objectContaining({ signal }))
  child.emit('error', Error('closed'))
  expect(stream.destroyed).toBe(true)
})
test('connects device tunnels only over loopback and propagates refusal before returning a socket', async () => {
  const signal = new AbortController().signal
  const socket = Object.assign(new EventEmitter(), { setNoDelay: vi.fn() })
  tools.connect.mockReturnValue(socket)
  const pending = dial(9000, signal)
  expect(tools.connect).toHaveBeenCalledWith({ host: '127.0.0.1', port: 9000, signal })
  socket.emit('connect')
  expect(await pending).toBe(socket)
  expect(socket.setNoDelay).toHaveBeenCalledWith(true)
  const failed = dial(9000, signal)
  socket.emit('error', Error('refused'))
  await expect(failed).rejects.toThrow('refused')
})
