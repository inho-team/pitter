import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { dap } from '../src/terminals/debug-python-dap.js'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DebugFrame } from '@pitter/protocol'
import { expect, it, onTestFinished, vi } from 'vitest'
import { startPython } from '../src/terminals/debug-python.js'

const python = process.platform === 'win32' ? 'python' : 'python3'
const env = { PATH: process.env.PATH, HOME: process.env.HOME, SystemRoot: process.env.SystemRoot }
const available = spawnSync(python, ['-I', '-c', 'import debugpy'], { env, timeout: 5000 }).status === 0

async function fixture(source: string, line?: number) {
  const root = await mkdtemp(join(tmpdir(), 'pitter-python-'))
  const program = 'sample file.py'
  await writeFile(join(root, program), source)
  const pauses: DebugFrame[][] = []
  const output: string[] = []
  const resumed = vi.fn()
  const ended = Promise.withResolvers<number | null>()
  const handle = startPython(
    { root, program, args: ['a b'], env, breakpoint: line ? { file: program, line } : undefined },
    {
      output: (_, text) => output.push(text),
      paused: (frames) => pauses.push(frames),
      resumed,
      ended: ended.resolve,
    },
  )
  onTestFinished(async () => {
    handle.stop()
    await ended.promise
    await rm(root, { recursive: true, force: true })
  })
  return { handle, pauses, output, resumed, ended: ended.promise }
}

it.skipIf(!available)(
  'steps through Python with a bounded local snapshot and reports output and exit code',
  async () => {
    const { handle, pauses, output, resumed, ended } = await fixture(
      [
        'import sys',
        'def bump(number):',
        '    return number + 1',
        'message = "x" * 2000',
        'value = 40',
        'value = bump(value)',
        'print("café", value, sys.argv[1])',
        'sys.exit(3)',
      ].join('\n'),
      6,
    )
    await vi.waitFor(() => expect(pauses).toHaveLength(1), { timeout: 15000 })
    expect(pauses[0]?.[0]).toMatchObject({ file: 'sample file.py', line: 6, locals: { value: '40' } })
    expect(pauses[0]?.[0]?.locals.message?.length).toBeLessThanOrEqual(512)
    await handle.control('in')
    await vi.waitFor(() => expect(pauses[1]?.[0]).toMatchObject({ line: 3, locals: { number: '40' } }))
    await handle.control('out')
    await vi.waitFor(() => expect(pauses).toHaveLength(3))
    await handle.control('continue')
    expect(await ended).toBe(3)
    expect(output.join('')).toContain('café 41 a b')
    expect(resumed).toHaveBeenCalled()
  },
  25000,
)

it.skipIf(!available)(
  'pauses a running script and stops the owned debug session',
  async () => {
    const { handle, pauses, output, ended } = await fixture(
      'import time\nprint("ready", flush=True)\nfor i in range(300):\n    time.sleep(0.05)',
    )
    await vi.waitFor(() => expect(output.join('')).toContain('ready'), { timeout: 15000 })
    await handle.control('pause')
    await vi.waitFor(() => expect(pauses[0]?.[0]?.file).toBe('sample file.py'), { timeout: 3000 })
    handle.stop()
    handle.stop()
    await ended
    await expect(handle.control('continue')).rejects.toThrow()
  },
  25000,
)

it('reads split UTF-8 events and matching replies, then rejects oversized messages', async () => {
  const child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stdin: new PassThrough(),
    stderr: new PassThrough(),
  }) as unknown as ChildProcessWithoutNullStreams
  const event = vi.fn()
  const fail = vi.fn()
  const request = dap(child, event, fail)
  const result = request('threads')
  const frame = (value: object) => {
    const text = JSON.stringify(value)
    return Buffer.from('Content-Length: ' + Buffer.byteLength(text) + '\r\n\r\n' + text)
  }
  const output = frame({ type: 'event', event: 'output', body: { output: 'café' } })
  const response = frame({ type: 'response', request_seq: 1, success: true, body: { threads: [{ id: 2 }] } })
  const split = output.indexOf('é') + 1
  child.stdout.emit('data', output.subarray(0, 5))
  child.stdout.emit('data', output.subarray(5, split))
  child.stdout.emit('data', Buffer.concat([output.subarray(split), response]))
  await expect(result).resolves.toEqual({ threads: [{ id: 2 }] })
  expect(event).toHaveBeenCalledWith('output', { output: 'café' })
  expect(fail).not.toHaveBeenCalled()
  child.stdout.emit('data', Buffer.from('Content-Length: 9000000\r\n\r\n'))
  expect(fail).toHaveBeenCalledTimes(1)
  child.emit('close')
})
