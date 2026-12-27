import { emptyChannels } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { workThread, workTicket } from '../src/chrome/app/work-source.js'

test('a worker on a reply resolves the original thread only on its own device', () => {
  const data = emptyChannels()
  const at = { hostId: 'one', sessionId: 's' }
  const root = {
    id: 'root',
    threadId: 'root',
    roomId: 'room',
    author: null,
    name: 'User',
    text: 'Check',
    at: 1,
    targets: ['m'],
  }
  data.messages.push(root, { ...root, id: 'follow' })
  data.runs.push({
    id: 'run',
    messageId: 'follow',
    origin: 'root',
    memberId: 'm',
    ref: null,
    state: 'waiting',
    workers: [{ ...at, id: 'worker', title: 'Build', agent: 'codex', worktreeId: 'w', state: 'question' }],
  })
  expect(workThread(data, at)).toBe(root)
  const assigned = { id: 'assigned', number: 1, thread: { roomId: 'room', threadId: 'root' } }
  const other = { id: 'other', number: 2, thread: { ...assigned.thread, roomId: 'wrong' } }
  expect(workTicket([other, assigned], at, workThread(data, at))).toBe(assigned)
  expect(workTicket([other], at, root)).toBeUndefined()
  expect(workThread(data, { ...at, hostId: 'two' })).toBeUndefined()
  data.messages[0] = { ...root, roomId: 'other' }
  expect(workThread(data, at)).toBeUndefined()
})

test('legacy pickup matches both host and session and preserves workflow attribution', () => {
  const session = { hostId: 'desktop', sessionId: 's1' }
  const direct = { id: 'direct', number: 3, session }
  const workflow = { id: 'workflow', number: 4 }
  expect(workTicket([direct], session, undefined)).toBe(direct)
  expect(workTicket([direct], { ...session, hostId: 'other' }, undefined)).toBeUndefined()
  expect(workTicket([direct, workflow], session, undefined, workflow.id)).toBe(workflow)
})
