import { expect, test, vi } from 'vitest'
import { knowledge, type Knowledge } from '../src/connection/knowledge'

async function checkTimeout(request: (api: Knowledge) => Promise<unknown>, timeoutMs: number) {
  vi.useFakeTimers()
  try {
    let signal: AbortSignal | null | undefined
    const api = knowledge(
      async (_, init) => {
        signal = init?.signal
        return Response.json({
          ok: true,
          source: {},
          text: '',
          hits: [],
          available: true,
          revision: 1,
          broken: 0,
          topics: [],
        })
      },
      { origin: 'https://example.com', token: 'test', deviceName: 'phone' },
    )
    const pending = request(api)
    vi.advanceTimersByTime(timeoutMs - 1)
    const before = signal?.aborted
    vi.advanceTimersByTime(1)
    const atDeadline = signal?.aborted
    await pending
    expect([before, atDeadline]).toEqual([false, true])
  } finally {
    vi.useRealTimers()
  }
}

test('allows ten minutes for knowledge reindexing', async () => {
  await checkTimeout((api) => api.reindex(), 600_000)
})

test('keeps one minute for adding, reading and searching sources', async () => {
  await checkTimeout((api) => api.add('t', { kind: 'web', url: 'https://example.com' }), 60_000)
  await checkTimeout((api) => api.text('t', 's', 0, 10), 60_000)
  await checkTimeout((api) => api.search({ text: 'guide' }), 60_000)
})

test('keeps the default ten seconds for the knowledge snapshot', async () => {
  await checkTimeout((api) => api.snapshot(), 10_000)
})
