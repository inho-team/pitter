import { expect, test, vi } from 'vitest'
import { git } from '../src/connection/api'

test('phone preview and restore send the same worktree and only restore with the reviewed token', async () => {
  const response = { entries: [], files: [], commits: 0, token: 'reviewed', selected: 'saved' }
  const fetch = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => Response.json(response))
  const api = git(
    fetch,
    { origin: 'https://host.test', token: 'test-only', deviceName: 'Phone' },
    { hostId: 'a/b', worktreeId: 'repo::/a b' },
  )
  const preview = await api.checkpoints({ action: 'preview', turnId: 'turn', sessionId: 'session' })
  expect(fetch).toHaveBeenCalledTimes(1)
  await api.checkpoints({ action: 'restore', id: preview.selected, token: preview.token })
  expect(fetch.mock.calls.map(([url, init]) => [url, JSON.parse(String(init?.body))])).toEqual([
    [
      'https://host.test/api/v1/hosts/a%2Fb/git/checkpoints',
      { worktree: 'repo::/a b', action: 'preview', turnId: 'turn', sessionId: 'session' },
    ],
    [
      'https://host.test/api/v1/hosts/a%2Fb/git/checkpoints',
      { worktree: 'repo::/a b', action: 'restore', id: 'saved', token: 'reviewed' },
    ],
  ])
})
