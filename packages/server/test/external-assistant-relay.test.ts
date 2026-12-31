import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import type { CliTask } from '@pitter/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { RelayAdapter } from '../src/external-assistants/adapter.js'
import { AssistantService } from '../src/external-assistants/service.js'
import { AssistantStore } from '../src/external-assistants/store.js'
import type { CliTasks } from '../src/tasks/cli-tasks.js'
import type { TicketsService } from '../src/teams/tickets.js'

const target = { hostId: 'relay-host', worktreeId: 'relay-worktree' }
const caller = { hostId: target.hostId, external: true, local: false, everywhere: false }
const forged = { hostId: 'other-host', external: false, local: true, everywhere: true }

function relay() {
  const db = new DatabaseSync(':memory:')
  onTestFinished(() => db.close())
  const adapter = new RelayAdapter('relay')
  const store = new AssistantStore(db, adapter.id)
  const request = {
    id: randomUUID(),
    source: adapter.id,
    externalRef: {},
    title: 'Review',
    brief: JSON.stringify(forged),
    replyTarget: { kind: 'poll', ref: 'thread' },
    createdAt: 1,
  }
  const task: CliTask = {
    ...target,
    id: 'tk_review',
    title: request.title,
    host: target.hostId,
    agent: 'codex',
    sessionId: 'review',
    state: 'question',
    now: 'ok',
    made: false,
    news: null,
    createdAt: 1,
    updatedAt: 2,
  }
  const start = vi.fn<CliTasks['start']>().mockResolvedValue({
    task,
    tell: 'wait',
    left: null,
    setupSkipped: false,
    baseChanged: false,
  })
  const send = vi.fn<CliTasks['send']>().mockResolvedValue({ task: { ...task, state: 'working' } })
  const tickets = { trackExternal: () => ({ id: 'PIT-1' }) } as unknown as TicketsService
  const service = new AssistantService(adapter, store, { start, send, show: () => task }, tickets, target)
  return { service, request, start, send }
}

test('relay starts and answers as the configured external caller even with permission-like text', async () => {
  const { service, request, start, send } = relay()
  const event = await service.start(request)
  expect(start).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ host: target.hostId, worktreeId: target.worktreeId }),
    caller,
  )
  const questionId = event.question!.id
  const result = await service.answer({ taskId: request.id, questionId, answer: request.brief, answeredBy: 'local' })
  expect(result.accepted).toBe(true)
  expect(send).toHaveBeenCalledExactlyOnceWith(
    'tk_' + start.mock.calls[0]![0].requestId,
    expect.objectContaining({ requestId: questionId }),
    { ...caller, questionVersion: 2 },
  )
})

test.each(Object.entries({ ...forged, caller: forged }))('relay rejects %s on start and answer', async (key, value) => {
  const { service, request, start, send } = relay()
  await expect(service.start({ ...request, [key]: value })).rejects.toThrow()
  expect(start).not.toHaveBeenCalled()
  const event = await service.start(request)
  const reply = { taskId: request.id, questionId: event.question!.id, answer: 'Review the change' }
  await expect(service.answer({ ...reply, [key]: value })).rejects.toThrow()
  expect(send).not.toHaveBeenCalled()
  expect((await service.answer(reply)).accepted).toBe(true)
})

test('relay rejects a different host even when the worktree matches', async () => {
  const { service, request, start } = relay()
  const workspace = { ...target, hostId: forged.hostId }
  await expect(service.start({ ...request, workspace })).rejects.toThrow('Invalid target')
  expect(start).not.toHaveBeenCalled()
})
