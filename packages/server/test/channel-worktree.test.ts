import { randomUUID } from 'node:crypto'
import type { ChannelSnapshot, TeamsSnapshot, TicketsSnapshot, WorkflowsSnapshot } from '@pitter/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { startChannelServer } from './channel-server-fixture.js'
import { usePlainTicketFolder } from './worktree-folder-fixture.js'
vi.mock('../src/channels/channel-chat.js', () => ({ chat: async () => '[1]' }))

async function fixture(place: 'missing' | 'stale' | 'linked', hold?: Promise<void>) {
  const { t, opened, options, hostId, create, wait, end } = await startChannelServer(() => 'Work delivered', hold)
  onTestFinished(() => t.server.close())
  async function api<T>(path: string, body?: unknown) {
    const response = await fetch(t.server.url + '/api/v1/' + path, {
      headers: { ...t.auth, 'content-type': 'application/json' },
      method: body ? 'POST' : 'GET',
      body: JSON.stringify(body),
    })
    expect(response.status, path).toBe(200)
    return (await response.json()) as T
  }
  const member = (await api<TeamsSnapshot>('members', { name: 'Editor', engine: 'claude' })).members[0]!
  const ref = { hostId, worktreeId: 'wt-1' }
  const team = (
    await api<TeamsSnapshot>('teams', {
      name: 'Editors',
      color: 'green',
      memberIds: [member.id],
      leadId: member.id,
      defaultSpace: place === 'missing' ? undefined : ref,
    })
  ).teams[0]!
  const channels = (body?: unknown) => api<ChannelSnapshot>('channels', body)
  const room = {
    name: 'Edits',
    leadId: member.id,
    participants: [
      {
        memberId: member.id,
        ref: place === 'missing' ? null : place === 'stale' ? { ...ref, worktreeId: 'gone' } : ref,
      },
    ],
  }
  const roomId = (await channels({ kind: 'room', room })).rooms[0]!.id
  const process = {
    name: 'Edit files',
    chatRule: 'Edit files',
    nodes: [
      { id: 'start', kind: 'trigger.manual', title: 'Start', sub: '', x: 0, y: 0, config: {} },
      {
        id: 'edit',
        kind: 'agent.assign',
        title: 'Edit',
        sub: '',
        x: 0,
        y: 100,
        config: { who: member.id, chatOnly: false, instructions: 'Edit files' },
      },
    ],
    edges: [{ id: 'edge', from: 'start', to: 'edit' }],
  }
  const workflow = (
    await api<WorkflowsSnapshot>('workflows/ensure', { scope: 'team', ownerId: team.id, process })
  ).workflows.at(-1)!
  await api('workflows/' + workflow.id + '/on', { on: true })
  const threadId = randomUUID()
  await channels({ kind: 'post', text: 'Edit files', id: threadId, roomId })
  await vi.waitFor(async () => expect((await channels()).runs[0]?.choices?.[0]?.approval).toBe(true))
  expect(opened).toHaveLength(0)
  const runId = (await channels()).runs[0]!.id
  await channels({ kind: 'choose', workflowId: workflow.id, runId })
  await vi.waitFor(() => expect(opened).toHaveLength(1))
  const run = (await channels()).runs[0]!.flow!.runId
  return { api, channels, threadId, ref, member, run, opened, options, create, wait, end }
}

test.each(['missing', 'stale'] as const)(
  'channel workflow resolves a %s location and posts in the request thread',
  async (place) => {
    const f = await fixture(place)
    await vi.waitFor(async () => expect((await f.channels()).runs[0]?.state).toBe('done'))
    const space = { ...f.ref, worktreeId: place === 'missing' ? 'wt-new' : 'wt-1' }
    expect(f.options).toMatchObject([{ worktreeId: space.worktreeId }])
    expect(f.create).toHaveBeenCalledTimes(place === 'missing' ? 1 : 0)
    expect((await f.api<WorkflowsSnapshot>('workflows')).runs.find((r) => r.id === f.run)?.space).toEqual(space)
    const data = await f.channels()
    expect(data.runs[0]?.ref).toEqual(space)
    expect(data.messages.some((m) => m.threadId === f.threadId && m.text.includes('Work delivered'))).toBe(true)
  },
  15000,
)

test.each(['cancel', 'receipt failure'])(
  'chat workflow %s keeps the ticket queued until the agent stops',
  async (mode) => {
    usePlainTicketFolder()
    const gate = Promise.withResolvers<void>()
    onTestFinished(() => gate.resolve())
    const f = await fixture('linked', gate.promise)
    if (mode === 'cancel') {
      await f.api('runs/' + f.run + '/cancel', {})
    } else {
      f.wait.mockRejectedValue(new Error('Lost receipt'))
      await vi.waitFor(async () => expect((await f.channels()).runs[0]?.state).toBe('failed'), { timeout: 12000 })
    }
    const ticket = (
      await f.api<TicketsSnapshot>('tickets', { title: 'Next', workspace: f.ref, assigneeId: f.member.id })
    ).tickets[0]!
    await f.api('tickets/' + ticket.id + '/start', {})
    const current = async () => (await f.api<TicketsSnapshot>('tickets')).tickets[0]!
    expect((await current()).dispatch).toBe('waiting')
    f.wait.mockRestore()
    gate.resolve()
    await vi.waitFor(async () => expect((await current()).session).toMatchObject(f.ref))
  },
  15000,
)
