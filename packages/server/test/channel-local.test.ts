import { TicketsService } from '../src/teams/tickets.js'
import { TeamsService } from '../src/teams/teams.js'
import { randomUUID } from 'node:crypto'
import { rig } from './workflow-engine-rig.js'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_PERSONALITY, type Member } from '@pitter/protocol'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { ProviderTurn } from '../src/agents/local-provider.js'
import { LocalSessions } from '../src/agents/local-session.js'
import { BotHomes, resolveBotRoot } from '../src/channels/bot-home.js'
import { ChannelService } from '../src/channels/channels.js'
import { LocalProjects } from '../src/projects/local-projects.js'
import { openStore } from '../src/storage/store.js'

const member: Member = {
  id: 'editor',
  name: 'Editor',
  engine: 'codex',
  role: 'Editor',
  color: 'green',
  createdAt: 1,
  instructions: '',
  personality: DEFAULT_PERSONALITY,
}

async function fixture(home = false, gate?: Promise<void>, members = [member]) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'pitter-channel-')))
  const dir = join(root, 'bots')
  const project = join(root, 'project')
  mkdirSync(project)
  const run = vi.fn(async (turn: ProviderTurn) => {
    turn.connected(turn.sessionId)
    turn.started(randomUUID())
    await gate
    turn.item({
      kind: 'assistant',
      id: 'answer',
      revision: 1,
      text: turn.text.endsWith('later') ? 'Later reply' : 'Original reply',
    })
  })
  const onReply = vi.fn()
  function open() {
    const store = openStore(root)
    const projects = new LocalProjects(store, () => {})
    const sessions = new LocalSessions({
      store,
      providers: [{ id: member.engine, available: async () => true, run }],
      resolve: (_, id) => (id.startsWith('bot::') ? resolveBotRoot(dir, id) : projects.root(id)),
    })
    const hosts = {
      localProjects: (hostId: string) => (hostId === 'local' ? projects : undefined),
      summaries: () => [{ id: 'local', name: 'Local', isLocal: true, state: 'connected' as const }],
      worktrees: () => projects.list(),
      localSessions: sessions,
    }
    const homes = new BotHomes({ dir, hosts })
    const { engine, workflows } = rig({ members, teams: [] })
    const roster = new TeamsService(store)
    const tickets = new TicketsService(store, roster)
    const service = new ChannelService({
      tickets,
      onReply,
      teams: () => roster.snapshot().teams,
      members: () => [...members, ...roster.snapshot().members],
      runner: engine,
      workflows,
      store,
      hosts,
      allowed: () => true,
      ...(home ? { homes } : {}),
    })
    return {
      service,
      roster,
      tickets,
      sessions,
      projects,
      homes,
      close() {
        service.close()
        sessions.dispose()
        store.close()
      },
    }
  }
  let current = open()
  onTestFinished(() => {
    current.close()
    rmSync(root, { recursive: true, force: true })
  })
  const ref = { hostId: 'local', worktreeId: (await current.projects.register(project)).worktree }
  const id = randomUUID()
  const post = { kind: 'post' as const, id, roomId: 'dm:editor', text: 'Review', dmRef: ref }
  return {
    ...current,
    onReply,
    dir,
    ref,
    project,
    run,
    post,
    reopen() {
      current.close()
      current = open()
      return current
    },
  }
}

it('restores the ticket response once in its original thread after a later turn has finished', async () => {
  const gate = Promise.withResolvers<void>()
  const t = await fixture(true, gate.promise)
  t.service.act(t.post, 'ticket-1')
  await vi.waitFor(() => expect(t.run).toHaveBeenCalledOnce())
  expect(t.run.mock.calls[0]![0].cwd).toBe(join(t.dir, member.id))
  expect(existsSync(join(t.dir, member.id, '.claude', 'settings.json'))).toBe(false)
  expect((await t.projects.list()).worktrees).toHaveLength(1)
  const { id: requestId, sessionId } = t.service.snapshot().runs[0]!
  t.service.close()
  gate.resolve()
  const hostId = 'local'
  expect(await t.sessions.waitAutomation({ hostId, requestId, timeoutMs: 5000 })).toMatchObject({ status: 'done' })
  await t.sessions.submitAutomation({ hostId, sessionId: sessionId!, requestId: 'other', text: 'later' })
  await t.sessions.waitAutomation({ hostId, requestId: 'other', timeoutMs: 5000 })
  const { service } = t.reopen()
  await vi.waitFor(() => expect(service.snapshot().runs[0]).toMatchObject({ state: 'done', ticketId: 'ticket-1' }))
  expect(
    t
      .reopen()
      .service.snapshot()
      .messages.filter((m) => m.author),
  ).toMatchObject([{ threadId: t.post.id, text: 'Original reply' }])
  expect(t.run).toHaveBeenCalledTimes(2)
})

it('reuses a project thread and refuses an unregistered folder', async () => {
  const t = await fixture()
  t.service.act(t.post)
  await vi.waitFor(() => expect(t.service.snapshot().runs[0]?.state).toBe('done'))
  t.service.act({ ...t.post, id: randomUUID(), threadId: t.post.id, text: 'later' })
  await vi.waitFor(() => expect(t.service.snapshot().runs[1]?.state).toBe('done'))
  expect(t.service.snapshot().sessions).toHaveLength(1)
  expect(t.run.mock.calls.map(([turn]) => turn.cwd)).toEqual([t.project, t.project])
  t.service.act({ ...t.post, id: randomUUID(), dmRef: { ...t.ref, worktreeId: 'missing' } })
  await vi.waitFor(() => expect(t.service.snapshot().runs[2]?.state).toBe('failed'))
  expect(t.run).toHaveBeenCalledTimes(2)
})

it('replays one workflow step from its durable response without resubmission', async () => {
  const t = await fixture()
  const step = (service: ChannelService) =>
    service.processWork(member, t.ref, 'Review', new AbortController().signal, () => {}, 'step-1')
  expect(await step(t.service)).toBe('Original reply')
  expect(await step(t.reopen().service)).toBe('Original reply')
  expect(t.run).toHaveBeenCalledOnce()
})

it('rejects a bot folder replaced with a symlink before opening or resuming it', async () => {
  const t = await fixture(true)
  const place = await t.homes.open(member)
  const path = join(t.dir, member.id)
  renameSync(path, path + '-old')
  symlinkSync(t.project, path, process.platform === 'win32' ? 'junction' : 'dir')
  await expect(resolveBotRoot(t.dir, place!.worktreeId)).rejects.toThrow()
  await expect(t.homes.open(member)).rejects.toThrow()
  expect(existsSync(join(t.project, 'AGENTS.md'))).toBe(false)
})

it('keeps an interrupted turn unconfirmed across restart and never resends it', async () => {
  const gate = Promise.withResolvers<void>()
  const t = await fixture(false, gate.promise)
  t.service.act(t.post)
  await vi.waitFor(() => expect(t.run).toHaveBeenCalledOnce())
  const { service } = t.reopen()
  gate.resolve()
  await vi.waitFor(() => expect(service.snapshot().runs[0]?.state).toBe('unknown'))
  expect(t.reopen().service.snapshot().messages).toHaveLength(1)
  expect(t.run).toHaveBeenCalledOnce()
})

it('lets two bots answer together from separate homes while keeping their shared delegation target', async () => {
  const gate = Promise.withResolvers<void>()
  const members = [member, { ...member, id: 'reviewer', name: 'Reviewer' }]
  const t = await fixture(true, gate.promise, members)
  const participants = members.map(({ id }) => ({ memberId: id, ref: t.ref }))
  t.service.act({ kind: 'room', room: { name: 'review', leadId: member.id, participants } })
  const roomId = t.service.snapshot().rooms[0]!.id
  const id = randomUUID()
  try {
    t.service.act({ kind: 'post', roomId, id, text: '@all review' })
    await vi.waitFor(() => expect(t.run).toHaveBeenCalledTimes(2), { timeout: 3000 })
    expect(t.run.mock.calls.map(([turn]) => turn.cwd).sort()).toEqual(members.map((m) => join(t.dir, m.id)))
    expect(t.service.snapshot().runs.map((r) => r.ref)).toEqual([t.ref, t.ref])
    t.service.act({ kind: 'post', roomId, id: randomUUID(), threadId: id, text: '@Editor later' })
    expect(t.service.snapshot().runs[2]?.state).toBe('queued')
  } finally {
    gate.resolve()
  }
  await vi.waitFor(() => expect(t.service.snapshot().runs.map((r) => r.state)).toEqual(['done', 'done', 'done']))
  expect(t.service.snapshot().sessions).toHaveLength(2)
})

it('serializes project turns when neither bot can open a home', async () => {
  const gate = Promise.withResolvers<void>()
  const other = { ...member, id: 'reviewer', name: 'Reviewer' }
  const t = await fixture(true, gate.promise, [member, other])
  vi.spyOn(t.homes, 'open').mockResolvedValue(undefined)
  try {
    t.service.act(t.post)
    t.service.act({ ...t.post, roomId: 'dm:reviewer', id: randomUUID() })
    await vi.waitFor(() => expect(t.run).toHaveBeenCalledOnce())
    expect(t.service.snapshot().runs[1]?.state).toBe('queued')
  } finally {
    gate.resolve()
  }
  await vi.waitFor(() => expect(t.service.snapshot().runs.map((r) => r.state)).toEqual(['done', 'done']))
  expect(t.run.mock.calls.map(([turn]) => turn.cwd)).toEqual([t.project, t.project])
})

it('announces a final DM once and keeps delegated ticket replies silent across reloads', async () => {
  const t = await fixture(true)
  t.service.act(t.post)
  await vi.waitFor(() => expect(t.onReply).toHaveBeenCalledOnce())
  expect(t.onReply.mock.calls[0]![0]).toMatchObject({ roomId: t.post.roomId, text: 'Original reply' })
  t.service.act({ ...t.post, id: randomUUID() }, 'ticket-2')
  await vi.waitFor(() => expect(t.service.snapshot().runs.at(-1)?.state).toBe('done'))
  t.reopen()
  expect(t.onReply).toHaveBeenCalledOnce()
})

it('replaces user origin on the next automated turn in the same chat', async () => {
  const t = await fixture()
  const sessionId = await t.sessions.create(
    {
      ...t.ref,
      v: 1,
      type: 'agent.create',
      agent: 'codex',
      permissionMode: 'ask',
      text: 'direct',
      reqId: randomUUID(),
    },
    undefined,
    undefined,
    undefined,
    true,
  )
  const at = { hostId: t.ref.hostId, sessionId }
  await vi.waitFor(() => expect(t.sessions.state(at.hostId, sessionId).working).toBe(false))
  expect(t.sessions.directTurn(at)).toBe(true)
  await t.sessions.submitAutomation({ ...at, text: 'automatic', requestId: randomUUID() })
  await vi.waitFor(() => expect(t.sessions.state(at.hostId, sessionId).working).toBe(false))
  expect(t.sessions.directTurn(at)).toBe(false)
})

it('recovers committed comments in order after shutdown before dispatch and does not replay completed messages', async () => {
  const t = await fixture(true)
  const bot = t.roster.createMember({ name: 'Receiver', engine: 'codex' }).members[0]!
  const team = t.roster.createTeam({
    name: 'Team',
    color: 'purple',
    memberIds: [bot.id],
    leadId: bot.id,
    autoStartTickets: true,
    pickUp: 'assigned',
    defaultSpace: t.ref,
  }).teams[0]!
  const ticket = t.tickets.create({ title: 'Test', teamId: team.id, assigneeId: bot.id }).tickets[0]!
  for (const body of ['first', 'second']) t.tickets.comment(ticket.id, body, { authorKind: 'user' })
  const { service } = t.reopen()
  await vi.waitFor(() => expect(service.snapshot().runs.map((r) => r.state)).toEqual(['done', 'done']))
  expect(t.run.mock.calls.map(([turn]) => turn.text.split('\n').at(-1))).toEqual(['first', 'second'])
  const final = t.reopen()
  expect(final.service.snapshot().runs.every((r) => r.delivery?.receivedAt && r.delivery.completedAt)).toBe(true)
  expect(t.run).toHaveBeenCalledTimes(2)
  expect(t.onReply).not.toHaveBeenCalled()
})
