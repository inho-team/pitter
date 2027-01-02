import { setImmediate as turn } from 'node:timers/promises'
import { expect, test } from 'vitest'
import { PathLock } from '../src/connections/path-lock.js'

const never = new AbortController().signal

/** Starts work on a path. It notes its name when it begins and lasts until `end`. */
function begin(lock: PathLock, seen: string[], path: string, name: string, signal = never) {
  let end!: (e?: Error) => void
  const over = new Promise<void>((ok, no) => (end = (e) => (e ? no(e) : ok())))
  const result = lock.run(path, signal, async () => {
    seen.push(name)
    await over
  })
  return { end, result }
}

test('the same path goes in order and other paths do not wait', async () => {
  const lock = new PathLock()
  const seen: string[] = []
  const a = begin(lock, seen, '/x', 'a')
  const b = begin(lock, seen, '/x', 'b')
  const c = begin(lock, seen, '/x', 'c')
  const other = begin(lock, seen, '/y', 'other')
  await turn()
  expect(seen).toEqual(['a', 'other'])
  a.end()
  await turn()
  expect(seen).toEqual(['a', 'other', 'b'])
  for (const x of [b, c, other]) x.end()
  await Promise.all([a, b, c, other].map((x) => x.result))
  expect(seen).toEqual(['a', 'other', 'b', 'c'])
})

test('a failure lets the next one in, and a path can be used again afterwards', async () => {
  const lock = new PathLock()
  const seen: string[] = []
  const a = begin(lock, seen, '/x', 'a')
  const b = begin(lock, seen, '/x', 'b')
  await turn()
  const failed = expect(a.result).rejects.toThrow('broken')
  a.end(new Error('broken'))
  await failed
  b.end()
  await b.result
  await lock.run('/x', never, async () => void seen.push('c'))
  expect(seen).toEqual(['a', 'b', 'c'])
})

test('a canceled wait leaves the line without running', async () => {
  const lock = new PathLock()
  const seen: string[] = []
  const stop = new AbortController()
  const a = begin(lock, seen, '/x', 'a')
  const b = begin(lock, seen, '/x', 'b', stop.signal)
  const c = begin(lock, seen, '/x', 'c')
  const left = expect(b.result).rejects.toThrow('stopped')
  stop.abort(new Error('stopped'))
  await left
  a.end()
  c.end()
  await Promise.all([a.result, c.result])
  expect(seen).toEqual(['a', 'c'])
  await expect(lock.run('/x', stop.signal, async () => {})).rejects.toThrow('stopped')
})
