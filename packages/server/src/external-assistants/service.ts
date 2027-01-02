import { randomUUID } from 'node:crypto'
import { looksSecret, TaskAnswer, TaskRequest, type CliTask, type TaskEvent, type TaskStatus } from '@pitter/protocol'
import { LookupError } from '../shared/errors.js'
import type { CliTasks } from '../tasks/cli-tasks.js'
import { withoutVerdict } from '../tasks/task-text.js'
import type { TicketsService } from '../teams/tickets.js'
import type { ExternalAssistantAdapter } from './adapter.js'
import { Outbox } from './outbox.js'
import type { Target } from './registry.js'
import type { AssistantStore, Row } from './store.js'

const from = { here: { cwd: '<external>', real: '<external>' } }
const statuses: Record<CliTask['state'], TaskStatus> = {
  waiting: 'queued',
  blocked: 'failed',
  starting: 'queued',
  working: 'running',
  question: 'needs_input',
  done: 'done',
  not_done: 'failed',
  stopped: 'failed',
  failed: 'failed',
  closed: 'failed',
  dropped: 'canceled',
  halted: 'canceled',
  retried: 'canceled',
}
type Execution = Pick<CliTasks, 'start' | 'send' | 'show'>
export class AssistantService {
  readonly outbox: Outbox
  private readonly busy = new Set<string>()
  private readonly caller
  private nextPoll = 0
  constructor(
    readonly adapter: ExternalAssistantAdapter,
    readonly store: AssistantStore,
    private readonly tasks: Execution,
    private readonly tickets: TicketsService,
    private readonly target: Target,
    private readonly secrets = new Set<string>(),
  ) {
    this.outbox = new Outbox(store, adapter)
    this.caller = { hostId: target.hostId, local: false, everywhere: false, external: true }
    adapter.onTaskReceived?.(async (q) => {
      await this.start(q)
    })
  }
  private clean(value: string) {
    return looksSecret(value) ||
      /\bbearer\s+\S+|(?:token|password|api[_-]?key)\s*[:=]/i.test(value) ||
      [...this.secrets].some((s) => value.includes(s))
      ? '[redacted]'
      : value
  }
  private block(value: unknown) {
    return JSON.stringify(value, (_key, v: unknown) => (typeof v === 'string' ? this.clean(v) : v)).replaceAll(
      '[/Pitter',
      '\\u005b/Pitter',
    )
  }
  async start(raw: unknown) {
    const q = TaskRequest.parse(this.adapter.normalizeIncoming(raw))
    const { hostId, worktreeId } = this.target
    if (
      q.source !== this.adapter.id ||
      (q.workspace && (q.workspace.hostId !== hostId || q.workspace.worktreeId !== worktreeId))
    )
      throw new Error('Invalid target')
    if (Object.values(q.externalRef).some((value) => value && this.clean(value) !== value))
      throw new Error('Invalid reference')
    if (!this.store.reserve(q))
      return this.status(q.id) ?? this.store.append(q.id, { status: 'failed', summary: 'Interrupted submission' })
    const row = this.store.row(q.id)!
    this.store.append(q.id, { status: 'queued', summary: 'Queued' })
    this.busy.add(q.id)
    try {
      const title = 'External task ' + q.id
      const body = this.block({ title: q.title, brief: q.brief, constraints: q.constraints })
      const ticket = this.tickets.trackExternal(title, q.source)
      this.store.link(q.id, ticket.id)
      const { task } = await this.tasks.start(
        { requestId: row.internal, title, body, agent: 'codex', host: hostId, worktreeId, from },
        this.caller,
      )
      return this.record(row, task)
    } catch {
      return this.store.append(q.id, { status: 'failed', summary: 'Could not start task' })
    } finally {
      this.busy.delete(q.id)
    }
  }
  private record(row: Row, t: CliTask) {
    const previous = this.store.latest(row.task)!
    const waiting = t.now === 'attention' || (t.state === 'question' && t.now === 'unknown')
    const status = waiting ? 'needs_input' : statuses[t.state]
    const question = !waiting && t.state === 'question'
    if (previous.status === status && !!previous.question === question && (!question || row.version === t.updatedAt))
      return previous
    const summary = waiting
      ? 'Respond in Pitter.'
      : this.clean((t.news?.state === t.state && withoutVerdict(t.news.answer ?? '')) || status).slice(0, 4000)
    const links = Array.from(summary.matchAll(/https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g), (m) => ({
      kind: 'pr' as const,
      url: m[0],
      label: 'Pull request',
    }))
      .filter((l) => l.url.length <= 2048)
      .slice(0, 32)
    return this.store.append(
      row.task,
      {
        status,
        summary,
        ...(links.length ? { links } : {}),
        ...(question
          ? { question: { id: randomUUID(), kind: 'text', prompt: summary, expiresAt: Date.now() + 86400000 } }
          : {}),
      },
      t.updatedAt,
    )
  }
  status(task: string): TaskEvent | undefined {
    const row = this.store.row(task)
    const latest = this.store.latest(task)
    if (!row || !latest || this.busy.has(task) || !['queued', 'running', 'needs_input'].includes(latest.status))
      return latest
    try {
      return this.record(row, this.tasks.show('tk_' + row.internal))
    } catch {
      return this.store.append(task, { status: 'failed', summary: 'Task unavailable' })
    }
  }
  async answer(raw: unknown) {
    const a = TaskAnswer.parse(raw)
    const event = this.status(a.taskId)
    if (
      !event?.question ||
      event.question.id !== a.questionId ||
      this.busy.has(a.taskId) ||
      !this.store.claim(a.taskId, a.questionId)
    )
      return { accepted: false, event }
    const row = this.store.row(a.taskId)!
    this.busy.add(a.taskId)
    let delivered = false
    try {
      const { task } = await this.tasks.send(
        'tk_' + row.internal,
        { from, requestId: a.questionId, body: this.block({ clarification: a.answer }) },
        { ...this.caller, questionVersion: row.version! },
      )
      delivered = true
      return { accepted: true, event: this.record(row, task) }
    } catch (error) {
      // Match CliTasks.send's definite refusal rule. Keep the original question ID for deduplication.
      if (!delivered && error instanceof LookupError && error.status !== 504) {
        this.store.release(a.taskId, a.questionId)
        return { accepted: false, event, message: 'Answer not sent. Check the current question and try again.' }
      }
      return delivered
        ? { accepted: true, event: undefined }
        : {
            accepted: false,
            event: undefined,
            message: 'Delivery is uncertain. Check the chat in Pitter before trying again.',
          }
    } finally {
      this.busy.delete(a.taskId)
    }
  }
  async tick(signal: AbortSignal) {
    for (const row of this.store.active()) this.status(row.task)
    await this.outbox.flush()
    const { db, id } = this.store
    if (
      !this.adapter.capabilities.supportsPolling ||
      !this.adapter.pullTasks ||
      signal.aborted ||
      Date.now() < this.nextPoll
    )
      return
    this.nextPoll = Date.now() + (this.adapter.capabilities.pollIntervalSec ?? 30) * 1000
    const cursor = db.prepare('SELECT cursor FROM external_assistants WHERE adapter=?').get(id)?.cursor
    const batch = await this.adapter.pullTasks(typeof cursor === 'string' ? cursor : undefined, signal)
    for (const q of batch.tasks) {
      if (signal.aborted) return
      await this.start(q)
    }
    db.prepare('UPDATE external_assistants SET cursor=? WHERE adapter=?').run(batch.nextCursor, id)
  }
}
