import { expect, test, vi } from 'vitest'
import type { GitCommit } from '@pitter/protocol'
import { draftOf, since, ReviewService } from '../src/git/reviews.js'
import { localReviews } from '../src/projects/local-reviews.js'
import { SignInRequired, type GitHubRequest } from '../src/projects/github.js'
import { fixture } from './project-fixture.js'

async function rig() {
  const t = await fixture()
  const { run, worktree, ports, hostId } = t
  const request = vi.fn<GitHubRequest>()
  request.mockImplementation(async () => {
    throw new Error('unexpected GitHub request')
  })
  ports.reviews = localReviews((id) => t.projects.root(id, true), request)
  const service = new ReviewService(t.hosts)
  const repo = { owner: 'example', repo: 'project' }
  const head = run('rev-parse', 'HEAD')
  const input = {
    worktree,
    branch: 'topic',
    base: 'main',
    repo,
    title: 'Review',
    body: 'Body',
    push: false,
    draft: false,
  }
  const url = 'https://github.com/example/project/pull/1'
  const pull = {
    number: 1,
    state: 'open',
    draft: false,
    title: 'Review',
    head: { ref: 'topic', sha: head },
    base: { ref: 'main', sha: head },
    html_url: url,
    merged_at: null,
  }
  run('remote', 'add', 'origin', 'git@github.com:example/project.git')
  run('checkout', '-qb', 'topic')
  run('update-ref', 'refs/remotes/origin/main', head)
  run('update-ref', 'refs/remotes/origin/topic', head)
  run('branch', '--set-upstream-to=origin/topic')
  const status = () => service.status(hostId, worktree)
  return { ...t, status, request, service, repo, head, input, url, pull }
}
test('discovers the GitHub repository from the approved project and handles missing credentials', async () => {
  const { status, request, repo, pull, run } = await rig()
  request.mockResolvedValueOnce({ default_branch: 'main' }).mockResolvedValueOnce([])
  expect(await status()).toMatchObject({ repo, branch: 'topic', base: 'main', block: null, lookup: 'not_found' })
  request
    .mockResolvedValueOnce({ default_branch: 'main' })
    .mockResolvedValueOnce([pull])
    .mockResolvedValueOnce({ check_runs: [] })
  expect(await status()).toMatchObject({ pr: { number: 1 }, lookup: 'found', block: 'existing_review' })
  request.mockRejectedValueOnce(new SignInRequired()).mockResolvedValueOnce([])
  expect(await status()).toMatchObject({ block: 'auth_required', lookup: 'unavailable' })
  run('remote', 'set-url', 'origin', 'https://github.com.invalid/example/project')
  expect(await status()).toMatchObject({ block: 'unsupported_provider' })
  run('remote', 'remove', 'origin')
  expect(await status()).toMatchObject({ block: 'unsupported_provider' })
  run('checkout', '-q', '--detach')
  expect(await status()).toMatchObject({ block: 'detached_head' })
  expect(request).toHaveBeenCalledTimes(8)
  expect(request).toHaveBeenCalledWith('repos/example/project/pulls/1', undefined)
})
test('refuses changed targets and a different push remote before writing', async () => {
  const { input, hostId, service, request, run, ports } = await rig()
  const act = vi.spyOn(ports.git, 'act').mockRejectedValue(new Error('disabled'))
  for (const patch of [{ branch: 'other' }, { repo: { owner: 'other', repo: 'project' } }])
    expect(await service.create(hostId, { ...input, ...patch, push: true })).toMatchObject({ reason: 'changed' })
  expect(await service.create(hostId, input, 'obsolete')).toMatchObject({ reason: 'changed' })
  run('remote', 'set-url', '--push', 'origin', 'https://github.com/example/other.git')
  expect(await service.create(hostId, { ...input, push: true })).toMatchObject({ reason: 'changed' })
  expect(act).not.toHaveBeenCalled()
  expect(request).not.toHaveBeenCalled()
})
test('reports line counts only for the matching PR revision and keeps zero counts', async () => {
  const { status, request, pull } = await rig()
  const full = { ...pull, additions: 42, deletions: 0 }
  let detail: unknown = full
  request.mockImplementation(async (path) => {
    if (path === 'repos/example/project') return { default_branch: 'main' }
    if (path.startsWith('repos/example/project/pulls?')) return [pull]
    if (path.endsWith('/check-runs?per_page=100&page=1')) return { check_runs: [] }
    if (path === 'repos/example/project/pulls/1' && detail) return detail
    throw new Error('Unavailable')
  })
  expect((await status()).pr).toMatchObject({ additions: 42, deletions: 0 })
  for (detail of [
    { ...pull, additions: 1 },
    { ...full, deletions: -1 },
    { ...full, number: 2 },
    { ...full, html_url: 'https://github.com/example/other/pull/1' },
    { ...full, head: { ...pull.head, sha: 'a'.repeat(40) } },
    { ...full, base: { ...pull.base, sha: 'b'.repeat(40) } },
    null,
  ]) {
    const result = await status()
    expect(result).toMatchObject({ lookup: 'found', pr: { number: 1, title: pull.title } })
    expect(result.pr).not.toHaveProperty('additions')
    expect(result.pr).not.toHaveProperty('deletions')
  }
})

test('checks the branch once after an uncertain create, never repeats the write', async () => {
  const { service, hostId, input, request, pull, url } = await rig()
  request.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('lost reply')).mockResolvedValueOnce([pull])
  expect(await service.create(hostId, input)).toEqual({ state: 'created', number: 1, url })
  expect(request.mock.calls.filter(([, body]) => body)).toHaveLength(1)
  request.mockResolvedValueOnce([pull])
  expect(await service.create(hostId, input)).toMatchObject({ state: 'exists' })
})
test('checks the PR head and groups failed jobs before rerunning a workflow', async () => {
  const { service, request, hostId, pull, worktree, repo, head } = await rig()
  const q = { worktree, repo, head, number: 1 }
  const run = {
    name: 'build',
    id: 23,
    status: 'completed',
    conclusion: 'failure',
    head_sha: head,
    started_at: null,
    completed_at: null,
    html_url: 'https://github.com/example/project/actions/runs/9/job/23',
  }
  const checks = { check_runs: [run, { ...run, id: 24 }] }
  request.mockResolvedValueOnce(pull).mockResolvedValueOnce(checks)
  expect(await service.checks(hostId, { ...q, head: 'old' })).toMatchObject([{ stale: true }, { stale: true }])
  request.mockResolvedValueOnce(pull)
  expect(await service.rerun(hostId, { ...q, head: 'old' })).toEqual({ count: 0 })
  request
    .mockResolvedValueOnce(pull)
    .mockResolvedValueOnce(checks)
    .mockResolvedValueOnce(run)
    .mockResolvedValueOnce(pull)
    .mockResolvedValueOnce(null)
  expect(await service.rerun(hostId, q)).toEqual({ count: 1 })
  expect(request).toHaveBeenLastCalledWith('repos/example/project/actions/runs/9/rerun-failed-jobs', {})
  request
    .mockResolvedValueOnce(run)
    .mockResolvedValueOnce([{ path: 'file', start_line: 3, message: 'error' }])
    .mockResolvedValueOnce({ jobs: [{ name: 'build', steps: [{ name: 'test', conclusion: 'failure' }] }] })
  expect(await service.check(hostId, { worktree, repo, name: 'build', url: null, checkRunId: 23 })).toMatchObject({
    annotations: [{ line: 3 }],
    jobs: [{ failedSteps: ['test'] }],
  })
})
const commit = (id: string, parents: string[], message = id): GitCommit => ({
  id,
  shortId: id,
  parents,
  subject: message.split('\n')[0]!,
  message,
  time: 0,
  refs: [],
})

test('leaves out commits of another merged branch and picks only commits after the split', () => {
  const list = [commit('d', ['c', 'm']), commit('m', ['x']), commit('c', ['b']), commit('b', ['a']), commit('a', [])]
  expect(since(list, 'd', 'a').map((c) => c.id)).toEqual(['d', 'c', 'b'])
  expect(since(list, 'a', 'a')).toEqual([])
})

test('with one commit its text becomes the PR text, with several their subjects are collected', () => {
  const one = commit('a', [], 'feat: one\n\nReason\n\nCo-Authored-By: x <x@y>')
  expect(draftOf([one])).toEqual({ title: 'feat: one', body: 'Reason', commits: 1 })
  expect(draftOf([commit('b', [], 'fix: two'), one])).toEqual({
    title: 'feat: one',
    body: '- feat: one\n- fix: two',
    commits: 2,
  })
})
