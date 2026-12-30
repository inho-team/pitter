import { createHash, randomUUID } from 'node:crypto'
import type { TaskEvent } from '@pitter/protocol'
import * as z from 'zod'
import type { AssistantConnections } from './connections.js'
import type { AssistantService } from './service.js'

export const LISTED = 20

export const StartTask = z.strictObject({
  request: z.string().trim().min(1).max(16_000).describe('What the Pitter bot should do, in full.'),
  title: z.string().trim().min(1).max(200).optional().describe('A short name for the task.'),
  request_id: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .optional()
    .describe(
      'Any text that is unique to this request. Send the same one again when you retry, so the work runs once.',
    ),
})
const taskId = z.uuid().describe('The task_id that start_task or list_tasks returned.')
export const GetTask = z.strictObject({ task_id: taskId })
export const ListTasks = z.strictObject({})
export const AnswerQuestion = z.strictObject({
  task_id: taskId,
  answer: z.string().trim().min(1).max(4000).describe("The person's answer to the bot's question."),
})

/** What an assistant sees of a task. */
export type TaskView = {
  task_id: string
  title: string
  status: TaskEvent['status']
  summary: string
  /** Present only while the bot waits for an answer that the assistant may pass on. */
  question?: { text: string; expires_at?: string }
  links?: { label: string; url: string }[]
  updated_at: string
}

/** The request is fine to read but cannot be done. The message is for the assistant. */
export class ActionRefused extends Error {
  constructor(
    readonly reason: 'not_found' | 'conflict',
    message: string,
  ) {
    super(message)
  }
}

/** The same request_id always gives the same task, and never one of another connection. */
function taskFor(connection: string, requestId: string | undefined): string {
  if (requestId === undefined) return randomUUID()
  const b = createHash('sha256')
    .update(JSON.stringify([connection, requestId]))
    .digest()
    .subarray(0, 16)
  b[6] = (b[6]! & 0x0f) | 0x80
  b[8] = (b[8]! & 0x3f) | 0x80
  return b.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
}

function unanswerable({ question, status, summary }: TaskView): ActionRefused {
  const reason = question
    ? `Not sent. The bot now asks: ${question.text} Ask the person, then answer again.`
    : status === 'needs_input'
      ? `Not sent. The person has to respond in the Pitter app. ${summary}`
      : 'Not sent. The bot is not waiting for an answer.'
  return new ActionRefused('conflict', reason)
}

/** The four things a connected assistant can do. It reaches only the tasks of its own connection. */
export class AssistantActions {
  private readonly titles

  constructor(
    private readonly service: AssistantService,
    connections: AssistantConnections,
  ) {
    this.titles = connections.titles(service.adapter.id)
  }

  async start(q: z.infer<typeof StartTask>): Promise<TaskView> {
    const { id: source } = this.service.adapter
    const id = taskFor(source, q.request_id)
    const title = q.title ?? q.request.split('\n')[0]!.slice(0, 80).trim()
    this.titles.keep(id, title)
    const event = await this.service.start({
      id,
      source,
      title,
      brief: q.request,
      externalRef: {},
      replyTarget: { kind: 'poll', ref: 'list_tasks' },
      createdAt: Date.now(),
    })
    return this.view(event)
  }

  get(id: string): TaskView {
    const event = this.service.status(id)
    if (!event) throw new ActionRefused('not_found', 'There is no task with this task_id. Use list_tasks to find it.')
    return this.view(event)
  }

  list(): { tasks: TaskView[] } {
    const events = this.titles.recent(LISTED).flatMap((id) => this.service.status(id) ?? [])
    return { tasks: events.map((e) => this.view(e)) }
  }

  async answer(q: z.infer<typeof AnswerQuestion>): Promise<TaskView> {
    // Answer the question the assistant last read. If the bot has asked something else since, it must read that first.
    const read = this.service.store.latest(q.task_id)?.question
    const now = this.get(q.task_id)
    if (!read) throw unanswerable(now)
    const { accepted, event, message } = await this.service.answer({
      taskId: q.task_id,
      questionId: read.id,
      answer: q.answer,
    })
    if (message) throw new ActionRefused('conflict', message)
    if (!accepted) throw unanswerable(this.get(q.task_id))
    return event ? this.view(event) : this.get(q.task_id)
  }

  private view(e: TaskEvent): TaskView {
    const { question, links } = e
    return {
      task_id: e.taskId,
      title: this.titles.of(e.taskId) ?? '',
      status: e.status,
      summary: e.summary,
      ...(question
        ? {
            question: {
              text: question.prompt,
              ...(question.expiresAt ? { expires_at: new Date(question.expiresAt).toISOString() } : {}),
            },
          }
        : {}),
      ...(links ? { links: links.map(({ label, url }) => ({ label, url })) } : {}),
      updated_at: new Date(e.createdAt).toISOString(),
    }
  }
}
