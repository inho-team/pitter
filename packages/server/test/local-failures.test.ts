import { afterEach, expect, test, vi } from 'vitest'
import { koreanText } from '@pitter/protocol'
import { act } from '../src/projects/local-git-actions.js'
import { gitFailure, type Repository } from '../src/projects/local-git-command.js'
import * as projects from '../src/projects/local-projects.js'
import * as removal from '../src/projects/local-removal.js'
import { WorktreeService } from '../src/git/worktree-service.js'
import type { HostsService } from '../src/hosts/hosts-service.js'

type ServiceDeps = ConstructorParameters<typeof WorktreeService>[1]

afterEach(() => {
  vi.restoreAllMocks()
})

test.each([
  ['push', 'Authentication failed', 'access'],
  ['push', 'Permission denied (publickey)', 'access'],
  ['push', '[rejected] main -> main (non-fast-forward)', 'remote changes'],
  ['commit', 'Please tell me who you are', 'email'],
  ['commit', 'pre-commit hook declined', 'checks'],
  ['switch', 'a branch named private already exists', 'another name'],
  ['push', 'Could not resolve host', 'connection'],
  ['push', 'unexpected error', 'Git operation'],
])('only returns safe guidance for %s failures with %s', (op, diagnostic, tip) => {
  const message = gitFailure(
    op,
    Buffer.from(diagnostic + ' https://example.invalid/private/path?value=hidden-data /private/home'),
  ).message
  expect(message).toContain(tip)
  expect(message).not.toMatch(/private|hidden-data|https:/)
  expect(koreanText(message)).toMatch(/[가-힣]/)
})

test.each([true, false])('reports partial success only after the commit succeeds (%s)', async (saved) => {
  const calls: string[] = []
  const git = {
    text: async (op: string) => (op === 'remote' ? 'origin' : 'main'),
    optional: async () => undefined,
    run: async ([op]: string[]) => {
      calls.push(op!)
      if (op === 'commit' && !saved) throw gitFailure('commit', Buffer.from('pre-commit hook declined'))
      if (op === 'push') throw gitFailure('push', Buffer.from('authentication failed for hidden-data'))
    },
  } as unknown as Repository
  const err = await act(git, { op: 'commit', message: 'Work', push: true }).catch((e: Error) => e)
  expect(err).toBeInstanceOf(Error)
  const message = (err as Error).message
  expect(message.includes('Committed locally')).toBe(saved)
  expect(message).toContain(saved ? 'access' : 'checks')
  expect(message).not.toContain('hidden-data')
  expect(koreanText(message)).toMatch(/[가-힣]/)
  expect(calls).toEqual(saved ? ['commit', 'push'] : ['commit'])
})

test('a live local terminal blocks removal without closing it or touching the folder', async () => {
  const close = vi.fn()
  const checkout = vi.fn()
  const hosts = {
    localProjects: () => ({ checkout }),
    localTerminals: async () => [{ worktreeId: 'w', alive: true }],
  } as unknown as HostsService
  const service = new WorktreeService(hosts, {} as ServiceDeps, { close }, { dropWorktree: vi.fn() })
  await expect(
    service.remove('local', { worktree: 'w', token: 'review', force: false, deleteBranch: false }),
  ).rejects.toThrow('terminal')
  expect(close).not.toHaveBeenCalled()
  expect(checkout).not.toHaveBeenCalled()
})

test.each(['late terminal', 'server', 'unknown'])('blocks removal without running Git for %s', async (reason) => {
  const command = vi.spyOn(projects, 'projectGit').mockRejectedValue(new Error('unexpected command'))
  const review = vi.spyOn(removal, 'localCheck').mockResolvedValue({
    tree: { created: {}, repoId: 'repo', path: 'folder' },
    check: { token: 'review' },
    safe: reason !== 'server',
    occupied: reason === 'server',
  } as Awaited<ReturnType<typeof removal.localCheck>>)
  const list = vi
    .fn()
    .mockResolvedValueOnce([
      { worktreeId: 'other', alive: true },
      { worktreeId: 'w', alive: false },
    ])
    .mockResolvedValue([{ worktreeId: 'w', alive: true }])
  if (reason === 'unknown') list.mockReset().mockRejectedValue(new Error('private path'))
  const hosts = {
    localProjects: () => ({ repository: async () => ({ path: 'root' }) }),
    localTerminals: list,
  } as unknown as HostsService
  const close = vi.fn()
  const service = new WorktreeService(hosts, {} as ServiceDeps, { close }, { dropWorktree: vi.fn() })
  await expect(
    service.remove('local', { worktree: 'w', token: 'review', force: false, deleteBranch: false }),
  ).rejects.toThrow(reason === 'late terminal' ? 'Close the terminal' : 'Check for running servers')
  expect(review).toHaveBeenCalledTimes(reason === 'unknown' ? 0 : 1)
  expect(command).not.toHaveBeenCalled()
  expect(close).not.toHaveBeenCalled()
})
