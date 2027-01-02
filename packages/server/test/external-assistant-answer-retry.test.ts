import { createHmac, randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { TaskRequest, type CliTask } from '@pitter/protocol'
import { Hono } from 'hono'
import { expect, onTestFinished, test, vi } from 'vitest'
import { RelayAdapter } from '../src/external-assistants/adapter.js'
import { mountAssistant } from '../src/external-assistants/routes.js'
import { AssistantService } from '../src/external-assistants/service.js'
import { AssistantStore } from '../src/external-assistants/store.js'
import { LookupError } from '../src/shared/errors.js'
import type { TicketsService } from '../src/teams/tickets.js'

function setup() {
  vi.useFakeTimers({ toFake: ['Date'] })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  const db = new DatabaseSync(':memory:')
  onTestFinished(() => db.close())
  const adapter = new RelayAdapter('relay')
  const store = new AssistantStore(db, adapter.id)
  const taskId = randomUUID()
  store.reserve(
    TaskRequest.parse({
      id: taskId,
      source: adapter.id,
      externalRef: {},
      title: 'Review',
      brief: 'Review a file',
      replyTarget: { kind: 'poll', ref: 'test' },
      createdAt: 1,
    }),
  )
  store.append(taskId, { status: 'queued', summary: 'Queued' })
  const task: CliTask = {
    id: 'tk_' + store.row(taskId)!.internal,
    title: 'Review',
    state: 'question',
    now: 'ok',
    agent: 'codex',
    host: 'test',
    hostId: 'test',
    worktreeId: null,
    made: false,
    sessionId: 'test',
    createdAt: 1,
    updatedAt: 2,
    news: null,
  }
  const send = vi.fn(async () => ({ task }))
  const tasks = { show: () => task, send, start: vi.fn() }
  const target = { hostId: 'test', worktreeId: 'w' }
  const service = new AssistantService(adapter, store, tasks, {} as TicketsService, target)
  const questionId = service.status(taskId)!.question!.id
  const answer = { taskId, questionId, answer: 'a.ts' }
  const app = new Hono()
  const key = randomUUID()
  mountAssistant(app, service, key)
  async function post() {
    const path = '/api/external-assistants/relay/answers'
    const stamp = String(Date.now())
    const body = JSON.stringify(answer)
    const signature = createHmac('sha256', key).update([stamp, 'POST', path, body].join('\n')).digest('hex')
    const headers = { 'x-pitter-timestamp': stamp, 'x-pitter-signature': signature }
    return (await app.request(path, { method: 'POST', body, headers })).status
  }
  function read(stamp: number, path = '/api/external-assistants/relay/events?cursor=0', signingKey = key) {
    const signature = createHmac('sha256', signingKey).update([stamp, 'GET', path, ''].join('\n')).digest('hex')
    return app.request(path, { headers: { 'x-pitter-timestamp': String(stamp), 'x-pitter-signature': signature } })
  }
  return { service, store, send, task, answer, post, read }
}

test('a signed read is single use through the last valid millisecond, including future clock skew', async () => {
  const { read, store } = setup()
  const stamp = Date.now() + 300000
  expect((await read(stamp, undefined, randomUUID())).status).toBe(401)
  expect((await read(stamp)).status).toBe(200)
  expect((await read(stamp)).status).toBe(409)
  vi.setSystemTime(stamp + 300000)
  expect((await read(stamp)).status).toBe(409)
  expect((await read(Date.now())).status).toBe(200)
  vi.setSystemTime(stamp + 300001)
  expect((await read(stamp)).status).toBe(401)
  expect((await read(Date.now())).status).toBe(200)
  expect(store.db.prepare('SELECT count(*) AS n FROM external_reads').get()?.n).toBe(2)
})

test('POST answers retries a definite refusal once with the original question', async () => {
  const { send, post } = setup()
  send.mockRejectedValueOnce(new LookupError(502, 'Not sent'))
  expect(await post()).toBe(409)
  expect(await post()).toBe(200)
  expect(await post()).toBe(409)
  expect(send).toHaveBeenCalledTimes(2)
})

test('a refusal does not extend the question deadline', async () => {
  const { send, post } = setup()
  send.mockRejectedValueOnce(new LookupError(502, 'Not sent'))
  expect(await post()).toBe(409)
  vi.setSystemTime(Date.now() + 86_400_000)
  expect(await post()).toBe(409)
  expect(send).toHaveBeenCalledTimes(1)
})

test('a concurrent answer cannot take a pending claim', async () => {
  const { send, service, answer, task } = setup()
  const pending = Promise.withResolvers<{ task: CliTask }>()
  send.mockReturnValueOnce(pending.promise)
  const first = service.answer(answer)
  expect((await service.answer(answer)).accepted).toBe(false)
  pending.resolve({ task })
  expect((await first).accepted).toBe(true)
  expect(send).toHaveBeenCalledTimes(1)
})

test('a newer question invalidates a refused answer', async () => {
  const { send, post, task } = setup()
  send.mockRejectedValueOnce(new LookupError(502, 'Not sent'))
  expect(await post()).toBe(409)
  task.updatedAt++
  expect(await post()).toBe(409)
  expect(send).toHaveBeenCalledTimes(1)
})

test.each([new LookupError(504, 'Unknown'), new Error('Unknown')])(
  'an uncertain send keeps the question claimed (%s)',
  async (error) => {
    const { send, post, service, answer } = setup()
    send.mockRejectedValueOnce(error)
    expect(await post()).toBe(409)
    expect(await post()).toBe(409)
    expect(service.status(answer.taskId)?.question?.id).toBe(answer.questionId)
    expect(send).toHaveBeenCalledTimes(1)
  },
)

test('recording failure after successful delivery cannot reopen the question', async () => {
  const { send, store, task, post, service, answer } = setup()
  send.mockResolvedValueOnce({ task: { ...task, state: 'working' } })
  vi.spyOn(store, 'append').mockImplementationOnce(() => {
    throw new LookupError(502, 'Recording failed')
  })
  expect(await post()).toBe(200)
  expect(await post()).toBe(409)
  expect(service.status(answer.taskId)?.question?.id).toBe(answer.questionId)
  expect(send).toHaveBeenCalledTimes(1)
})

test('an assistant reads the question and the result without the mark', async () => {
  const { service, answer, task } = setup()
  const news = (state: 'question' | 'done', text: string) => {
    Object.assign(task, { state, news: { state, answer: text }, updatedAt: task.updatedAt + 1 })
    return service.status(answer.taskId)!
  }
  expect(news('question', 'Which file?\npitter: 질문').question?.prompt).toBe('Which file?')
  expect(news('done', 'Basil.\n\npitter: 끝냄').summary).toBe('Basil.')
})
