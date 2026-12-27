import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CliTask, CliTicket, CreatedReview } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { agent, at, fakeDeps, wt } from './cli-fixture.js'
import { startTestServer, TOKEN } from './helpers.js'

test('an imported issue follows an ordered task group to a linked PR and a merged cleanup candidate', async ({
  onTestFinished,
}) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'pitter-issue-'))
  onTestFinished(() => rmSync(dataDir, { recursive: true, force: true }))
  const topic = wt('/p/fix', { branch: 'fix-13' })
  const agents: ReturnType<typeof agent>[] = []
  const base = fakeDeps([{ name: 'local', local: true, agents, worktrees: [wt('/p/krill', { isMain: true }), topic] }])
  const candidate = { worktreeId: topic.id, branch: topic.branch, name: 'fix', repo: 'krill' }
  let merged = false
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
            head: 'a'.repeat(40),
            hasUpstream: true,
          }),
        },
        mergedWorktrees: async () => (merged ? [candidate] : []),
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
      from: { here: at('/p/krill') },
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
  merged = true
  expect(await candidates()).toEqual([candidate])
}, 60000)
