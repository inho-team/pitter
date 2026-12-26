// @vitest-environment jsdom
import React from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { render, click, content, type, input, findButton } from './native'
import { connection, live } from './chat-native'
import { Review } from '../src/ui/review'
import { AnnotatedDiff } from '../src/ui/line-note'

afterEach(() => {
  delete live.create
})
function mock(...results) {
  const request = vi.fn(async () => Response.json(results.shift()))
  vi.stubGlobal('fetch', request)
  return request
}
const pr = { title: 'Task', number: 7, state: 'open', url: 'https://unit.invalid/7', head: 'a', checks: 'failure' }
const failed = { name: 'build', status: 'completed', conclusion: 'failure', checkRunId: 4, url: null }
const checks = { checks: [failed, { ...failed, name: 'old', stale: true }] }
test.each([true, false])(
  'rechecks the PR before handing off and sends once only if still failing (%s)',
  async (still) => {
    connection.lists = { ...connection.lists, available: { host: ['codex'] } }
    live.create = vi.fn(async () => ({ hostId: 'host', sessionId: 'new' }))
    const post = mock(
      { pr },
      checks,
      { pr: { ...pr, checks: still ? 'failure' : 'success' } },
      still ? checks : { checks: [{ ...failed, conclusion: 'success' }] },
    )
    await render(<Review host="host" id="work" />)
    await click('review.refresh')
    expect(findButton('review.fix old')).toBeUndefined()
    await click('review.fix build')
    expect(input('review.task').value).toContain('"run":4')
    await click('review.send codex')
    expect(post).toHaveBeenCalledTimes(4)
    if (still)
      expect(live.create).toHaveBeenCalledExactlyOnceWith({
        hostId: 'host',
        worktreeId: 'work',
        agent: 'codex',
        text: expect.stringContaining('review.prompt'),
      })
    else {
      expect(live.create).not.toHaveBeenCalled()
      expect(content()).toContain('review.success')
      expect(content()).toContain('review.changed')
    }
  },
)
test('PR draft is editable, requires explicit creation and never repeats an uncertain write', async () => {
  const repo = { owner: 'me', repo: 'project' }
  const post = mock(
    { pr: null, lookup: 'not_found', repo, branch: 'feature', base: 'main', block: null },
    { title: 'old', body: 'why' },
    { state: 'unknown' },
  )
  await render(<Review host="host" id="work" />)
  await click('review.refresh')
  await type('review.title', 'reviewed')
  expect(post).toHaveBeenCalledTimes(2)
  await click('review.create')
  expect(JSON.parse(post.mock.calls[2][1].body)).toMatchObject({
    repo,
    title: 'reviewed',
    branch: 'feature',
    base: 'main',
    push: false,
  })
  expect(content()).toContain('changes.unknown')
  expect(findButton('review.create')).toBeUndefined()
  expect(post).toHaveBeenCalledTimes(3)
})
test('a note on a deletion uses the old line and the displayed excerpt', async () => {
  const post = mock({ id: 'n' })
  await render(
    <AnnotatedDiff
      host="host"
      id="work"
      path="src/x"
      rows={[{ kind: 'line', n: 7, mark: '−', tone: 'del', text: 'removed' }]}
      fontSize={14}
      wrap
    />,
  )
  await click('7 −')
  await type('review.line 7', 'explain')
  await click('review.save')
  expect(post).toHaveBeenCalledOnce()
  expect(JSON.parse(post.mock.calls[0][1].body)).toEqual({
    hostId: 'host',
    worktreeId: 'work',
    path: 'src/x',
    side: 'old',
    startLine: 7,
    endLine: 7,
    excerpt: 'removed',
    text: 'explain',
  })
  expect(content()).toContain('review.saved')
})

test('the fork keeps the source branch and opens a preview only after the new worktree appears', async () => {
  const { route, router, advance } = await import('./native')
  const { default: NewWorktree } = await import('../app/new-worktree')
  connection.reload = vi.fn(async () => {})
  route.params = { host: 'host', repo: 'r', source: 'session', branch: 'feature' }
  const request = mock({ refs: ['main', 'feature'], defaultRef: 'main' }, { worktreeId: 'new', branch: 'next' })
  try {
    await render(<NewWorktree />)
    await advance(0)
    expect(input('wt.base').value).toBe('feature')
    await type('wt.name', 'next')
    await click('wt.create')
    expect(JSON.parse(request.mock.calls[1][1].body)).toMatchObject({
      repoId: 'r',
      baseBranch: 'feature',
      name: 'next',
    })
    expect(connection.reload).toHaveBeenCalledBefore(router.replace)
    expect(router.replace).toHaveBeenCalledWith({
      pathname: '/new',
      params: { host: 'host', source: 'session', worktree: 'new' },
    })
  } finally {
    delete connection.reload
  }
})
