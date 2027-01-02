import { channelRequest } from './channel-request.js'
import { startChannelServer } from './channel-server-fixture.js'
import { randomUUID } from 'node:crypto'
import { messageSession, type TeamsSnapshot, type TicketsSnapshot } from '@pitter/protocol'
import { afterEach, expect, test, vi } from 'vitest'
import { startTestServer } from './helpers.js'

import { chat } from '../src/channels/channel-chat.js'
vi.mock('../src/channels/channel-chat.js', () => ({ chat: vi.fn() }))
let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})
async function setup(reply: (text: string) => string, hold?: Promise<void>, foreign = false) {
  const { t, ...fixture } = await startChannelServer(reply, hold, foreign)
  close = t.server.close
  const { request, json, channels } = channelRequest(t, hold)
  await json('members', { name: 'Seoha', engine: 'claude', model: 'test-model', instructions: 'lead instruction' })
  const { members } = await json<TeamsSnapshot>('members', { name: 'Taeo', engine: 'codex' })
  const lead = members.find((m) => m.name === 'Seoha')!
  const other = members.find((m) => m.name === 'Taeo')!
  const ref = { hostId: fixture.hostId, worktreeId: 'wt-1' }
  const room = { name: 'test', leadId: lead.id, participants: [lead, other].map((m) => ({ memberId: m.id, ref })) }
  const roomId = (await channels({ kind: 'room', room })).rooms[0]!.id
  const post = (text: string, threadId?: string) => ({ kind: 'post', text, threadId, id: randomUUID(), roomId })
  return { ...fixture, request, post, channels, room, ref, lead, other, roomId, json, url: t.server.url }
}
test('checks authentication and channel boundaries, and keeps the first request, mentions, replies and direct messages apart', async () => {
  const t = await setup(() => 'Checked.')
  expect((await fetch(t.url + '/api/v1/channels')).status).toBe(401)
  expect((await t.request('channels', t.post('@nobody check'))).status).toBe(400)
  const first = t.post('First request')
  await t.channels(first)
  await t.channels(first)
  await t.channels(t.post('Second request', first.id))
  expect(t.opened).toHaveLength(1)
  expect([...t.sent.values()][0]).toContain('Second request')
  await t.channels(t.post('@all please review', first.id))
  expect(t.opened).toHaveLength(2)
  await t.channels(t.post('@Seoha @Taeo new work'))
  expect(t.opened).toHaveLength(2)
  expect(t.sent.get(t.opened[0]!)).toContain('First request')
  const room = await t.channels()
  for (const answer of room.messages.filter((m) => m.author))
    expect(messageSession(room, answer)?.sessionId).toBe(answer.sessionId)
  const dm = { ...t.post('Personal text'), roomId: 'dm:' + t.other.id, dmRef: t.ref }
  await t.channels(dm)
  expect(t.opened).toHaveLength(3)
  expect(t.sent.get(t.opened[2]!)).not.toContain('First request')
  expect((await t.request('channels', t.post('leak', dm.id))).status).toBe(400)
  const s = await t.channels()
  expect(s.runs.every((r) => r.state === 'done')).toBe(true)
  expect(s.messages.filter((m) => m.threadId === dm.id)).toHaveLength(2)
  expect(s.messages.filter((m) => m.author !== null)).toHaveLength(7)
  expect((await t.json<TeamsSnapshot>('teams')).members.every((m) => !m.session)).toBe(true)
})
test('passes on a collaboration request from the assignee and blocks circular mentions', async () => {
  const t = await setup((text) =>
    text.includes('lead instruction') ? '@Taeo please review the code.' : '@Seoha checked.',
  )
  await t.channels(t.post('Please review.'))
  await vi.waitFor(async () => expect((await t.channels()).messages).toHaveLength(3))
  expect(t.sent.size).toBe(2)
  expect([...t.sent.values()][1]).toContain('It is not approval from the user.')
  expect([...t.sent.values()][1]).toContain('please review the code.')
  expect((await t.channels()).runs.map((r) => r.memberId)).toEqual([t.lead.id, t.other.id])
})
test('manual ticket dispatch waits for the channel lease and rejects duplicate starts', async () => {
  const { usePlainTicketFolder } = await import('./worktree-folder-fixture.js')
  usePlainTicketFolder()
  const hold = Promise.withResolvers<void>()
  const t = await setup(() => 'Ready.', hold.promise)
  await t.channels(t.post('First'))
  await vi.waitFor(() => expect(t.opened).toHaveLength(1))
  const ticket = (
    await t.json<TicketsSnapshot>('tickets', {
      title: 'Next',
      assigneeId: t.other.id,
      workspace: t.ref,
    })
  ).tickets[0]!
  const start = 'tickets/' + ticket.id + '/start'
  const current = async () => (await t.json<TicketsSnapshot>('tickets')).tickets[0]
  try {
    expect((await t.json<TicketsSnapshot>(start, {})).tickets[0]?.dispatch).toBe('waiting')
    expect((await t.request(start, {})).status).toBe(400)
    expect((await current())?.session).toBeUndefined()
  } finally {
    hold.resolve()
  }
  await vi.waitFor(async () => expect((await current())?.session).toMatchObject(t.ref))
})
test('runs one after another in one worktree and in parallel in different worktrees', async () => {
  let release!: () => void
  const gate = new Promise<void>((r) => {
    release = r
  })
  const t = await setup(() => 'Done', gate)
  await t.channels(t.post('@all check everything'))
  expect(t.opened).toHaveLength(1)
  const room = {
    ...t.room,
    name: 'other',
    participants: t.room.participants.map((p) => ({ ...p, ref: { ...p.ref, worktreeId: 'other' } })),
  }
  const roomId = (await t.channels({ kind: 'room', room })).rooms.at(-1)!.id
  await t.channels({ ...t.post('Work at the same time'), roomId })
  expect(t.opened).toHaveLength(2)
  release()
  await vi.waitFor(async () => expect((await t.channels()).runs.filter((r) => r.state === 'done')).toHaveLength(3))
  expect(t.opened).toHaveLength(3)
})

test('channels, assignments, sessions and the conversation remain after the server is reopened', async () => {
  const t = await setup(() => 'Answer')
  await t.channels({ kind: 'profile', memberId: t.lead.id, limit: 1, effort: 'medium', access: 'ask' })
  const msg = t.post('Set up the session')
  await t.channels(msg)
  expect(t.options[0]).toMatchObject({
    worktreeId: t.ref.worktreeId,
    agent: 'claude',
    model: 'test-model',
    effort: 'medium',
    permissionMode: 'ask',
  })
  const before = await t.channels()
  await close!()
  const next = await startTestServer({ dataDir: t.dataDir })
  close = next.server.close
  const get = async (path: string) =>
    fetch(next.server.url + '/api/v1/channels' + path, { headers: next.auth }).then((r) => r.json())
  expect(await get('')).toEqual(before)
  expect(await get('?revision=' + before.revision)).toBe(null)
})

test('an existing thread keeps its original session when the channel assignment changes', async () => {
  const t = await setup(() => 'Answer')
  const first = t.post('Work')
  await t.channels(first)
  await t.channels({
    kind: 'room',
    id: t.roomId,
    room: {
      ...t.room,
      participants: t.room.participants.map((p) => ({ ...p, ref: { ...p.ref, worktreeId: 'new-tree' } })),
    },
  })
  await t.channels(t.post('continue', first.id))
  await t.channels(t.post('New work'))
  expect(t.options).toHaveLength(2)
  expect(t.options[1]).toMatchObject({ worktreeId: 'new-tree' })
})

test('separates an image in the middle of an answer from the text and keeps the session that can read it', async () => {
  const t = await setup(() => 'Before\n\n::pitter-visual{file="a.html" title="Table"}\n\nAfter')
  await t.channels(t.post('Please show it as a table.'))
  await vi.waitFor(async () => expect((await t.channels()).messages).toHaveLength(2))
  const answer = (await t.channels()).messages[1]!
  expect(answer.sessionId).toBe(t.opened[0])
  expect(answer.parts).toMatchObject([
    { kind: 'text' },
    { kind: 'visual', file: expect.stringMatching(/^[0-9a-f-]{36}\.html$/), title: 'Table' },
    { kind: 'text' },
  ])
  expect([...t.sent.values()][0]).toContain('::pitter-visual{')
})
test('an answer to another request is neither posted to the channel nor passed on', async () => {
  const t = await setup(() => '@Taeo an answer from another conversation', undefined, true)
  await t.channels(t.post('A question asked here'))
  const s = await t.channels()
  expect(s.messages).toHaveLength(1)
  expect(s.runs[0]?.state).toBe('unknown')
  expect(t.opened).toHaveLength(1)
})
test('the limit on concurrent runs also applies to different worktrees of the same member', async () => {
  let release!: () => void
  const gate = new Promise<void>((r) => {
    release = r
  })
  const t = await setup(() => 'Done', gate)
  await t.channels({ kind: 'profile', memberId: t.lead.id, limit: 1, effort: '' })
  await t.channels(t.post('First run'))
  const room = {
    ...t.room,
    name: 'second',
    participants: t.room.participants.map((p) => ({ ...p, ref: { ...p.ref, worktreeId: 'next' } })),
  }
  const roomId = (await t.channels({ kind: 'room', room })).rooms.at(-1)!.id
  const state = await t.channels({ ...t.post('Next run'), roomId })
  expect(state.runs.map((x) => x.state)).toEqual(['running', 'queued'])
  release()
  await vi.waitFor(async () => expect((await t.channels()).runs.map((x) => x.state)).toEqual(['done', 'done']))
})

test('bots work together in a thread without a space, and the same request is not repeated', async () => {
  const t = await setup(() => 'Answer')
  vi.mocked(chat)
    .mockResolvedValueOnce('@Taeo please review')
    .mockResolvedValueOnce('@Seoha done')
    .mockResolvedValue('Checked')
  const room = {
    ...t.room,
    name: 'Video production',
    participants: t.room.participants.map((p) => ({ ...p, ref: null })),
  }
  const roomId = (await t.channels({ kind: 'room', room })).rooms.at(-1)!.id
  await t.channels({ ...t.post('Script question'), roomId })
  await vi.waitFor(async () => expect((await t.channels()).runs.map((r) => r.state)).toEqual(['done', 'done']))
  expect(vi.mocked(chat).mock.calls[0]?.[2]).toContain('lead instruction')
  expect(vi.mocked(chat).mock.calls[1]?.[2]).toContain('Script question')
  expect((await t.channels()).sessions).toHaveLength(0)
  await t.channels({ ...t.post('hello'), roomId: 'dm:' + room.leadId, dmRef: undefined })
  expect(chat).toHaveBeenCalledTimes(3)
  await t.channels({ kind: 'room', id: roomId, room: { ...t.room, name: room.name } })
  expect(t.opened).toHaveLength(0)
  await t.channels({ ...t.post('New request'), roomId })
  expect(t.opened).toHaveLength(1)
})

test('hands over a chat request once and collects the results in the same thread; the user chooses between duplicate candidates in a DM', async () => {
  const t = await setup(() => 'Ordinary answer')
  const mock = vi.mocked(chat).mockReset()
  const team = (
    await t.json<TeamsSnapshot>('teams', {
      name: 'Design',
      defaultSpace: t.ref,
      color: 'green',
      memberIds: [t.lead.id, t.other.id],
      leadId: t.lead.id,
    })
  ).teams[0]!
  const make = async (name: string, chatOnly = true) => {
    const node = (id: string, who: string) => ({
      id,
      kind: who ? 'agent.assign' : 'trigger.manual',
      title: id,
      x: 0,
      y: 0,
      sub: '',
      config: { who, chatOnly, instructions: 'Review the request' },
    })
    const process = {
      name,
      chatRule: name + ' work',
      nodes: [node('start', ''), node('one', t.lead.id), node('two', t.other.id)],
      edges: [
        { id: 'a', from: 'start', to: 'one' },
        { id: 'b', from: 'one', to: 'two' },
      ],
    }
    const w = (
      await t.json<{ workflows: { id: string }[] }>('workflows/ensure', { scope: 'team', ownerId: team.id, process })
    ).workflows.at(-1)!
    await t.json('workflows/' + w.id + '/on', { on: true })
    return w.id
  }
  const id = await make('Screen review')
  mock
    .mockResolvedValueOnce('[1]')
    .mockResolvedValueOnce('Usability check done')
    .mockResolvedValueOnce('Improvement delivered')
  const post = t.post('Please check the order screen')
  await t.channels(post)
  await t.channels(post)
  await vi.waitFor(async () => expect((await t.channels()).runs[0]?.state).toBe('done'))
  const out = await t.channels()
  expect(out.runs).toHaveLength(1)
  expect(out.runs[0]?.flow).toMatchObject({ id, posted: 2 })
  expect(out.messages.map((m) => [m.threadId, m.text])).toEqual(
    [post.text, 'Usability check done', 'Improvement delivered'].map((text) => [post.id, text]),
  )
  expect(mock.mock.calls[2]![2]).toContain(post.text)
  expect(mock.mock.calls[2]![2]).toContain('Usability check done')
  expect(t.opened).toHaveLength(0)
  await make('Design review')
  const dm = (text: string) => ({ ...t.post(text), roomId: 'dm:' + t.lead.id })
  mock.mockResolvedValueOnce('[1,2]').mockResolvedValueOnce('Answer 1').mockResolvedValueOnce('Answer 2')
  await t.channels(dm('Please review'))
  await vi.waitFor(async () => expect((await t.channels()).runs.at(-1)?.choices).toHaveLength(2))
  const pick = { kind: 'choose', workflowId: id, runId: (await t.channels()).runs.at(-1)!.id }
  await t.channels(pick)
  expect((await t.request('channels', pick)).status).toBe(400)
  await vi.waitFor(async () => expect((await t.channels()).runs.at(-1)?.state).toBe('done'))
  for (const selection of ['[]', 'invalid selection']) {
    mock.mockResolvedValueOnce(selection).mockResolvedValueOnce('Answer for ' + selection)
    await t.channels(dm('hello'))
    await vi.waitFor(async () => expect((await t.channels()).messages.at(-1)?.text).toBe('Answer for ' + selection))
  }
  mock.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce('Fallback answer')
  await t.channels(dm('status?'))
  await vi.waitFor(async () => expect((await t.channels()).messages.at(-1)?.text).toBe('Fallback answer'))
  const workId = await make('Worktree change', false)
  const input = {
    name: 'Review',
    nodes: [
      { id: 'one', kind: 'agent.assign', title: 'Assignee', x: 30, y: 140, sub: '', config: { who: t.lead.id } },
      { id: 'start', kind: 'trigger.manual', title: 'Start', x: 30, y: 30, sub: '', config: {} },
    ],
    edges: [{ id: 'e', from: 'start', to: 'one' }],
  }
  mock.mockResolvedValueOnce(
    JSON.stringify({ op: 'add', who: t.other.id, id: 'one', title: 'Review', instructions: 'Review the result' }),
  )
  const draft = await t.json<typeof input>('channels/draft', {
    id: workId,
    input,
    request: 'Please add a review by Taeo',
  })
  expect(draft.nodes.at(-1)?.config).toMatchObject({ who: t.other.id, chatOnly: true })
  expect(draft.edges.at(-1)?.from).toBe('one')
  mock.mockResolvedValueOnce(JSON.stringify({ op: 'remove', id: 'one' }))
  const shortened = await t.json<typeof input>('channels/draft', {
    id: workId,
    input: draft,
    request: 'Remove the first assignment',
  })
  expect(shortened.nodes.map((node) => node.id)).toEqual(['start', draft.nodes.at(-1)!.id])
  expect(shortened.edges).toMatchObject([{ from: 'start', to: draft.nodes.at(-1)!.id }])

  expect(
    (await t.json<{ workflows: { id: string; name: string }[] }>('workflows')).workflows.find((w) => w.id === workId)
      ?.name,
  ).toBe('Worktree change')
  mock.mockResolvedValueOnce('[3]')
  await t.channels(dm('Change the code'))
  await vi.waitFor(async () => expect((await t.channels()).runs.at(-1)?.choices?.[0]?.approval).toBe(true))
  const confirm = { kind: 'choose', workflowId: workId, runId: (await t.channels()).runs.at(-1)!.id }
  await t.channels(confirm)
  await vi.waitFor(async () => expect((await t.channels()).runs.at(-1)?.state).toBe('done'))
  expect(new Set(t.opened).size).toBe(2)
  expect(t.options).toMatchObject([{ worktreeId: t.ref.worktreeId }, { worktreeId: t.ref.worktreeId }])
  expect(t.sent.get(t.opened[1]!)).toContain('Ordinary answer')
  const flowed = await t.channels()
  const runs = await t.json<{ runs: { id: string; space?: typeof t.ref }[] }>('workflows')
  expect(runs.runs.find((r) => r.id === flowed.runs.at(-1)?.flow?.runId)?.space).toEqual(t.ref)
  const opened = flowed.sessions.filter((s) => s.workflowRun)
  expect(opened).toHaveLength(2)
  // Each step has its own session. Every answer continues in the session that wrote it.
  const answers = flowed.messages.filter((m) => opened.some((s) => s.sessionId === m.sessionId))
  expect(answers.map((m) => messageSession(flowed, m)?.sessionId)).toEqual(opened.map((s) => s.sessionId))
})

test.each(['/recheck', '/재검수'])('%s starts from the review in the original worktree', async (command) => {
  const replies = [
    'Implemented',
    '[통과]\nChecked',
    '[수정 1]\nDecimal handling error',
    'Fixed',
    '[통과]\nNot reproduced',
  ]
  const t = await setup(() => replies.shift()!)
  vi.mocked(chat).mockReset().mockResolvedValueOnce('[1]')
  const nodes = ['start', 'dev', 'qa'].map((id, i) => ({
    id,
    title: id,
    sub: '',
    x: 0,
    y: i * 110,
    kind: i ? 'agent.assign' : 'trigger.manual',
    config: { who: i === 1 ? t.lead.id : t.other.id, chatOnly: false, ...(i === 2 ? { reviewTargets: ['dev'] } : {}) },
  }))
  const process = {
    name: 'Verification',
    chatRule: 'Implement a feature',
    nodes,
    edges: [
      { id: 'a', from: 'start', to: 'dev' },
      { id: 'b', from: 'dev', to: 'qa' },
    ],
  }
  const w = (
    await t.json<{ workflows: { id: string }[] }>('workflows/ensure', { scope: 'member', ownerId: t.lead.id, process })
  ).workflows.at(-1)!
  await t.json('workflows/' + w.id + '/on', { on: true })
  const root = t.post('Implement a feature')
  for (const request of [root, t.post(command, root.id)]) {
    await t.channels(request)
    await vi.waitFor(async () => expect((await t.channels()).runs.at(-1)?.choices?.[0]?.id).toBe(w.id))
    const action = { kind: 'choose', runId: (await t.channels()).runs.at(-1)!.id, workflowId: w.id }
    if (request !== root)
      for (const change of [{ workspace: { ...t.ref, worktreeId: 'different' } }, { fresh: true }])
        expect((await t.request('channels', { ...action, ...change })).status).toBe(400)
    // The phone confirms the existing request without sending a folder selection.
    await t.channels(request !== root && command === '/recheck' ? action : { ...action, workspace: t.ref })
    await vi.waitFor(async () => expect((await t.channels()).runs.at(-1)?.state).toBe('done'))
  }
  const data = await t.channels()
  expect(t.opened).toHaveLength(5)
  expect(data.runs.at(-1)?.ref).toEqual(t.ref)
  expect(data.sessions.map((s) => s.memberId)).toEqual([t.lead.id, t.other.id, t.other.id, t.lead.id, t.other.id])
  expect(data.messages.at(-1)?.text).toContain('Re-review passed')
  expect(t.sent.get(t.opened[3]!)).toContain('Decimal handling error')
})

test('passes collaboration only to the chosen team and does not wake each other again within the same request', async () => {
  const t = await setup((text) =>
    text.includes('lead instruction') ? 'Note that @all is only an example.\n@Reviewers please check.' : '@Seoha done',
  )
  const team = (
    await t.json<TeamsSnapshot>('teams', {
      name: 'Reviewers',
      color: 'blue',
      memberIds: [t.other.id],
      leadId: t.other.id,
    })
  ).teams[0]!
  await t.channels({ kind: 'room', id: t.roomId, room: { ...t.room, teamIds: [team.id], botIds: [t.lead.id] } })
  await t.channels(t.post('Please review this'))
  await vi.waitFor(async () => expect((await t.channels()).messages).toHaveLength(3))
  const state = await t.channels()
  expect(state.runs.map((x) => x.memberId)).toEqual([t.lead.id, t.other.id])
  expect(state.messages[1]?.targets).toEqual([t.other.id])
  expect(state.messages[2]?.targets).toEqual([])
  expect([...t.sent.values()][1]).toContain('Please review this')
})
test('calling everyone works only with @all, and an ordinary reply does not wake all recipients again', async () => {
  const t = await setup(() => 'Checked')
  for (const tag of ['@팀', '@전체', '@team'])
    expect((await t.request('channels', t.post(tag + ' check'))).status).toBe(400)
  const all = t.post('@all review')
  await t.channels(all)
  const follow = t.post('Sum up the results', all.id)
  await t.channels(follow)
  const direct = t.post('@Taeo check')
  await t.channels(direct)
  const next = t.post('continue', direct.id)
  await t.channels(next)
  const state = await t.channels()
  const targets = (id: string) => state.messages.find((m) => m.id === id)?.targets
  expect(targets(all.id)).toEqual([t.lead.id, t.other.id])
  expect(targets(follow.id)).toEqual([t.lead.id])
  expect(targets(next.id)).toEqual([t.other.id])
})

test('uses approval mode for both local agents', async () => {
  const t = await setup(() => 'Checked')
  for (const member of [t.lead, t.other]) {
    await t.channels({ kind: 'profile', memberId: member.id, limit: 1, effort: 'medium', access: 'accept-edits' })
    await t.channels(t.post('@' + member.name + ' check'))
  }
  await vi.waitFor(() => expect(t.options).toHaveLength(2))
  expect(t.options[0]).toMatchObject({ agent: 'claude', permissionMode: 'ask' })
  expect(t.options[1]).toMatchObject({ agent: 'codex', permissionMode: 'ask' })
})

test('a thread DAG needs approval, isolates sessions and publishes only verified results', async () => {
  const t = await setup(() => 'Tests passed. Changed a.ts.')
  const tasks = [
    { id: 'a', title: 'A', prompt: 'Test A', dependsOn: [] },
    { id: 'b', title: 'B', prompt: 'Test B', dependsOn: ['a'] },
  ]
  vi.mocked(chat)
    .mockReset()
    .mockResolvedValueOnce(JSON.stringify(tasks))
    .mockResolvedValueOnce(JSON.stringify({ pass: false, taskId: 'b', reason: 'missing evidence' }))
    .mockResolvedValueOnce(JSON.stringify({ pass: true, summary: 'Verified results' }))
  const post = t.post('테스트를 워크플로로 나눠서 해')
  await t.channels(post)
  const read = async () => (await t.json<import('@pitter/protocol').WorkflowsSnapshot>('workflows')).runs.at(-1)!
  await vi.waitFor(async () =>
    expect(await read()).toMatchObject({ kind: 'dag', phase: 'draft', chatId: post.id, waves: [['a'], ['b']] }),
  )
  expect(t.opened).toHaveLength(0)
  const path = 'runs/' + (await read()).id + '/dag'
  expect((await t.request(path, { action: 'start', tasks: [{ ...tasks[0], dependsOn: ['a'] }] })).status).toBe(400)
  await t.json(path, { action: 'start', tasks, space: t.ref })
  await vi.waitFor(async () =>
    expect(await read()).toMatchObject({
      status: 'waiting',
      tasks: [{ state: 'done' }, { state: 'failed', error: 'missing evidence' }],
    }),
  )
  expect((await t.channels()).messages).toHaveLength(1)
  await t.json(path, { action: 'retry', taskId: 'b' })
  await vi.waitFor(async () => expect(await read()).toMatchObject({ status: 'done' }))
  expect(new Set(t.opened).size).toBe(3)
  const data = await t.channels()
  expect(data.messages.map((x) => x.text)).toEqual([post.text, 'Verified results'])
  expect(data.messages.at(-1)?.threadId).toBe(post.id)
})

test('only direct user messages exchange personal memories with the assistant', async () => {
  const t = await setup(() => 'OK')
  const dm = (text: string) => ({ ...t.post(text), roomId: 'dm:' + t.other.id, dmRef: t.ref })
  await t.channels(dm('기억해: Atlas teal'))
  expect(t.sent.size).toBe(0)
  expect(await t.json('assistant/personal')).toMatchObject({ facts: [{ text: 'Atlas teal' }] })
  await t.json('assistant/personal', { op: 'save', text: 'Atlas purple', private: false })
  await t.json('assistant/personal', { op: 'save', text: 'Atlas red', private: true })
  await t.channels(dm('Atlas?'))
  expect([...t.sent.values()][0]).toMatch(/Pitter memory JSON[\s\S]*Atlas purple/)
  expect([...t.sent.values()][0]).not.toContain('Atlas red')
  await t.channels(t.post('@all Atlas?'))
  expect(t.sent.size).toBe(3)
  for (const prompt of [...t.sent.values()].slice(1))
    expect(prompt).not.toMatch(/Atlas (teal|purple|red)|Pitter memory JSON/)
  await t.channels(dm('forget: Atlas teal'))
  expect(JSON.stringify(await t.json('assistant/personal'))).not.toContain('Atlas teal')
})
