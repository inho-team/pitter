import { expect, test, vi } from 'vitest'
import { motifParameters, readMotifMessage } from '../src/index.js'
const defaults = { size: 10, label: 'Hello', hidden: false }

test('checks both message directions and drops undeclared keys', () => {
  for (const type of ['init', 'propsChanged', 'preview', 'commit']) {
    expect(readMotifMessage({ type, props: { size: 2, extra: 3 } }, defaults)).toEqual({ type, props: { size: 2 } })
    for (const size of ['2', NaN, Infinity, {}, null])
      expect(readMotifMessage({ type, props: { size } }, defaults)).toBeUndefined()
    expect(readMotifMessage({ type, props: [] }, defaults)).toBeUndefined()
  }
  expect(readMotifMessage({ type: 'resize', height: 120 }, defaults)).toEqual({ type: 'resize', height: 120 })
  for (const height of [0, 1.2, Infinity, 50000])
    expect(readMotifMessage({ type: 'resize', height }, defaults)).toBeUndefined()
})

test('previews coalesce outside history and a commit cancels pending previews', () => {
  vi.useFakeTimers()
  try {
    const commit = vi.fn(),
      preview = vi.fn()
    const panel = motifParameters(defaults, { commit, preview })
    const send = (type: string, size: number) => panel.receive({ type, props: { size } })
    send('preview', 1)
    send('preview', 2)
    vi.advanceTimersByTime(249)
    expect(preview).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(preview).toHaveBeenCalledExactlyOnceWith({ ...defaults, size: 2 })
    expect(commit).not.toHaveBeenCalled()
    send('preview', 3)
    send('commit', 4)
    send('commit', 4)
    send('propsChanged', 5)
    vi.advanceTimersByTime(500)
    expect(commit).toHaveBeenCalledExactlyOnceWith({ ...defaults, size: 4 })
    expect(preview).toHaveBeenCalledTimes(1)
    expect(defaults.size).toBe(10)
    send('preview', 6)
    panel.sync({ ...defaults, size: 7 })
    vi.advanceTimersByTime(500)
    expect(preview).toHaveBeenCalledTimes(1)
    panel.dispose()
  } finally {
    vi.useRealTimers()
  }
})
