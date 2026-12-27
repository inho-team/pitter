import { expect, test, vi } from 'vitest'
import type { ChannelSnapshot, TeamsSnapshot, TicketsSnapshot } from '@pitter/protocol'
import { startChannelServer } from './channel-server-fixture.js'

test('desktop pickup creates one private bot thread and keeps the ticket worktree for workers', async ({
  onTestFinished,
}) => {
  const { t, options, sent } = await startChannelServer(() => 'Ready.', undefined, false, true)
  onTestFinished(() => t.server.close())
  const request = (path: string, body?: unknown) =>
    fetch(t.server.url + '/api/v1/' + path, {
      headers: { ...t.auth, 'content-type': 'application/json' },
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    })
  async function json<T>(path: string, body?: unknown): Promise<T> {
    const response = await request(path, body)
    expect(response.status).toBe(200)
    return (await response.json()) as T
  }
  const { id: hostId } = await json<{ id: string }>('hosts/local', { name: 'test' })
  const ref = { hostId, worktreeId: 'wt-1' }
  const { members } = await json<TeamsSnapshot>('members', { name: 'Taeo', engine: 'codex' })
  const other = members[0]!
  const ticket = (
    await json<TicketsSnapshot>('tickets', {
      title: 'Review @all',
      body: 'Check the diff',
      assigneeId: other.id,
      workspace: ref,
      link: '#message-source',
    })
  ).tickets[0]!
  const start = 'tickets/' + ticket.id + '/start?delegate=1'
  const saved = (await json<TicketsSnapshot>(start, {})).tickets[0]!
  expect(saved).toMatchObject({ status: 'progress', link: '#message-source', thread: { roomId: 'dm:' + other.id } })
  expect(saved.session).toBeUndefined()
  expect((await request(start, {})).status).toBe(400)
  expect((await request(start.split('?')[0]!, {})).status).toBe(400)
  await vi.waitFor(() => expect(sent.size).toBe(1))
  const data = await json<ChannelSnapshot>('channels')
  expect(data.runs).toMatchObject([
    { ticketId: ticket.id, messageId: saved.thread!.threadId, ref: ref, memberId: other.id },
  ])
  expect(data.messages[0]).toMatchObject(saved.thread!)
  expect(options).toMatchObject([{ worktreeId: expect.stringMatching(/^home::/) }])
  expect([...sent.values()][0]).toContain(ref.worktreeId)
  expect([...sent.values()][0]).toContain('Check the diff')
})
