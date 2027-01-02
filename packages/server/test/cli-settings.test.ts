import { Hono } from 'hono'
import { test, expect, vi } from 'vitest'
import { starter, type AwakeSetting, type ApprovalRequest, type DraftEdit, type DraftTarget } from '@pitter/protocol'
import { Approvals } from '../src/shared/approvals.js'
import { mountCliSettings } from '../src/cli/cli-settings.js'
import { ProjectDefaultsStore } from '../src/projects/project-defaults.js'
import { TeamsService } from '../src/teams/teams.js'
import { draftSettings, draftKeys } from '../src/hosts/templates.js'
import { tempStore } from './temp-store.js'

function setup() {
  const store = tempStore()
  const teams = new TeamsService(store)
  const bot = teams.createMember({ name: 'Writer', engine: 'codex' }).members[0]!
  const team = teams.createTeam({ name: 'Docs', color: 'blue', memberIds: [bot.id] }).teams[0]!
  const catalog = { repos: [{ id: 'repo', hidden: false, name: 'Docs' }], worktrees: [{ id: 'tree', repoId: 'repo' }] }
  const hosts = {
    worktrees: async () => catalog,
    templates: async (target: DraftTarget, edit?: DraftEdit) =>
      draftSettings(store, await draftKeys({ worktrees: async () => catalog }, target), edit),
  }
  const projects = new ProjectDefaultsStore(store, hosts, () => teams.snapshot())
  let awake: AwakeSetting = { mode: 'off', screen: false }
  const logs = {
    read: vi.fn(async () => ({
      log: 'test',
      lines: Array.from({ length: 110 }, (_, seq) => ({ seq, text: 'example', at: '', level: 'info' as const })),
    })),
  }
  const approvals = new Approvals(
    () => {},
    async () => null,
  )
  let pending: ApprovalRequest[] = []
  approvals.watch((items) => {
    pending = items.filter((r) => r.state === 'pending')
  })
  const app = new Hono()
  mountCliSettings(app, {
    teams,
    approvals,
    hosts,
    projects,
    awake: {
      get: () => ({ ...awake, active: false }),
      set: (input) => {
        awake = input
        return { ...awake, active: true }
      },
    },
    logs,
  })
  const send = (input: object, signal?: AbortSignal) =>
    app.request('/settings', { method: 'POST', body: JSON.stringify(input), ...(signal ? { signal } : {}) })
  const review = async () => {
    await vi.waitFor(() => expect(pending).toHaveLength(1))
    const request = pending[0]!
    expect(request.impact).toBe('')
    const { token, digest, impact } = approvals.preview(request.id, 'phone')!
    const decide = (decision: 'approve' | 'deny') =>
      approvals.decide(request.id, 'phone', { token: token!, digest, decision })
    return { decide, impact }
  }
  return {
    store,
    teams,
    bot,
    team,
    projects,
    hosts,
    send,
    review,
    logs,
    get pending() {
      return pending
    },
  }
}

test('only a fresh, single-use approval changes bot instructions and the change survives reopening', async () => {
  const f = setup()
  const target = { kind: 'bot', id: f.bot.id }
  const change = { op: 'update', target, patch: { instructions: 'List risks first.' } }
  const request = f.send(change)
  const { decide, impact } = await f.review()
  expect(impact).toContain('List risks first.')
  expect(f.teams.member(f.bot.id).instructions).toBe('')
  expect(await decide('approve')).toBe(true)
  expect((await request).status).toBe(200)
  expect(await decide('approve')).toBe(false)
  expect(new TeamsService(f.store).member(f.bot.id).instructions).toBe('List risks first.')
  const second = f.send(change)
  const stale = await f.review()
  f.teams.patchMember(f.bot.id, { instructions: 'Newer' })
  expect(await stale.decide('approve')).toBe(false)
  expect((await second).status).toBe(403)
  expect(f.teams.member(f.bot.id).instructions).toBe('Newer')
})

test('assistant and team changes are applied separately; cancellation and refusal leave the original values', async () => {
  const f = setup()
  const change = { op: 'update', target: { kind: 'team', id: f.team.id }, patch: { owns: 'Manuals' } }
  const refused = f.send(change)
  await (await f.review()).decide('deny')
  expect((await refused).status).toBe(403)
  const abort = new AbortController()
  const canceled = f.send(change, abort.signal)
  await f.review()
  abort.abort()
  expect((await canceled).status).toBe(403)
  expect(f.teams.snapshot().teams[0]?.owns).toBe('')
  for (const input of [
    change,
    { op: 'update', target: { kind: 'bot', id: 'assistant' }, patch: { instructions: 'Be concise.' } },
  ]) {
    const request = f.send(input)
    await (await f.review()).decide('approve')
    expect((await request).status).toBe(200)
  }
  expect(f.teams.snapshot().assistantBot?.instructions).toBe('Be concise.')
  expect(f.teams.snapshot().teams[0]?.owns).toBe('Manuals')
})

test('project defaults merge without erasing unrelated fields and refuse a concurrent update', async () => {
  const f = setup()
  const scope = { hostId: 'here', projectId: 'repo' }
  await f.projects.replace(scope, { limit: 2, language: 'ko' })
  const input = { op: 'update', target: { kind: 'project', host: 'here', id: 'repo' }, patch: { limit: 3 } }
  const request = f.send(input)
  await (await f.review()).decide('approve')
  expect((await request).status).toBe(200)
  expect(await f.projects.read(scope)).toEqual({ limit: 3, language: 'ko' })
  const next = f.send(input)
  const review = await f.review()
  await f.projects.replace(scope, { limit: 7 })
  await review.decide('approve')
  expect((await next).ok).toBe(false)
  expect(await f.projects.read(scope)).toEqual({ limit: 7 })
})

test('a client cannot claim approval; a draft is saved only after approval and can be reset', async () => {
  const f = setup()
  const target = { personal: true } as const
  const draft = starter('handoff', 'ko')
  const edit = { target, name: 'handoff', scope: 'personal', draft, previous: null }
  expect((await f.send({ op: 'template', edit: { ...edit, approved: true } })).status).toBe(400)
  expect(f.pending).toHaveLength(0)
  const pending = f.send({ op: 'template', edit })
  const review = await f.review()
  expect(review.impact).toContain(draft.body.split('\n')[0])
  expect(await f.hosts.templates(target)).toEqual({})
  await review.decide('approve')
  expect((await pending).ok).toBe(true)
  expect((await f.hosts.templates(target)).personal?.handoff).toEqual(draft)
  const reset = f.send({ op: 'template', edit: { ...edit, draft: null, previous: draft } })
  await (await f.review()).decide('approve')
  expect((await reset).ok).toBe(true)
  expect((await f.hosts.templates(target)).personal?.handoff).toBeUndefined()
})

test('log reads are bounded and gated, invalid sleep settings never produce an approval', async () => {
  const f = setup()
  const target = { kind: 'awake' }
  expect((await f.send({ op: 'update', target, patch: { mode: 'unknown' } })).status).toBe(400)
  expect(f.pending).toHaveLength(0)
  const sleep = f.send({ op: 'update', target, patch: { mode: 'agents' } })
  await (await f.review()).decide('approve')
  expect((await sleep).ok).toBe(true)
  expect(await (await f.send({ op: 'show', target })).json()).toMatchObject({
    result: { mode: 'agents', screen: false },
  })
  const request = f.send({ op: 'logs' })
  const review = await f.review()
  expect(f.logs.read).not.toHaveBeenCalled()
  await review.decide('approve')
  expect(await (await request).json()).toHaveProperty('result.length', 100)
})
