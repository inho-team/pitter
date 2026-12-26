import { expect, test } from 'vitest'
import { ExternalAssistantId, TaskAnswer, TaskEvent, TaskRequest } from '../src/index.js'
import { randomUUID } from 'node:crypto'

test('external envelopes have bounded strict fields and conservative defaults', () => {
  const id = randomUUID()
  const raw = {
    id,
    source: 'relay',
    title: ' review ',
    brief: 'test',
    externalRef: {},
    replyTarget: { kind: 'poll', ref: 'one' },
    createdAt: 1,
  }
  expect(TaskRequest.parse(raw)).toMatchObject({ title: 'review', approvalPolicy: 'ask', priority: 'normal' })
  for (const patch of [
    { brief: ' ' },
    { brief: 'x'.repeat(16001) },
    { source: '../bad' },
    { permissionMode: 'auto' },
    { externalRef: { url: 'https://example.com' } },
  ])
    expect(TaskRequest.safeParse({ ...raw, ...patch }).success).toBe(false)
  expect(ExternalAssistantId.safeParse('X').success).toBe(false)
  expect(TaskAnswer.safeParse({ taskId: id, questionId: id, answer: true, approve: true }).success).toBe(false)
  const event = { taskId: id, seq: 1, status: 'done', summary: 'done', createdAt: 1 }
  expect(TaskEvent.parse(event)).toEqual(event)
  for (const patch of [{ seq: 0 }, { status: 'bogus' }, { links: [{ kind: 'pr', url: 'file:///a', label: 'file' }] }])
    expect(TaskEvent.safeParse({ ...event, ...patch }).success).toBe(false)
})
