import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Ticket } from '@pitter/protocol'
import { expect, test, vi, onTestFinished } from 'vitest'
import { startTestServer, TOKEN } from './helpers.js'
import { localProfile, register, providers, ports, reply } from './local-workflow-fixture.js'
import { fixture } from './project-fixture.js'

test('two tickets can edit the same file concurrently without touching the selected checkout', async () => {
  const { path, put } = await fixture()
  put('file', 'pending')
  const dataDir = localProfile()
  const { hostId, roots } = await register(dataDir, [path])
  const workspace = { hostId, worktreeId: roots[0]!.worktree }
  const jobs: { cwd: string; sessionId: string; branch: string; before: string }[] = []
  const gate = Promise.withResolvers<void>()
  const localProviders = providers(async (turn) => {
    const { cwd, sessionId } = turn
    const branch = execFileSync('git', ['branch', '--show-current'], { cwd, encoding: 'utf8' }).trim()
    const file = join(cwd, 'file')
    const before = readFileSync(file, 'utf8')
    jobs.push({ cwd, sessionId, branch, before })
    if (cwd !== path) writeFileSync(file, sessionId)
    await gate.promise
    reply(turn)
  })
  const { server } = await startTestServer({ ...ports, dataDir, sessionToken: TOKEN, localProviders })
  onTestFinished(async () => {
    gate.resolve()
    await server.close()
  })
  async function post<T>(route: string, body: object): Promise<T> {
    const response = await fetch(server.url + '/api/v1/' + route, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + TOKEN, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    expect(response.status).toBe(200)
    return response.json() as Promise<T>
  }
  const { members } = await post<{ members: { id: string }[] }>('members', { name: 'Test', engine: 'claude' })
  for (const title of ['first', 'second']) {
    const { tickets } = await post<{ tickets: Ticket[] }>('tickets', {
      title,
      tag: 'manual',
      assigneeId: members[0]!.id,
      workspace,
    })
    await post('tickets/' + tickets.at(-1)!.id + '/start', {})
  }
  await vi.waitFor(() => expect(jobs.length).toBeGreaterThan(0), { timeout: 10000 })
  expect(jobs[0]!.cwd).not.toBe(path)
  await vi.waitFor(() => expect(jobs).toHaveLength(2), { timeout: 10000 })
  for (const key of ['cwd', 'branch', 'sessionId'] as const) expect(new Set(jobs.map((j) => j[key])).size).toBe(2)
  for (const job of jobs) {
    expect(job.before.trim()).toBe('first')
    expect(readFileSync(join(job.cwd, 'file'), 'utf8')).toBe(job.sessionId)
  }
  expect(readFileSync(join(path, 'file'), 'utf8')).toBe('pending')
}, 30000)
