import { isOver, type TaskStore } from './task-store.js'
import { failuresOf, FAILURES_MAX } from './task-chain.js'
import type { ChannelAccess, ChannelRef, CliTask, CliTaskRetry, CliTaskStart } from '@pitter/protocol'
import type { CliCaller } from '../callers/cli-caller.js'
import { CircuitBroken, LookupError } from '../shared/errors.js'
import type { SavedTask } from '../storage/records.js'

/** Said when three tries in a row failed. The same sentence in Korean is in the protocol i18n rows. */
const BROKEN = 'Three tries in a row failed, so Pitter stopped this task. Only the user can ask for another try.'

export function checkExternalAnswer(caller: CliCaller, task: SavedTask, view: () => CliTask) {
  if (!caller.external) return
  if (!task.external || task.updatedAt !== caller.questionVersion || task.state !== 'question' || view().now !== 'ok')
    throw new LookupError(400, 'The question is no longer open.')
}

export type BotPolicy = (owner: SavedTask['owner'], to: ChannelRef, agent: string) => ChannelAccess | undefined

export function taskPolicy(
  caller: CliCaller,
  q: CliTaskStart,
  place: { id: string; hostId: string },
  owner: SavedTask['owner'],
  bots?: BotPolicy,
) {
  if (caller.external) {
    if (place.hostId !== caller.hostId || place.id !== q.worktreeId || q.fresh || q.terminal || q.after || q.gate)
      throw new LookupError(403, 'External workspace mismatch.')
    return { external: true, permissionMode: 'ask' as const }
  }
  const permissionMode = bots?.(owner, { hostId: place.hostId, worktreeId: place.id }, q.agent)
  if (q.terminal && permissionMode) throw new LookupError(403, 'Use a managed chat for this task.')
  return permissionMode ? { permissionMode } : {}
}

/** Number of tasks one chat can have handed out at the same time. */
const OPEN_MAX = 4

/** Choices for handing a task out again. If the agent changes, the previous model, effort, and permission do not apply. */
export function picksAgain(old: SavedTask, q: CliTaskRetry, agent: string) {
  const same = agent === old.agent
  const model = q.model ?? (same ? old.model : undefined)
  const effort = q.effort ?? (same && model === old.model ? old.effort : undefined)
  return { model, effort, permissionMode: same ? old.permissionMode : undefined }
}

export function admit(
  tasks: TaskStore,
  owner: SavedTask['owner'],
  me: string | undefined,
  nested?: boolean,
  except?: string,
) {
  const parent = me
    ? tasks.all().find((t) => !isOver(t.state) && t.hostId === owner.hostId && t.sessionId === me)
    : undefined
  if (nested && !parent) throw new LookupError(403, 'Only an active worker may request nested delegation.')
  if (parent && owner.sessionId === null) throw new LookupError(403, 'The worker session could not be verified.')
  const root = parent?.owner ?? owner
  const setting = tasks.delegation(root)
  if (
    parent &&
    (!nested ||
      parent.parent ||
      parent.external ||
      parent.state !== 'working' ||
      parent.depth !== 2 ||
      setting?.depth !== 2)
  )
    throw new LookupError(403, 'You cannot hand work to another agent while doing work that was handed to you.')
  const delegationMax = limit(tasks, root, setting, except)
  return {
    delegationMax,
    depth: setting?.depth ?? (1 as const),
    ...(parent ? { parent: parent.id, delegationRoot: root } : {}),
  }
}
export function sequence(tasks: TaskStore, q: CliTaskStart, owner: SavedTask['owner']) {
  const before = q.after ? tasks.get(q.after) : undefined
  if (
    q.after &&
    (!before ||
      before.owner.hostId !== owner.hostId ||
      before.owner.sessionId !== owner.sessionId ||
      before.group !== q.group ||
      before.external)
  )
    throw new LookupError(400, 'Choose an earlier task from this chat and group.')
  return {
    ...(q.after ? { after: q.after } : {}),
    ...(q.group ? { group: q.group } : {}),
    ...(q.ticket ? { ticket: q.ticket } : {}),
  }
}
function limit(
  tasks: TaskStore,
  owner: SavedTask['owner'],
  setting: ReturnType<TaskStore['delegation']>,
  except?: string,
) {
  const max = setting?.max ?? OPEN_MAX
  const mine = tasks.open(owner, except)
  if (mine.length < max) return max
  if (setting)
    throw new LookupError(
      403,
      `Open tasks (${mine.length}/${max}): ${mine.map((t) => t.id + ' ' + t.title).join(', ')}. Clear finished workers with pitter task drop.`,
    )
  throw new LookupError(
    403,
    'Up to four tasks can be handed out at the same time. Check on finished ones, or clear them with pitter task drop.',
  )
}

export function retryLinks(old: SavedTask) {
  return {
    ...(old.group ? { group: old.group } : {}),
    ...(old.parent ? { parent: old.parent } : {}),
    ...(old.ticket ? { ticket: old.ticket } : {}),
  }
}

export function startFields(q: CliTaskStart) {
  // The hash of a request without effort must equal the one from before this field existed.
  return [
    q.title,
    q.body,
    q.agent,
    q.model,
    q.host,
    q.worktreeId,
    q.fresh,
    ...(q.effort ? [q.effort] : []),
    ...(q.pinned ? [true] : []),
    ...(q.terminal ? [{ terminal: q.terminal }] : []),
    ...(q.gate || q.after || q.group || q.nested || q.ticket
      ? [{ gate: q.gate, after: q.after, group: q.group, nested: q.nested, ticket: q.ticket }]
      : []),
  ]
}

/**
 * Checks that the work can be handed out again and returns what to save about the chain of tries.
 * Three tries that failed in a row stop it, unless the user asked to start the count again.
 */
export function checkRetry(tasks: TaskStore, old: SavedTask, reopen?: boolean) {
  const oldId = old.id
  if (tasks.get(oldId) !== old || tasks.all().some((t) => t.retryOf === oldId && t.state === 'starting'))
    throw new LookupError(400, 'The original task changed or a retry is already starting.')
  if (reopen) return { reopened: true as const }
  if (failuresOf(tasks, old) >= FAILURES_MAX) throw new CircuitBroken(BROKEN)
  return {}
}

export function readmit(
  tasks: TaskStore,
  old: SavedTask,
  owner: SavedTask['owner'],
  me: string | undefined,
  except?: string,
) {
  if (old.owner.sessionId && old.owner.sessionId !== owner.sessionId)
    throw new LookupError(403, 'Only the original chat can retry this work.')
  if (old.parent && (!owner.sessionId || tasks.get(old.parent)?.sessionId !== owner.sessionId))
    throw new LookupError(403, 'Only the original worker can retry nested work.')
  const admitted = admit(tasks, owner, me, !!old.parent, except)
  if (admitted.parent !== old.parent) throw new LookupError(403, 'The parent task is no longer active.')
  return admitted
}
