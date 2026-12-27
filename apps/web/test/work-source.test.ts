import { emptyChannels } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { workThread } from '../src/chrome/app/work-source.js'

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
  expect(workThread(data, { ...at, hostId: 'two' })).toBeUndefined()
  data.messages[0] = { ...root, roomId: 'other' }
  expect(workThread(data, at)).toBeUndefined()
})
