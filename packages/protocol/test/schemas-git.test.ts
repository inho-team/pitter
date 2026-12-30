import { describe, expect, it } from 'vitest'
import {
  GitAction,
  GitActionRequest,
  GitBlame,
  CommitDraftRequest,
  GitIgnoredRequest,
  ResolveConflictRequest,
  DiscardRequest,
  GitBlameHead,
  GitComparePoints,
} from '../src/index.js'

const commitId = 'a'.repeat(40)
const worktree = 'w'
const paths = ['src/main.ts']
describe('git.ts actions', () => {
  const actions = [
    { op: 'stage', paths },
    { op: 'unstage', paths },
    { op: 'commit', message: 'fix' },
    { op: 'push' },
    { op: 'pull' },
    { op: 'fetch' },
    { op: 'switch', name: 'main', kind: 'local' },
    { op: 'createBranch', name: 'topic', startPoint: commitId },
    { op: 'checkout', commitId },
    { op: 'cherryPick', commitId },
    { op: 'revert', commitId },
    { op: 'rebaseOnto', base: 'main' },
    { op: 'continue', operation: 'merge', head: null },
    { op: 'abort', operation: 'rebase' },
  ] satisfies GitAction[]
  it.each(actions)('round trips $op in a worktree request', (action) => {
    expect(GitAction.safeParse(action).data).toEqual(action)
    expect(GitActionRequest.safeParse({ worktree, action }).data).toEqual({ worktree, action })
  })
  it('covers each operation', () => {
    expect(actions.map((a) => a.op).sort()).toEqual(GitAction.options.map((o) => o.shape.op.value).sort())
  })
  it.each([
    { op: 'stage', paths: [] },
    { op: 'commit', message: ' ' },
    { op: 'checkout', commitId: 'HEAD' },
    { op: 'continue', operation: 'merge' },
    { op: 'abort', operation: 'push' },
    { op: 'reset' },
  ])('rejects %j', (action) => {
    expect(GitAction.safeParse(action).success).toBe(false)
  })
  it('CommitDraftRequest requires explicit confirmation', () => {
    expect(CommitDraftRequest.safeParse({ worktree, confirmed: true }).success).toBe(true)
    expect(CommitDraftRequest.safeParse({ worktree, confirmed: false }).success).toBe(false)
    expect(CommitDraftRequest.safeParse({ worktree, confirmed: true, extra: true }).success).toBe(false)
  })
  it('GitIgnoredRequest bounds the path count', () => {
    expect(GitIgnoredRequest.safeParse({ worktree, paths: Array(5000).fill('a') }).success).toBe(true)
    expect(GitIgnoredRequest.safeParse({ worktree, paths: Array(5001).fill('a') }).success).toBe(false)
  })
  const conflict = { worktree, path: 'a', fix: 'keep', force: false }
  it('ResolveConflictRequest validates the fix', () => {
    expect(ResolveConflictRequest.safeParse(conflict).success).toBe(true)
    expect(ResolveConflictRequest.safeParse({ ...conflict, fix: 'manual' }).success).toBe(false)
  })
  const file = { path: 'a', area: 'staged', token: 't' }
  it.each(['', '../a', 'src\\..\\a', '/a', 'C:\\a', '.GiT/config', 'a\0b', 'a'.repeat(4097)])(
    'rejects a bad path anywhere in a Git request (case %#)',
    (path) => {
      const paths = ['src/main.ts', path]
      for (const op of ['stage', 'unstage']) {
        expect(GitActionRequest.safeParse({ worktree, action: { op, paths } }).success).toBe(false)
      }
      expect(GitIgnoredRequest.safeParse({ worktree, paths }).success).toBe(false)
      expect(DiscardRequest.safeParse({ worktree, files: [file, { ...file, path }] }).success).toBe(false)
    },
  )
  it('DiscardRequest requires a token per change', () => {
    expect(DiscardRequest.safeParse({ worktree, files: [file] }).success).toBe(true)
    expect(DiscardRequest.safeParse({ worktree, files: [{ path: 'a', area: 'staged' }] }).success).toBe(false)
  })
})
describe('git.ts blame', () => {
  it('GitBlameHead supports SHA-1', () => {
    expect(GitBlameHead.safeParse(commitId).success).toBe(true)
    expect(GitBlameHead.safeParse(commitId.slice(1)).success).toBe(false)
    expect(GitBlameHead.safeParse(commitId + 'a').success).toBe(false)
    expect(GitBlameHead.safeParse(commitId.toUpperCase()).success).toBe(false)
  })
  it('GitBlameHead supports SHA-256', () => {
    expect(GitBlameHead.safeParse('b'.repeat(64)).success).toBe(true)
    expect(GitBlameHead.safeParse('b'.repeat(63)).success).toBe(false)
  })
  it('GitBlameHead accepts a shallow marker', () => {
    expect(GitBlameHead.safeParse(commitId + '+shallow').success).toBe(true)
    expect(GitBlameHead.safeParse(commitId + '+deep').success).toBe(false)
  })
  it('GitComparePoints requires bare commit ids', () => {
    expect(GitComparePoints.safeParse({ mergeBase: commitId, head: 'b'.repeat(64) }).success).toBe(true)
    expect(GitComparePoints.safeParse({ mergeBase: commitId, head: commitId + '+shallow' }).success).toBe(false)
  })
  const blame = {
    kind: 'ready',
    headOid: commitId,
    headText: 'first\nsecond\n',
    commits: [{ oid: commitId, author: 'a', authorEmail: 'a@example.org', authorTime: 1, summary: 'fix' }],
  }
  it('accepts one-based runs referencing zero-based commit indexes', () => {
    expect(GitBlame.safeParse({ ...blame, ranges: [1, 2, 0] }).success).toBe(true)
  })
  it.each([
    [1, 1],
    [0, 1, 0],
    [1, 0, 0],
    [1, 1, 1],
    [1, 3, 0],
    [1, 2, 0, 2, 1, 0],
  ])('refuses incomplete, overlapping or out-of-range runs %#', (...ranges) => {
    expect(GitBlame.safeParse({ ...blame, ranges }).success).toBe(false)
  })
})
