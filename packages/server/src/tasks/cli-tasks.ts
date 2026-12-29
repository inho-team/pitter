import { taskOpening } from './task-opening.js'
import { schedule } from './task-queue.js'
import { available, terminalWrite } from './task-terminal.js'
import { PromptProfiles } from '../teams/prompt-profiles.js'
import { TaskPreflight } from './task-preflight.js'
import {
  checkRetry,
  startFields,
  retryLinks,
  admit,
  readmit,
  picksAgain,
  sequence,
  checkExternalAnswer,
  taskPolicy,
  type BotPolicy,
} from './task-policy.js'
import { createHash, randomUUID } from 'node:crypto'
import { OrcaRpcError, SendOutcomeUnknown, SendRefused } from '../orca/client.js'
import type { CliTask, CliTaskRetry, CliTaskSend, CliTaskStart, CliTaskStarted, CliTaskStopped } from '@pitter/protocol'
import { closeChat, HALT_MS, stopChat } from './chat-halt.js'
import { allow, type At, type CliCaller } from '../callers/cli-caller.js'
import { type CliLookup } from '../callers/cli-lookup.js'
import { LookupError, settled } from '../shared/errors.js'
import { senderLine, type CliMessages } from '../callers/cli-messages.js'
import type { HostsService } from '../hosts/hosts-service.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import { isOver, isRunning, type TaskStore } from './task-store.js'
import { type SavedTask } from '../storage/records.js'
import { externalText, nextText } from './task-text.js'

/** Result of a stop. halted: the stop was sent and confirmed. idle: there was no turn to stop. settled: a result was decided before that. */
export type Halt = Pick<CliTaskStopped, 'outcome' | 'queued'>

/** What watches handed-out work (TaskWatch). */
export type TaskWatchPort = {
  /** Stops the chat that took the work and stores it as halted. cancel sends the stop. */
  halt(id: string, cancel: () => Promise<void>, timeoutMs: number): Promise<Halt>
  /** Looks again soon. */
  check(id: string): void
  view(t: SavedTask): CliTask
  wait(id: string, timeoutMs: number, signal?: AbortSignal): Promise<{ task: CliTask; timedOut: boolean }>
}

const taskId = (requestId: string) => `tk_${requestId}`
const unlaunched = (t: SavedTask) => (t.state === 'waiting' || t.gate || t.after) && !t.round.sent && !t.round.digest
const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex')

/** The pitter task command. A task is saved before orca is called, and repeated calls continue from the saved step. */
export class CliTasks {
  /** Changes each task one at a time, so requests that were cut off while waiting and called again do not overlap. */
  private readonly turns = new Map<string, Promise<unknown>>()
  private readonly preflight: TaskPreflight
  private readonly way: Parameters<typeof stopChat>[0]

  constructor(
    private readonly hosts: HostsService,
    private readonly lookup: CliLookup,
    private readonly messages: CliMessages,
    private readonly deps: OrcaDeps,
    private readonly tasks: TaskStore,
    private readonly watch: TaskWatchPort,
    /** Checks a task a bot starts and decides the worker's permission. */
    private readonly bots?: BotPolicy,
    private readonly profiles = new PromptProfiles(),
  ) {
    this.preflight = new TaskPreflight(hosts, messages, deps)
    this.way = { hosts, deps, messages }
  }

  async start(q: CliTaskStart, caller: CliCaller): Promise<CliTaskStarted> {
    return await this.inTurn(taskId(q.requestId), async (id) => {
      const input = hash(startFields(q))
      const known = this.tasks.get(id)
      if (known && known.input !== input)
        throw new LookupError(400, 'Same request ID, but the content differs from the first time.')
      if (known) allow(caller, this.at(known))
      const t = known ?? (await this.plan(id, input, q, caller))
      if (t.state !== 'starting') return this.started(t)
      return this.started(await this.dispatch(t, known !== undefined, q))
    })
  }

  async decide(id: string, answer: string, me: string | undefined, caller: CliCaller) {
    allow(caller, this.at(await this.mine(id, me, caller)))
    return this.inTurn(id, async () => {
      const t = this.get(id)
      if (t.state !== 'waiting' || !t.gate || t.gate.answer || !t.gate.options.includes(answer))
        throw new LookupError(400, 'This choice is unavailable.')
      const text =
        t.round.text + '\nDecision (no permission granted): ' + JSON.stringify({ question: t.gate.question, answer })
      return this.watch.view(this.tasks.update(id, { gate: { ...t.gate, answer }, round: { ...t.round, text } }))
    })
  }

  async note(id: string, text: string, me: string | undefined, caller: CliCaller) {
    const row = this.get(id)
    if (!me || row.hostId !== caller.hostId || row.external || row.sessionId !== me || row.state !== 'working')
      throw new LookupError(403, 'Only the active worker can leave a progress note.')
    return this.watch.view(
      this.tasks.update(id, { history: [...(row.history ?? []), { at: Date.now(), text }].slice(-20) }),
    )
  }

  async schedule() {
    return schedule(
      this.tasks,
      (id, run) => this.inTurn(id, run),
      (t) => this.dispatch(t, false),
    )
  }

  /** Handed-out work, most recent first. Without all, only unfinished work handed out by the calling chat. */
  async list(q: { all: boolean; me?: string | undefined }, caller: CliCaller): Promise<CliTask[]> {
    const mine = q.all ? () => true : await this.ownedBy(q.me, caller)
    return this.tasks
      .all()
      .filter((t) => q.all || (!isOver(t.state) && mine(t)))
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((t) => this.watch.view(t))
  }

  show(id: string): CliTask {
    return this.watch.view(this.get(id))
  }

  async wait(
    id: string,
    q: { me?: string | undefined; timeoutMs: number },
    caller: CliCaller,
    signal?: AbortSignal,
  ): Promise<{ task: CliTask; timedOut: boolean }> {
    await this.mine(id, q.me, caller)
    return await this.watch.wait(id, q.timeoutMs, signal)
  }

  /** Stops waiting for the result. The agent and worktree are left as they are. */
  async drop(id: string, q: { me?: string | undefined }, caller: CliCaller): Promise<CliTask> {
    await this.mine(id, q.me, caller)
    return await this.inTurn(id, async () => {
      const t = this.get(id)
      const news = t.news?.how === 'held' ? { ...t.news, how: 'taken' as const } : t.news
      return this.watch.view(this.tasks.update(id, { state: 'dropped', news }))
    })
  }

  /** Stops the current turn. The chat and worktree are left as they are. */
  async stop(id: string, q: { me?: string | undefined }, caller: CliCaller): Promise<CliTaskStopped> {
    allow(caller, this.at(await this.mine(id, q.me, caller)))
    return await this.inTurn(id, async () => {
      const t = this.get(id)
      if (t.state === 'waiting')
        return { task: this.watch.view(this.tasks.update(id, { state: 'blocked' })), outcome: 'halted', queued: false }
      if (t.state === 'starting')
        throw new LookupError(
          400,
          `This work has not started yet. Continue it with task start --retry ${t.round.requestId}, or clear it with pitter task drop.`,
        )
      if (t.state !== 'working') return { task: this.watch.view(t), outcome: 'idle', queued: false }
      const to = this.at(t)
      const halt = await this.watch.halt(
        id,
        () => (t.terminal ? terminalWrite(this.hosts, t, true) : stopChat(this.way, to, t.sessionId)),
        HALT_MS,
      )
      return { task: this.watch.view(this.get(id)), ...halt }
    })
  }

  /** Closes the chat that took the work. The worktree and orca's conversation history are left as they are. */
  async close(id: string, q: { me?: string | undefined }, caller: CliCaller): Promise<CliTask> {
    allow(caller, this.at(await this.mine(id, q.me, caller)))
    return await this.inTurn(id, async () => {
      const t = this.get(id)
      if (isRunning(t.state))
        throw new LookupError(400, `It is still working. Stop it first with pitter task stop ${id}.`)
      if (t.state === 'blocked') throw new LookupError(400, 'The dependency has not completed.')
      if (t.terminal) throw new LookupError(400, 'Use the terminal screen to close this agent.')
      if (t.chatClosed) return this.watch.view(t)
      await closeChat(this.way, this.at(t), t.sessionId)
      return this.watch.view(this.tasks.update(id, { chatClosed: true }))
    })
  }

  /** Hands it out again to a new chat in the same worktree. The earlier task ends after the new one starts. */
  async retry(id: string, q: CliTaskRetry, caller: CliCaller): Promise<CliTaskStarted> {
    return await this.inTurn(taskId(q.requestId), async (nextId) => {
      const input = hash(['retry', id, q.body, q.agent, q.model, q.effort])
      const known = this.tasks.get(nextId)
      if (known && known.input !== input)
        throw new LookupError(400, 'Same request ID, but the content differs from the first time.')
      if (known) allow(caller, this.at(known))
      const t = known ?? (await this.planAgain(nextId, input, id, q, caller))
      const next = t.state === 'starting' ? await this.dispatch(t, known !== undefined) : t
      const old = this.tasks.get(id)
      if (old && old.state !== 'retried') {
        const news = old.news?.how === 'held' ? { ...old.news, how: 'taken' as const } : old.news
        this.tasks.update(id, { state: 'retried', retriedBy: nextId, news })
      }
      return this.started(next)
    })
  }

  private async planAgain(
    id: string,
    input: string,
    oldId: string,
    q: CliTaskRetry,
    caller: CliCaller,
  ): Promise<SavedTask> {
    const old = await this.mine(oldId, q.from.me, caller)
    const to = this.at(old)
    allow(caller, to)
    if (old.external) throw new LookupError(403, 'Submit a new external task to retry.')
    if (old.state === 'retried')
      throw new LookupError(400, `This work was already handed out again. New task: ${old.retriedBy ?? '(unknown)'}`)
    if (isRunning(old.state) || old.worktreeId === null || unlaunched(old))
      throw new LookupError(400, `It is still working. Stop it first with pitter task stop ${oldId}.`)
    const body = q.body ?? old.body
    if (body === undefined)
      throw new LookupError(400, 'The body first handed out is no longer stored. Give a body with --body-file.')
    const agent = q.agent ?? old.agent
    const { model, effort, permissionMode } = picksAgain(old, q, agent)
    if (effort && !model) throw new LookupError(400, 'Give the effort together with a model.')
    const from = await this.messages.sender(q.from, caller)
    this.hosts.router?.pick(to.hostId, agent, model, true)
    await this.preflight.knows(to, agent)
    if (effort) await this.preflight.offers(to, old.worktreeId, agent, model!, effort)
    const owner = { hostId: caller.hostId, sessionId: from.sessionId ?? null, chat: from.chat === true }
    checkRetry(this.tasks, old)
    // The earlier task ends soon, so do not count it.
    const nesting = readmit(this.tasks, old, owner, from.sessionId ?? q.from.me, oldId)
    const at = Date.now()
    const t: SavedTask = {
      id,
      ...retryLinks(old),
      ...nesting,
      title: old.title,
      agent,
      ...(model ? { model } : {}),
      ...(effort ? { effort } : {}),
      ...(permissionMode ? { permissionMode } : {}),
      body,
      retryOf: oldId,
      state: 'starting',
      owner,
      hostId: old.hostId,
      worktreeId: old.worktreeId,
      sessionId: `krill-${q.requestId}`,
      ...taskOpening(this.profiles, id, senderLine(from), {
        requestId: q.requestId,
        agent,
        model,
        title: old.title,
        body,
        again: true,
      }),
      input,
      told: null,
      news: null,
      createdAt: at,
      updatedAt: at,
    }
    this.tasks.save(t)
    return t
  }

  /** Answers a question or hands out more. Finished work goes back to working. */
  async send(id: string, q: CliTaskSend, caller: CliCaller): Promise<CliTask> {
    allow(caller, this.at(await this.mine(id, q.from.me, caller)))
    return await this.inTurn(id, async () => {
      const was = this.get(id)
      if (was.terminal) throw new LookupError(400, 'Continue this session in its terminal.')
      const digest = hash(q.body)
      const again = was.round.requestId === q.requestId
      if (again && was.round.digest !== digest)
        throw new LookupError(400, 'Same request ID, but the body differs from the first time. This text was not sent.')
      if (again && was.round.sent) return this.watch.view(was)
      if (unlaunched(was)) throw new LookupError(400, 'The dependency has not completed.')
      if (was.state === 'starting') throw new LookupError(400, 'This work has not started yet. Call task start again.')
      this.hosts.router?.check(was.hostId, was.sessionId, was.agent)
      const text = again ? was.round.text : await this.nextRound(was, q, caller)
      const t = this.get(id)
      checkExternalAnswer(caller, t, () => this.watch.view(t))
      if (!again) {
        if (isOver(t.state)) readmit(this.tasks, t, t.owner, t.owner.sessionId ?? undefined)
        this.tasks.reserveFollowup(t)
        // A follow-up means the previous news is already known.
        const news = t.news?.how === 'held' ? { ...t.news, how: 'taken' as const } : t.news
        // If the user reopened a chat that was closed, clear the closed record.
        this.tasks.update(id, {
          state: 'working',
          round: { requestId: q.requestId, text, sent: false, digest },
          news,
          chatClosed: false,
        })
      }
      try {
        await this.post(id)
      } catch (e) {
        const sure = e instanceof LookupError && e.status !== 504
        if (sure && !again)
          this.tasks.update(id, { state: t.state, round: t.round, news: t.news, chatClosed: t.chatClosed ?? false })
        throw e
      }
      const sent = this.tasks.update(id, { round: { ...this.get(id).round, sent: true } })
      this.watch.check(id)
      return this.watch.view(sent)
    })
  }

  /** Sends the saved text. orca repeats the same refusal for a refused request ID, so the next send uses a new ID. */
  private async post(id: string): Promise<void> {
    const t = this.get(id)
    const { requestId, sendId, text } = t.round
    try {
      await this.messages.post(this.at(t), { id: t.sessionId, text, requestId: sendId ?? requestId })
    } catch (e) {
      if (e instanceof LookupError && e.cause instanceof SendRefused)
        this.tasks.update(id, { round: { ...t.round, sendId: randomUUID() } })
      throw e
    }
  }

  private async nextRound(t: SavedTask, q: CliTaskSend, caller: CliCaller): Promise<string> {
    // A chat that dropped out of the list when stopped reopens when it gets text (conformance test). A closed chat is not reopened.
    const open =
      t.state === 'halted' && !t.chatClosed
        ? undefined
        : this.lookup.session(t.sessionId, t.hostId).catch((e: unknown) => {
            if (e instanceof LookupError && e.status === 404)
              throw new LookupError(
                404,
                `The chat that took the work is closed. Reopen it, or hand it out again to a new chat with pitter task retry ${t.id}.`,
              )
            throw e
          })
    const [from] = await Promise.all([this.messages.sender(q.from, caller), open])
    return t.external
      ? externalText(q.body)
      : nextText({ sender: senderLine(from), id: t.id, title: t.title, body: q.body })
  }

  private get(id: string): SavedTask {
    const t = this.tasks.get(id)
    if (!t) throw new LookupError(404, `No such task: ${id}`)
    return t
  }

  private async mine(id: string, me: string | undefined, caller: CliCaller): Promise<SavedTask> {
    const t = this.get(id)
    if (!(await this.ownedBy(me, caller))(t))
      throw new LookupError(403, 'Only the chat that handed out this work can use it.')
    return t
  }

  /** Whether the calling chat handed out this work. If the session ID is unknown, only checks for the same device. This prevents mistakes; it is not proof of identity. */
  private async ownedBy(me: string | undefined, caller: CliCaller): Promise<(t: SavedTask) => boolean> {
    const found =
      me && caller.hostId
        ? await this.lookup.sessions({ host: caller.hostId, me }, caller).catch(() => undefined)
        : undefined
    const self = found?.self
    return ({ owner }) =>
      owner.hostId === caller.hostId && (!self || owner.sessionId === null || owner.sessionId === self)
  }

  /** Decides where to hand it out and saves that. Nothing is created yet. */
  private async plan(id: string, input: string, q: CliTaskStart, caller: CliCaller): Promise<SavedTask> {
    const given = q.worktreeId ?? q.fresh?.from
    const [from, place] = await Promise.all([
      this.messages.sender(q.from, caller),
      given ? this.lookup.worktree(given, q.host) : this.lookup.current(q.from.here, caller),
    ])
    allow(caller, place)
    const { original, pick, terminal, fresh, request } = await this.preflight.prepare(q, place, !!caller.external)
    q = request
    const owner = { hostId: caller.hostId, sessionId: from.sessionId ?? null, chat: from.chat === true }
    const policy = taskPolicy(caller, q, place, owner, this.bots)
    // Nothing waits from here to the save, so simultaneous requests cannot exceed the limit together.
    available(this.tasks, terminal, place.hostId)
    const nesting = admit(this.tasks, owner, from.sessionId ?? q.from.me, q.nested)
    const at = Date.now()
    const t: SavedTask = {
      id,
      title: q.title,
      ...policy,
      ...(pick ? { switchedFrom: original, permissionMode: 'ask' as const } : {}),
      agent: q.agent,
      ...(q.model ? { model: q.model } : {}),
      ...(q.effort ? { effort: q.effort } : {}),
      body: q.body,
      ...(terminal ? { terminal } : {}),
      ...nesting,
      ...sequence(this.tasks, q, owner),
      ...(q.gate ? { gate: q.gate } : {}),
      state: q.after || q.gate ? 'waiting' : 'starting',
      owner,
      hostId: place.hostId,
      worktreeId: fresh ? null : place.id,
      sessionId: terminal?.sessionId ?? `krill-${q.requestId}`,
      ...(fresh ? { fresh } : {}),
      ...taskOpening(this.profiles, id, senderLine(from), q, caller.external, pick),
      input,
      told: null,
      news: null,
      createdAt: at,
      updatedAt: at,
    }
    this.tasks.save(t)
    return t
  }

  private async dispatch(t: SavedTask, again: boolean, q?: CliTaskStart) {
    const router = this.hosts.router
    const selection = q
      ? { ...q, pinned: !!q.pinned || !!t.terminal || !!t.external }
      : (t.switchedFrom ?? { agent: t.agent, model: t.model, pinned: true })
    if (t.switchedFrom && !router) throw new LookupError(400, 'The usage policy is unavailable.')
    const choice = router?.verify(t.hostId, selection, t)
    const result = await this.advance(t, again)
    router?.announce(t.hostId, choice)
    return result
  }

  /** Creates the worktree, the chat and the first text in that order. Saves after each step. */
  private async advance(saved: SavedTask, again: boolean): Promise<SavedTask> {
    if (saved.terminal) {
      if (!this.tasks.reserve(saved)) return this.tasks.update(saved.id, { state: 'waiting' })
      if (again) throw new LookupError(400, 'Check the terminal before assigning again. Delivery is uncertain.')
      await terminalWrite(this.hosts, saved)
      const sent = this.tasks.update(saved.id, { state: 'working', round: { ...saved.round, sent: true } })
      this.watch.check(saved.id)
      return sent
    }
    return this.advanceChat(saved, again)
  }
  private async advanceChat(saved: SavedTask, again: boolean) {
    let t = saved
    const to = this.at(t)
    if (t.fresh && t.worktreeId === null) t = await this.makeWorktree(to, t, t.fresh, again)
    if (!this.tasks.reserve(t)) return this.tasks.update(t.id, { state: 'waiting' })
    const resume = (e: unknown, what: string): unknown => {
      if (!(e instanceof LookupError)) return e
      // For errors with an unknown result, the command adds the same guidance.
      const how = e.status === 504 ? '' : ` To continue, add --retry ${t.round.requestId} to the same command.`
      return new LookupError(e.status, `${what}. ${e.message}${how}`)
    }
    const { sessionId, agent, model, effort } = t
    const permissionMode = agent === 'antigravity' ? 'ask' : t.permissionMode
    const worktreeId = t.worktreeId!
    try {
      const made = await this.messages.openChat(to, {
        sessionId,
        worktreeId,
        agent,
        ...(model ? { model } : {}),
        ...(effort ? { effort } : {}),
        ...(permissionMode ? { permissionMode } : {}),
      })
      // A chat that already existed was checked by the earlier request or has been sent text.
      if (made) await this.preflight.checkEffort(to, t)
    } catch (e) {
      if (t.fresh) {
        const err = resume(e, `The worktree was created (${worktreeId})`)
        if (!(err instanceof LookupError) || err.status === 504) throw err
        throw new LookupError(
          err.status,
          `${err.message} If it keeps failing, clear it with pitter task drop ${t.id} and hand it out anew with --worktree "${worktreeId}".`,
        )
      }
      if (e instanceof LookupError && e.status !== 504 && !again && !t.after && !t.gate) this.tasks.remove(t.id)
      throw e
    }
    try {
      await this.post(t.id)
    } catch (e) {
      throw resume(e, `The chat was created (session ${sessionId})`)
    }
    t = this.tasks.update(t.id, { state: 'working', news: null, round: { ...t.round, sent: true } })
    this.watch.check(t.id)
    return t
  }

  private async makeWorktree(
    to: At,
    t: SavedTask,
    fresh: NonNullable<SavedTask['fresh']>,
    replay: boolean,
  ): Promise<SavedTask> {
    const { repoId, name, baseBranch } = fresh
    try {
      const w = await this.deps.createWorktree(this.hosts.connection(to.hostId), {
        repoId,
        name,
        baseBranch,
        requestId: t.round.requestId,
        replay,
      })
      const { setupSkipped, baseChanged } = w
      return this.tasks.update(t.id, { worktreeId: w.id, fresh: { ...fresh, setupSkipped, baseChanged } })
    } catch (e) {
      const err = settled('worktree.create', e)
      if (replay && err instanceof OrcaRpcError && err.code === 'retry_not_replayable') {
        const hint = await this.sameName(to.hostId, repoId, name)
        this.tasks.remove(t.id)
        throw new LookupError(
          404,
          `It is unknown whether the worktree was created, and orca has no record of it. ${hint}`,
        )
      }
      // Delete only when orca answered that it could not create it, or it was never sent.
      if (!t.after && !t.gate && (err instanceof OrcaRpcError || (!replay && !(err instanceof SendOutcomeUnknown))))
        this.tasks.remove(t.id)
      throw this.messages.failed(to, err, 'Could not create the worktree')
    }
  }

  private async sameName(hostId: string, repoId: string, name: string): Promise<string> {
    const list = await this.hosts.worktrees(hostId).catch(() => undefined)
    if (!list)
      return 'Check with pitter worktree list whether a worktree with the same name exists, then hand it out again.'
    const found = list.worktrees.find(
      (w) => w.repoId === repoId && (w.branch === name || w.path.split(/[\\/]/).at(-1) === name),
    )
    return found
      ? `A worktree with the same name exists. Check it, then hand out the work with --worktree "${found.id}".`
      : 'There is no worktree with the same name. Hand it out as a new request without --retry.'
  }

  private started(t: SavedTask): CliTaskStarted {
    return {
      task: this.watch.view(t),
      tell: t.owner.chat && t.owner.sessionId ? 'chat' : 'wait',
      left: t.fresh ? t.fresh.left : 0,
      setupSkipped: t.fresh?.setupSkipped ?? false,
      baseChanged: t.fresh?.baseChanged ?? false,
    }
  }

  private at(t: SavedTask): At {
    return { hostId: t.hostId, host: this.hosts.summaries().find((h) => h.id === t.hostId)?.name ?? t.hostId }
  }

  private async inTurn<T>(id: string, work: (id: string) => Promise<T>): Promise<T> {
    const turn = (this.turns.get(id) ?? Promise.resolve()).catch(() => {}).then(() => work(id))
    this.turns.set(id, turn)
    try {
      return await turn
    } finally {
      if (this.turns.get(id) === turn) this.turns.delete(id)
    }
  }
}
