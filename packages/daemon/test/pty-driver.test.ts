import { once } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { encodeJson, encodeReply, encodeWrite, FrameDecoder, type HostFrame } from '../src/host/frame.js'
import { runPtyDriver } from '../src/host/pty-driver-runtime.js'

const start = {
  op: 'spawn',
  file: process.execPath,
  args: ['-i'],
  cwd: process.cwd(),
  env: [['A', 'B']],
  cols: 80,
  rows: 24,
}

function terminal(pid: number) {
  let data: (text: string) => void
  let exit: (event: { exitCode: number; signal?: number }) => void
  return {
    pid,
    onData(callback: typeof data) {
      data = callback
      return { dispose() {} }
    },
    onExit(callback: typeof exit) {
      exit = callback
      return { dispose() {} }
    },
    output: (text: string) => data(text),
    finish: (exitCode: number, signal?: number) => exit({ exitCode, signal }),
    write: vi.fn(),
    resize: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    kill: vi.fn(),
  }
}

function driver({ windows = false, pid = 42, highWaterMark = 65536 } = {}) {
  const stdin = new PassThrough()
  const stdout = new PassThrough({ highWaterMark })
  const frames: HostFrame[] = []
  const decoder = new FrameDecoder()
  stdout.on('data', (chunk) => frames.push(...decoder.push(chunk)))
  const exit = vi.fn()
  const pty = terminal(pid)
  const spawn = vi.fn(() => pty)
  const job = { assign: vi.fn(), close: vi.fn() }
  runPtyDriver({ stdin, stdout, exit, spawn, createJob: windows ? () => job : undefined })
  const send = (id: number, command: object) => stdin.write(encodeJson({ id, ptyId: 1, ...command }))
  return { stdin, stdout, frames, send, exit, pty, spawn, job }
}

const reply = (id: number, payload: object = {}) => ({ kind: 'json', value: { id, ok: true, payload } })
const failure = (id: number, error: string) => ({ kind: 'json', value: { id, ok: false, error } })
const output = (text: string) => ({ kind: 'data', ptyId: 1, data: Buffer.from(text) })
const exited = (exitCode: number) => ({ kind: 'json', value: { event: 'exit', ptyId: 1, exitCode } })

test('routes fragmented binary input, output, resize and signal exit through the holder protocol', () => {
  const { stdin, send, spawn, pty, frames } = driver()
  send(1, { op: 'ping' })
  send(2, start)
  expect(spawn).toHaveBeenCalledWith(start.file, start.args, {
    cwd: start.cwd,
    cols: 80,
    rows: 24,
    env: { A: 'B' },
    encoding: null,
  })
  const bytes = Buffer.from([0, 255, 13])
  const write = encodeWrite(1, bytes)
  stdin.write(write.subarray(0, 3))
  stdin.write(Buffer.concat([write.subarray(3), encodeJson({ id: 3, op: 'resize', ptyId: 1, cols: 120, rows: 40 })]))
  expect(pty.write).toHaveBeenCalledWith(bytes)
  expect(pty.resize).toHaveBeenCalledWith(120, 40)
  pty.output('ready')
  send(4, { op: 'terminateJob', shellPid: 42 })
  send(5, { op: 'dispose' })
  expect(pty.kill).toHaveBeenCalledWith('SIGKILL')
  pty.finish(0, 9)
  pty.output('late')
  expect(frames).toEqual([
    reply(1, { pong: true, pid: process.pid }),
    reply(2, { pid: 42 }),
    reply(3),
    output('ready'),
    reply(4),
    reply(5),
    exited(137),
  ])
})

test('rejects bad commands and leaves the live shell usable', () => {
  const { send, frames, spawn, pty } = driver()
  send(1, { op: 'resize' })
  send(2, { ...start, cwd: process.execPath })
  send(3, { ...start, file: process.cwd() })
  send(4, { op: 'unknown' })
  send(5, start)
  send(6, start)
  send(7, { op: 'terminateJob', shellPid: 99 })
  pty.output('alive')
  expect(spawn).toHaveBeenCalledTimes(1)
  expect(pty.kill).not.toHaveBeenCalled()
  expect(frames).toEqual([
    failure(1, 'Unknown terminal'),
    failure(2, 'Invalid working directory'),
    failure(3, 'Invalid shell'),
    failure(4, 'Unknown driver command'),
    reply(5, { pid: 42 }),
    failure(6, 'Terminal already exists'),
    failure(7, 'Shell PID changed'),
    output('alive'),
  ])
})

test('pauses all shells until blocked output drains, including new arrivals', async () => {
  const { send, stdout, spawn, pty, frames } = driver({ highWaterMark: 1 })
  stdout.pause()
  send(1, start)
  const second = terminal(43)
  spawn.mockReturnValueOnce(second)
  send(2, { ...start, ptyId: 2 })
  for (const shell of [pty, second]) {
    expect(shell.pause).toHaveBeenCalled()
    expect(shell.resume).not.toHaveBeenCalled()
  }
  const drain = once(stdout, 'drain')
  stdout.resume()
  await drain
  expect(pty.resume).toHaveBeenCalledOnce()
  expect(second.resume).toHaveBeenCalledOnce()
  expect(frames).toEqual([reply(1, { pid: 42 }), reply(2, { pid: 43 })])
})

describe('driver lifecycle', { concurrent: false }, () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  test('announces a delayed ConPTY PID before its first data and closes the job on disconnect', async () => {
    const { send, stdin, spawn, pty, job, exit, frames } = driver({ windows: true, pid: 0 })
    send(1, start)
    expect(job.assign).toHaveBeenCalledWith(process.pid)
    expect(spawn).toHaveBeenCalledWith(start.file, start.args, expect.objectContaining({ useConptyDll: true }))
    expect(frames).toEqual([])
    pty.pid = 51
    pty.output('hello')
    pty.finish(3)
    send(2, { ...start, ptyId: 2 })
    expect(frames).toEqual([reply(1, { pid: 51 }), output('hello'), exited(3), failure(2, 'Terminal already exists')])
    const ended = once(stdin, 'end')
    stdin.end()
    await ended
    expect(job.close).toHaveBeenCalledOnce()
    expect(exit).toHaveBeenCalledWith(0)
  })

  test('reports a silent shell once its PID appears', () => {
    vi.useFakeTimers()
    const { send, pty, frames } = driver({ pid: 0 })
    send(1, start)
    vi.advanceTimersByTime(50)
    expect(frames).toEqual([])
    pty.pid = 61
    vi.advanceTimersByTime(10000)
    expect(frames).toEqual([reply(1, { pid: 61 })])
  })

  test('reports an exit before connection as a failed spawn', () => {
    const { send, pty, frames } = driver({ pid: 0 })
    send(1, start)
    pty.finish(1)
    expect(frames).toEqual([failure(1, 'Unable to start shell')])
  })

  test('times out a missing PID and ignores late data and exit events', () => {
    vi.useFakeTimers()
    const { send, pty, frames } = driver({ pid: 0 })
    send(1, start)
    vi.advanceTimersByTime(10000)
    expect(pty.kill).toHaveBeenCalledWith('SIGKILL')
    pty.pid = 62
    pty.output('late')
    pty.finish(0)
    expect(frames).toEqual([failure(1, 'Timed out starting the shell')])
  })

  test.each(['malformed', 'stdin', 'stdout'])('shuts down once after a %s failure', (reason) => {
    vi.useFakeTimers()
    const { send, stdin, stdout, pty, exit, frames } = driver()
    send(1, start)
    if (reason === 'malformed') stdin.write(encodeReply({}))
    else if (reason === 'stdin') stdin.emit('error', new Error('closed'))
    else stdout.emit('error', new Error('closed'))
    expect(stdin.destroyed).toBe(true)
    stdin.emit('end')
    expect(pty.resume).toHaveBeenCalledOnce()
    expect(pty.kill).toHaveBeenCalledExactlyOnceWith('SIGKILL')
    pty.finish(0)
    expect(frames).toEqual([reply(1, { pid: 42 })])
    vi.advanceTimersByTime(2000)
    expect(exit).toHaveBeenCalledExactlyOnceWith(0)
  })
})
