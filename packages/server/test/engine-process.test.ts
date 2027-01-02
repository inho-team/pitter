import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { expect, onTestFinished, test, vi } from 'vitest'
import { MESSAGE_MAX, QUICK_OUT_MAX, runQuick, trimmedTail, type EngineChild } from '../src/video/engine-process.js'
import { VideoError } from '../src/video/video-error.js'
import { FakeChild } from './fake-video.js'

/** Runs code in a real Node process through runQuick. It ends with the test. */
function node(code: string, quickMs = 60_000) {
  const child = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
  onTestFinished(() => void child.kill('SIGKILL'))
  const kill = vi.fn((c: EngineChild) => void c.kill('SIGTERM'))
  const result = runQuick('', [], 'too late', () => child as EngineChild, {}, kill, quickMs)
  return { child, kill, result }
}

/** Runs runQuick on a fake process whose output the test writes. */
function fake() {
  const child = new FakeChild([], {})
  const kill = vi.fn()
  const result = runQuick('', [], 'too late', () => child as unknown as EngineChild, {}, kill, 60_000)
  return { child, kill, result }
}

test('returns output under the limit unchanged, with the exit code', async () => {
  const { kill, result } = node(`process.stdout.write('가'.repeat(200000) + '\\n'); process.exitCode = 3`)
  const r = await result
  expect(r.code).toBe(3)
  expect(r.out === '가'.repeat(200_000) + '\n').toBe(true)
  expect(r.err).toBe('')
  expect(kill).not.toHaveBeenCalled()
})

test('stops a process that never stops writing, and rejects', async () => {
  const { child, kill, result } = node(
    `const b = Buffer.alloc(1 << 20, 'x'); const w = () => process.stdout.write(b, w); w()`,
  )
  const closed = once(child, 'close')
  const e = await result.catch((x: unknown) => x)
  expect(e).toBeInstanceOf(VideoError)
  expect((e as Error).message).toMatch(/^The result was too large to read\./)
  expect(kill).toHaveBeenCalledTimes(1)
  await closed
}, 30_000)

test('accepts output of exactly the limit', async () => {
  const { child, kill, result } = fake()
  child.stdout.write('x'.repeat(QUICK_OUT_MAX))
  await child.exit(0)
  expect((await result).out.length).toBe(QUICK_OUT_MAX)
  expect(kill).not.toHaveBeenCalled()
})

test('one character over the limit rejects once, even when more output and a normal end follow', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  onTestFinished(() => void vi.useRealTimers())
  const { child, kill, result } = fake()
  const settled = result.catch((x: unknown) => x)
  child.stdout.write('{"ok":true}\n' + 'x'.repeat(QUICK_OUT_MAX - 11))
  expect(await settled).toBeInstanceOf(VideoError)
  expect(vi.getTimerCount()).toBe(0)
  child.stdout.write('{"ok":true}')
  child.stderr.write('late')
  await child.exit(0)
  expect(kill).toHaveBeenCalledTimes(1)
  // The rest is still read, so the process does not block on a full pipe.
  expect(child.stdout.readableLength).toBe(0)
})

test('keeps characters whose bytes arrive in separate pieces', async () => {
  const { child, result } = fake()
  const bytes = Buffer.from('{"a":"가😀"}')
  for (const byte of bytes) {
    child.stdout.write(Buffer.from([byte]))
    child.stderr.write(Buffer.from([byte]))
  }
  await child.exit(0)
  const r = await result
  expect(r.out).toBe('{"a":"가😀"}')
  expect(r.err).toBe('{"a":"가😀"}')
})

test('reports the last characters of a long standard error', async () => {
  const { result } = node(
    `process.stderr.write('\\n' + 'noise 가 '.repeat(300000) + 'the reason' + ' '.repeat(9000) + '\\n'); process.exitCode = 2`,
  )
  const all = '\n' + 'noise 가 '.repeat(300_000) + 'the reason' + ' '.repeat(9000) + '\n'
  expect(await result).toEqual({ code: 2, out: '', err: all.trim().slice(-MESSAGE_MAX) })
})

test('the streamed tail always equals trimming and cutting the whole text', () => {
  const samples = [
    '',
    '  \n ',
    ' a ',
    'ab cd',
    'a' + ' '.repeat(30) + 'b',
    '\n\nabc   defghijkl \n',
    '가나 다라😀마바 사 ',
  ]
  for (const text of samples)
    for (const size of [1, 2, 3, 7, 100])
      for (const max of [1, 4, 9]) {
        const add = trimmedTail(max)
        let tail = ''
        for (let i = 0; i < text.length; i += size) tail = add(text.slice(i, i + size))
        expect(tail).toBe(text.trim().slice(-max))
      }
})

test('does not hold more than the tail while standard error keeps arriving', () => {
  const add = trimmedTail(4000)
  for (let i = 0; i < 1000; i++) expect(add('x'.repeat(10_000)).length).toBe(4000)
  // White space alone is bounded too, and the text before it stays.
  for (let i = 0; i < 1000; i++) expect(add(' '.repeat(10_000))).toBe('x'.repeat(4000))
})

test('past the time limit, stops the process and rejects with the given message', async () => {
  const { child, kill, result } = node(`process.stdout.write('{"ok":true}'); setInterval(() => {}, 1000)`, 500)
  const closed = once(child, 'close')
  await expect(result).rejects.toThrow('too late')
  expect(kill).toHaveBeenCalledTimes(1)
  await closed
})
