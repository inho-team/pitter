import { act, renderHook } from '@testing-library/react'
import type { GitStatus } from '@pitter/protocol'
import { StrictMode } from 'react'
import { ApiFailure } from '../src/api/api-failure.js'
import { expect, test, vi } from 'vitest'
import { useGit } from '../src/git/useGit.js'
import { fakeClient, sampleStatus } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))

test('reads status, history and branches for the worktree', async () => {
  const fake = fakeClient()
  const { result } = renderHook(() => useGit(fake.client, { hostId: 'h1', worktreeId: 'wt-1' }, { full: true }))
  await flush()
  expect(result.current.status?.branch).toBe('main')
  expect(result.current.history?.commits).toHaveLength(2)
  expect(result.current.branches).toHaveLength(3)
})

test('late answer for the previous worktree does not overwrite the new one', async () => {
  const fake = fakeClient()
  const waits: ((s: GitStatus) => void)[] = []
  fake.client.git.status = (_h, wt) =>
    wt === 'old'
      ? new Promise((resolve) => waits.push(resolve))
      : Promise.resolve(sampleStatus({ branch: 'new-branch' }))
  const { result, rerender } = renderHook(({ wt }) => useGit(fake.client, { hostId: 'h1', worktreeId: wt }), {
    initialProps: { wt: 'old' },
  })
  rerender({ wt: 'new' })
  await flush()
  expect(result.current.status?.branch).toBe('new-branch')
  act(() => waits[0]!(sampleStatus({ branch: 'old-branch' })))
  await flush()
  expect(result.current.status?.branch).toBe('new-branch')
})

test('action refreshes status and reports failure without clearing it', async () => {
  const fake = fakeClient()
  const errors: unknown[] = []
  const { result } = renderHook(() =>
    useGit(fake.client, { hostId: 'h1', worktreeId: 'wt-1' }, { onError: (e) => errors.push(e) }),
  )
  await flush()
  const before = fake.reads.filter((r) => r.startsWith('status')).length
  await act(() => result.current.act({ op: 'fetch' }))
  expect(fake.gitCalls.map((c) => c.action.op)).toEqual(['fetch'])
  expect(fake.reads.filter((r) => r.startsWith('status')).length).toBeGreaterThan(before)
  fake.git.fail = new Error('Commit or discard 2 changed files')
  const ok = await act(() => result.current.act({ op: 'switch', name: 'x', kind: 'local' }))
  expect(ok).toBe(false)
  expect(errors).toHaveLength(1)
  expect(result.current.status?.branch).toBe('main')
})

test('no worktree means nothing is read', async () => {
  const fake = fakeClient()
  const { result } = renderHook(() => useGit(fake.client, undefined))
  await flush()
  expect(result.current.status).toBeUndefined()
  expect(fake.reads).toEqual([])
})

test('older poll answer does not overwrite a newer one for the same worktree', async () => {
  const fake = fakeClient()
  const waits: ((s: GitStatus) => void)[] = []
  let n = 0
  fake.client.git.status = () => {
    n++
    return n === 1 ? new Promise((resolve) => waits.push(resolve)) : Promise.resolve(sampleStatus({ ahead: 7 }))
  }
  const { result } = renderHook(() => useGit(fake.client, { hostId: 'h1', worktreeId: 'wt-1' }))
  await act(() => result.current.act({ op: 'fetch' }))
  expect(result.current.status?.ahead).toBe(7)
  act(() => waits[0]!(sampleStatus({ ahead: 1 })))
  await flush()
  expect(result.current.status?.ahead).toBe(7)
})

test('the same failure is reported once until a read succeeds', async () => {
  const fake = fakeClient()
  const errors: unknown[] = []
  let fail = true
  fake.client.git.status = async () => {
    if (fail) throw new Error('host_not_found')
    return sampleStatus()
  }
  const { result } = renderHook(() =>
    useGit(fake.client, { hostId: 'h1', worktreeId: 'wt-1' }, { onError: (e) => errors.push(e) }),
  )
  await flush()
  act(() => result.current.refresh())
  await flush()
  act(() => result.current.refresh())
  await flush()
  expect(errors).toHaveLength(1)
  fail = false
  act(() => result.current.refresh())
  await flush()
  fail = true
  act(() => result.current.refresh())
  await flush()
  expect(errors).toHaveLength(2)
})

test('history and branches are re-read only when status moves or after an action', async () => {
  const fake = fakeClient()
  let historyReads = 0
  const history = fake.client.git.history
  fake.client.git.history = (...a) => {
    historyReads++
    return history(...a)
  }
  const { result } = renderHook(() => useGit(fake.client, { hostId: 'h1', worktreeId: 'wt-1' }, { full: true }))
  await flush()
  expect(historyReads).toBe(1)
  act(() => result.current.refresh())
  await flush()
  expect(historyReads).toBe(1)
  fake.git.status = sampleStatus({ head: 'f'.repeat(40) })
  act(() => result.current.refresh())
  await flush()
  await flush()
  expect(historyReads).toBe(2)
  await act(() => result.current.act({ op: 'fetch' }))
  expect(historyReads).toBe(3)
})

test('works under StrictMode double effects when mounted with a worktree', async () => {
  const fake = fakeClient()
  const { result } = renderHook(() => useGit(fake.client, { hostId: 'h1', worktreeId: 'wt-1' }), {
    wrapper: StrictMode,
  })
  await flush()
  expect(result.current.status?.branch).toBe('main')
})

test('a missing worktree stops polling and triggers one tree refresh without a toast', async () => {
  vi.useFakeTimers()
  try {
    const { client } = fakeClient()
    const onError = vi.fn()
    const onGone = vi.fn()
    const status = vi.fn(async () => {
      throw new ApiFailure({ code: 'worktree_gone', message: 'Gone' })
    })
    client.git.status = status
    const ref = { hostId: 'h1', worktreeId: 'removed' }
    const { result } = renderHook(() => useGit(client, ref, { full: true, onError, onGone }))
    await act(() => vi.advanceTimersByTimeAsync(15000))
    expect(status).toHaveBeenCalledTimes(1)
    expect(onGone).toHaveBeenCalledWith(ref)
    expect(onError).not.toHaveBeenCalled()
    client.git.status = async () => sampleStatus({ branch: 'restored' })
    await act(async () => result.current.refresh())
    expect(result.current.status?.branch).toBe('restored')
  } finally {
    vi.useRealTimers()
  }
})

test('a poll and an in-flight action losing the same worktree refresh the tree only once', async () => {
  const { client } = fakeClient()
  const onGone = vi.fn()
  const onError = vi.fn()
  const ref = { hostId: 'h1', worktreeId: 'removed' }
  const pending = Promise.withResolvers<never>()
  client.git.act = () => pending.promise
  const { result } = renderHook(() => useGit(client, ref, { onGone, onError }))
  await flush()
  const action = result.current.act({ op: 'fetch' })
  const missing = new ApiFailure({ code: 'worktree_gone', message: 'Gone' })
  client.git.status = async () => {
    throw missing
  }
  await act(async () => result.current.refresh())
  expect(onGone).toHaveBeenCalledTimes(1)
  await act(async () => {
    pending.reject(missing)
    expect(await action).toBe(false)
  })
  expect(onGone).toHaveBeenCalledTimes(1)
  expect(onError).not.toHaveBeenCalled()
})
