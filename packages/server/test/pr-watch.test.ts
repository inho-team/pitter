import { expect, test, vi } from 'vitest'
import type { ReviewCheck, ReviewStatus, TreeRepo } from '@pitter/protocol'
import { PrWatchService } from '../src/git/pr-watch.js'

test('polls in the background, publishes changes only and stops checks after merge', async () => {
  vi.useFakeTimers()
  const status: ReviewStatus = {
    repo: null,
    branch: 'feature',
    base: 'main',
    block: null,
    lookup: 'found',
    pr: { number: 1, title: 'Test', url: 'https://example.com/1', state: 'open', checks: 'pending', head: 'abc' },
  }
  const check: ReviewCheck = { name: 'build', url: null, status: 'in_progress', conclusion: null }
  const reviews = {
    status: vi.fn(async () => structuredClone(status)),
    checks: vi.fn(async () => [structuredClone(check)]),
  }
  const alert = vi.fn()
  const watch = new PrWatchService(reviews, alert)
  const change = vi.fn()
  watch.on('change', change)
  try {
    watch.observe('h', [
      {
        id: 'r',
        name: 'repo',
        worktrees: [{ id: 'w', displayName: 'work', branch: 'feature', isMain: false, terminals: [] }],
      },
    ])
    await vi.advanceTimersByTimeAsync(46000)
    expect(reviews.checks.mock.calls.length).toBeGreaterThan(1)
    expect(change).toHaveBeenCalledTimes(1)
    check.status = 'completed'
    check.conclusion = 'failure'
    check.stale = true
    await vi.advanceTimersByTimeAsync(45000)
    expect(alert).not.toHaveBeenCalled()
    delete check.stale
    await vi.advanceTimersByTimeAsync(45000)
    expect(alert).toHaveBeenCalledOnce()
    status.pr!.state = 'merged'
    const calls = reviews.checks.mock.calls.length
    await vi.advanceTimersByTimeAsync(600000)
    expect(reviews.checks).toHaveBeenCalledTimes(calls)
    expect(watch.snapshot()[0]?.status.pr?.state).toBe('merged')
    watch.observe('h', [] as TreeRepo[])
    expect(watch.snapshot()).toEqual([])
  } finally {
    watch.stop()
    vi.useRealTimers()
  }
})

test('never asks for checks without an open PR, backs off and ignores removed worktrees', async () => {
  vi.useFakeTimers()
  const none: ReviewStatus = {
    pr: null,
    repo: null,
    branch: 'main',
    base: null,
    block: 'default_branch',
    lookup: 'not_found',
  }
  const status = vi.fn(async () => none)
  status.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'))
  const checks = vi.fn(async () => [])
  const watch = new PrWatchService({ status, checks }, vi.fn())
  try {
    watch.observe('host', [
      {
        id: 'r',
        name: 'test',
        worktrees: [{ id: 'w', displayName: 'main', branch: 'main', isMain: true, terminals: [] }],
      },
    ])
    await vi.advanceTimersByTimeAsync(100000)
    expect(status).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(600000)
    expect(status).toHaveBeenCalledTimes(3)
    expect(checks).not.toHaveBeenCalled()
    watch.keep(new Set())
    watch.refresh('host', 'w')
    await vi.advanceTimersByTimeAsync(600000)
    expect(status).toHaveBeenCalledTimes(3)
  } finally {
    watch.stop()
    vi.useRealTimers()
  }
})
