import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CliTask, CliTicket, CreatedReview } from '@pitter/protocol'
import { vi, expect, test } from 'vitest'
import { at } from './cli-fixture.js'
import { ports, providers, reply } from './local-workflow-fixture.js'
import { openStore } from '../src/storage/store.js'
import { localIdentity } from '../src/hosts/local-identity.js'
import { LocalProjects } from '../src/projects/local-projects.js'
import type { ProviderTurn } from '../src/agents/local-provider.js'
import { startTestServer, TOKEN } from './helpers.js'

vi.mock('../src/projects/github.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/projects/github.js')>()
  return {
    ...original,
    github: async (path: string, body?: object) => {
      if (path === 'repos/me/app/pulls' && body) {
        expect(body).toMatchObject({ head: 'fix-13', base: 'main', body: 'Closes #13' })
        return { number: 7, html_url: 'https://github.com/me/app/pull/7' }
      }
      if (path.startsWith('repos/me/app/pulls?')) return []
      if (path === 'repos/me/app') return { default_branch: 'main' }
      throw new Error('Unexpected GitHub request')
    },
  }
})
vi.mock('../src/hosts/local-machine.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/hosts/local-machine.js')>()
  return {
    ...original,
    localMachine: () =>
      original.localMachine(
        async () => [],
        async () => ({ listeners: '', processes: '', uid: undefined }),
        () => {
          throw new Error('Unexpected signal')
        },
      ),
  }
})
test('an imported issue follows an ordered task group to a linked PR and merged worktree and branch cleanup', async ({
  onTestFinished,
}) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'pitter-issue-'))
  onTestFinished(() => rmSync(dataDir, { recursive: true, force: true }))
  const path = join(dataDir, 'krill')
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      [
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'commit.gpgSign=false',
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.invalid',
        ...args,
      ],
      { cwd: path, encoding: 'utf8' },
    ).trim()
  mkdirSync(path)
  git('init', '--quiet', '-b', 'main')
  git('commit', '--allow-empty', '-m', 'base')
  git('remote', 'add', 'origin', 'https://github.com/me/app.git')
  const store = openStore(dataDir)
  const projects = new LocalProjects(store, () => {})
  const { id } = localIdentity(store)
  const project = await projects.register(path)
  const made = await projects.create({
    requestId: randomUUID(),
    repoId: project.id,
    name: 'fix-13',
    baseBranch: 'main',
  })
  const topic = await projects.checkout(made.worktreeId)
  store.close()
  const agents: { turn: ProviderTurn; finish: () => void }[] = []
  const candidate = { worktreeId: topic.id, branch: topic.branch, name: topic.displayName, repo: 'krill' }
  const { server } = await startTestServer({
    ...ports,
    dataDir,
    localProviders: providers(async (turn) => {
      const done = Promise.withResolvers<void>()
      agents.push({ turn, finish: done.resolve })
      await done.promise
      reply(turn, 'pitter: 끝냄')
    }),
  })
  onTestFinished(() => server.close())
  const { token } = JSON.parse(readFileSync(join(dataDir, 'cli.json'), 'utf8')) as { token: string }
  async function call<T>(path: string, body?: unknown, method = body ? 'POST' : 'GET'): Promise<T> {
    const res = await fetch(server.url + path, {
      method,
      headers: {
        authorization: `Bearer ${path.startsWith('/cli/') ? token : TOKEN}`,
        'content-type': 'application/json',
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    const result = await res.json()
    expect(res.ok, JSON.stringify(result)).toBe(true)
    return result as T
  }
  const host = `/api/v1/hosts/${id}`
  const issue = { issue: 'https://github.com/me/app/issues/13', title: 'Fix login' }
  const importIssue = () => call<{ ticket: CliTicket }>('/cli/v1/tickets', issue)
  const { ticket } = await importIssue()
  const tasks: CliTask[] = []
  for (const title of ['implement', 'review', 'repair']) {
    const after = tasks.at(-1)?.id
    const { started } = await call<{ started: { task: CliTask } }>('/cli/v1/tasks', {
      requestId: randomUUID(),
      title,
      body: ticket.title,
      ticket: ticket.key,
      group: ticket.key,
      after,
      agent: 'codex',
      worktreeId: topic.id,
      from: { here: at(path) },
    })
    expect(started.task).toMatchObject({
      ticket: ticket.key,
      group: ticket.key,
      worktreeId: topic.id,
      state: after ? 'waiting' : 'working',
    })
    tasks.push(started.task)
  }
  for (const [i, task] of tasks.entries()) {
    await expect
      .poll(() => agents.map((a) => a.turn.sessionId), { timeout: 12000 })
      .toEqual(tasks.slice(0, i + 1).map((t) => t.sessionId))
    if (task.title !== 'review') git('-C', topic.path, 'commit', '--allow-empty', '-m', task.title)
    agents[i]!.finish()
    await expect
      .poll(async () => (await call<{ task: CliTask }>(`/cli/v1/tasks/${task.id}`)).task.state, { timeout: 12000 })
      .toBe('done')
  }
  expect(agents).toHaveLength(3)
  git('update-ref', 'refs/remotes/origin/' + topic.branch, git('rev-parse', topic.branch))
  const pr = await call<CreatedReview>(host + '/review', {
    worktree: tasks[2]!.worktreeId,
    branch: topic.branch,
    repo: { owner: 'me', repo: 'app' },
    base: 'main',
    title: ticket.title,
    body: 'Closes #13',
    draft: false,
    push: false,
  })
  if (pr.state !== 'created') throw new Error(JSON.stringify(pr))
  expect(pr.url).toBe('https://github.com/me/app/pull/7')
  await call('/cli/v1/tickets/' + ticket.key, { link: pr.url }, 'PATCH')
  expect((await importIssue()).ticket).toMatchObject({ key: ticket.key, issue: issue.issue, link: pr.url })
  const candidates = () => call(host + '/worktrees/merged')
  expect(await candidates()).toEqual([])
  const head = git('rev-parse', topic.branch)
  git('merge', '--no-ff', '--no-edit', topic.branch)
  expect(await candidates()).toEqual([candidate])
  const resources = host + '/worktrees/resources'
  expect(await call(resources)).toEqual([])
  const check = await call<{ token: string }>(host + '/worktrees/removal?worktree=' + encodeURIComponent(topic.id))
  expect(
    await call(host + '/worktrees/remove', {
      worktree: topic.id,
      token: check.token,
      deleteBranch: false,
      force: false,
      merged: true,
    }),
  ).toMatchObject({ state: 'removed', branch: 'kept' })
  const branch = { kind: 'branch', repoId: project.id, branch: topic.branch, head }
  expect(await call(resources)).toEqual([branch])
  expect(await call(resources, branch)).toEqual({ removed: true })
  expect(await call(resources)).toEqual([])
  expect(git('branch', '--format=%(refname:short)')).toBe('main')
  expect(JSON.parse(readFileSync(join(dataDir, 'removed-branches.jsonl'), 'utf8'))).toMatchObject({
    hostId: id,
    repoId: project.id,
    branch: topic.branch,
    head,
  })
}, 60000)
