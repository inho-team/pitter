import { emptyChannels, type WorkflowRun } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { channelStatus, ticketRuns, workOutcome } from '../src/workflow/request-runs.js'

const space = { hostId: 'h', worktreeId: 'w' }
const thread = { roomId: 'room', threadId: 'root' }
const ticket = { id: 't', thread, workspace: space }
const session = { ...space, sessionId: 's', memberId: 'm', nodeId: 'n' }
const run: WorkflowRun = {
  id: 'r',
  workflowId: 'wf',
  number: 1,
  ticketId: null,
  status: 'canceled',
  space,
  sessions: [session],
  trigger: 'Chat',
  startedAt: 10,
  endedAt: 20,
  steps: {},
}
function fixture() {
  const data = emptyChannels()
  const root = { ...thread, id: 'root', author: null, name: 'User', text: 'Edit', at: 1, targets: ['m'] }
  data.messages.push(root, { ...root, id: 'reply' })
  data.sessions.push({ ...thread, ...session, agent: 'claude', workflowRun: run.id })
  data.runs.push({
    id: 'j',
    messageId: 'reply',
    origin: 'reply',
    memberId: 'm',
    state: 'failed',
    ref: space,
    sessionId: 's',
    flow: { id: 'wf', runId: 'r', name: 'Edit', number: 1, posted: 0, step: '' },
  })
  return data
}

test.each(['done', 'failed', 'canceled'] as const)(
  'follows the same request through question, approval, resume and %s',
  (end) => {
    const data = fixture()
    const job = data.runs[0]!
    for (const status of ['running', 'waiting', 'running', 'waiting', 'running', end] as const) {
      const current = { ...run, status }
      job.state = status === 'canceled' ? 'failed' : status
      expect(channelStatus(job, [current])).toBe(status)
      expect(ticketRuns(data, [current], [ticket], 't')).toEqual([current])
      expect(workOutcome(data, [current], session, 11, 21)).toBe(status === end ? end : undefined)
    }
  },
)

test('does not infer results from reused sessions, another host, or inconsistent bindings', () => {
  const data = fixture()
  const result = () => workOutcome(data, [run], session)
  expect(workOutcome(data, [run], { ...session, hostId: 'elsewhere' })).toBeUndefined()
  expect(workOutcome(data, [run, { ...run, id: 'old' }], session)).toBeUndefined()
  expect(workOutcome(data, [run], session, 21, 30)).toBeUndefined()
  expect(workOutcome(data, [run], session, 1, 9)).toBeUndefined()
  expect(channelStatus(data.runs[0]!, [{ ...run, workflowId: 'wrong' }])).toBe('failed')
  data.runs[0]!.ref = { ...space, hostId: 'other' }
  expect(result()).toBeUndefined()
  data.runs[0]!.ref = space
  data.sessions[0]!.threadId = 'elsewhere'
  expect(result()).toBeUndefined()
  data.sessions.push({ ...data.sessions[0]!, ...thread })
  expect(result()).toBeUndefined()
})

test('keeps direct links once and rejects conflicting ticket, room, thread, host and run ownership', () => {
  const data = fixture()
  const linked = () => ticketRuns(data, [run], [ticket], 't')
  expect(ticketRuns(data, [run, { ...run, id: 'older' }], [ticket], 't')).toEqual([])
  const direct = { ...run, ticketId: 't' }
  expect(ticketRuns(data, [direct], [ticket], 't')).toEqual([direct])
  expect(ticketRuns(data, [{ ...direct, ticketId: 'other' }], [ticket], 't')).toEqual([])
  expect(ticketRuns(data, [run], [ticket, { ...ticket, id: 'other' }], 't')).toEqual([])
  const msg = data.messages[1]!
  msg.roomId = 'wrong'
  expect(linked()).toEqual([])
  msg.roomId = thread.roomId
  msg.threadId = 'wrong'
  expect(linked()).toEqual([])
  msg.threadId = thread.threadId
  data.sessions[0]!.hostId = 'wrong'
  expect(linked()).toEqual([])
  data.sessions[0]!.hostId = space.hostId
  data.runs.push({ ...data.runs[0]!, id: 'other' })
  expect(linked()).toEqual([])
})
