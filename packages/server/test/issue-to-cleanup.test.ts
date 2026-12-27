import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CliTask, CliTicket, CreatedReview } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { agent, at, fakeDeps, repo, wt } from './cli-fixture.js'
import { startTestServer, TOKEN } from './helpers.js'

test('an imported issue follows an ordered task group to a linked PR and merged worktree and branch cleanup', async ({
  onTestFinished,
}) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'pitter-issue-'))
  onTestFinished(() => rmSync(dataDir, { recursive: true, force: true }))
  const project = repo({ path: join(dataDir, 'krill') })
  const topic = wt(join(dataDir, 'fix'), { branch: 'fix-13' })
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
      { cwd: project.path, encoding: 'utf8' },
    ).trim()
  mkdirSync(project.path)
  git('init', '--quiet', '-b', 'main')
  git('commit', '--allow-empty', '-m', 'base')
  git('worktree', 'add', '--quiet', '-b', topic.branch, topic.path)
  const worktrees = [wt(project.path, { isMain: true }), topic]
  const agents: ReturnType<typeof agent>[] = []
  const base = fakeDeps([{ name: 'local', local: true, agents, repos: [project], worktrees }])
  const candidate = { worktreeId: topic.id, branch: topic.branch, name: 'fix', repo: 'krill' }
  const { server } = await startTestServer(
    {},
    {
      dataDir,
      tailscale: null,
      orca: {
        ...base,
        localPairingCode: async () => '0',
        sendToAgent: async (_, a) => {
          agents.push(agent({ sessionId: a.id, worktreeId: topic.id, status: 'working' }))
          return { sessionId: a.id, delivery: 'submitted' }
        },
        waitForAgent: async () => ({ status: 'done', outcome: 'success', shared: false }),
        readAgent: async () => ({
          kind: 'chat',
          limited: false,
          entries: [{ kind: 'message', role: 'assistant', text: 'pitter: 끝냄', shortened: false }],
        }),
        git: {
          ...base.git,
          status: async (...args) => ({
            ...(await base.git.status(...args)),
            branch: topic.branch,
            head: git('-C', topic.path, 'rev-parse', 'HEAD'),
            hasUpstream: true,
          }),
        },
        mergedWorktrees: async () =>
          git('branch', '--merged', 'main', '--format=%(refname:short)', '--list', topic.branch) === topic.branch
            ? [candidate]
            : [],
      },
    },
  )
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
  const { id } = await call<{ id: string }>('/api/v1/hosts/local', { name: 'local' })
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
      from: { here: at(project.path) },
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
      .poll(() => agents.map((a) => a.sessionId), { timeout: 12000 })
      .toEqual(tasks.slice(0, i + 1).map((t) => t.sessionId))
    if (task.title !== 'review') git('-C', topic.path, 'commit', '--allow-empty', '-m', task.title)
    agents[i]!.status = 'idle'
    agents[i]!.updatedAt++
    await expect
      .poll(async () => (await call<{ task: CliTask }>(`/cli/v1/tasks/${task.id}`)).task.state, { timeout: 12000 })
      .toBe('done')
  }
  expect(agents).toHaveLength(3)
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
  git('worktree', 'remove', topic.path)
  worktrees.pop()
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
