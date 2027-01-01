import { isRetiredAgent } from './engines.js'
import * as z from 'zod'
import { CliSender } from './cli.js'
import { gitName, oneLine } from './cli-input.js'

/** State of assigned work. done, not_done and question are marks written by the assignee, not results that Pitter checked. halted means the assigner stopped it, and retried means it was assigned again as a new task. */
export const CLI_TASK_STATES = [
  'waiting',
  'blocked',
  'starting',
  'working',
  'done',
  'not_done',
  'question',
  'stopped',
  'failed',
  'closed',
  'dropped',
  'halted',
  'retried',
] as const
export type CliTaskState = (typeof CLI_TASK_STATES)[number]

export { gitName } from './cli-input.js'
const body = z.string().refine((s) => s.trim() !== '', 'The body is empty.')

/** Assigns one piece of work. Without both worktreeId and fresh, it runs in the caller's current worktree. */
const Gate = z.strictObject({ question: oneLine(300), options: z.array(oneLine(200)).min(2).max(8) })
const sequence = {
  group: oneLine(100).optional(),
  after: z
    .string()
    .regex(/^tk_[\w-]+$/)
    .optional(),
  ticket: z
    .string()
    .regex(/^PIT-[1-9]\d*$/)
    .optional(),
}
export const CliTaskStart = z
  .object({
    pinned: z.boolean().optional(),
    ...sequence,
    gate: Gate.optional(),
    terminal: oneLine(512).optional(),
    nested: z.boolean().optional(),
    requestId: z.uuid(),
    title: oneLine(200).refine((s) => s.trim() !== '', 'The title is empty.'),
    body,
    agent: z
      .string()
      .min(1)
      .refine((id) => !isRetiredAgent(id)),
    model: oneLine(200).optional(),
    /** Reasoning effort. Given together with a model. */
    effort: oneLine(100).optional(),
    host: z.string().min(1).optional(),
    worktreeId: z.string().min(1).optional(),
    /** A new worktree. It branches off base in the repository of from (or the branch of from if base is absent). */
    fresh: z
      .object({ name: gitName, from: z.string().min(1).optional(), base: gitName.optional() })
      .strict()
      .optional(),
    from: CliSender,
  })
  .strict()
  .refine(
    (t) => !t.terminal || (!!t.worktreeId && !t.fresh && !t.model && !t.effort),
    'Use --terminal with --worktree and without --new, --model or --effort.',
  )
  .refine((t) => !t.worktreeId || !t.fresh, 'Either choose a worktree or create a new one, not both.')
  .refine((t) => !t.effort || t.model, 'Effort must be given together with a model.')
export type CliTaskStart = z.infer<typeof CliTaskStart>

export const CliTaskSend = z
  .object({
    requestId: z.uuid(),
    body,
    from: CliSender,
    /** Stops the running turn first. Nothing is sent unless the stop is confirmed. */
    interrupt: z.boolean().optional(),
  })
  .strict()
export type CliTaskSend = z.infer<typeof CliTaskSend>

/** Assigns the work again in a new chat in the same worktree. Values not given are taken from the previous task. */
export const CliTaskRetry = z
  .object({
    requestId: z.uuid(),
    body: body.optional(),
    agent: z
      .string()
      .min(1)
      .refine((id) => !isRetiredAgent(id))
      .optional(),
    model: oneLine(200).optional(),
    effort: oneLine(100).optional(),
    /** Starts the count of failed tries again after three in a row failed. Only the user may ask for this. */
    reopen: z.boolean().optional(),
    from: CliSender,
  })
  .strict()
export type CliTaskRetry = z.infer<typeof CliTaskRetry>

export const DELEGATION_MAX = 12
const maximum = z.int().min(1).max(DELEGATION_MAX)
const depth = z.union([z.literal(1), z.literal(2)])
export const Delegation = z.strictObject({ max: maximum, depth })
export type Delegation = z.infer<typeof Delegation>
export const DelegationStatus = z.object({ setting: Delegation.nullable(), open: z.int().nonnegative() })
export type DelegationStatus = z.infer<typeof DelegationStatus>

export const CliTask = z.object({
  delegationMax: maximum.optional(),
  depth: depth.optional(),
  profileHash: z.string().optional(),
  ...sequence,
  gate: Gate.extend({ answer: z.string().optional() }).optional(),
  terminal: z.string().optional(),
  parent: z.string().optional(),
  history: z.array(z.object({ at: z.number(), text: z.string() })).optional(),
  id: z.string(),
  title: z.string(),
  agent: z.string(),
  state: z.enum(CLI_TASK_STATES),
  /** How it looks right now. attention: waiting for a person. unknown: the device cannot be asked. */
  now: z.enum(['ok', 'attention', 'unknown']),
  hostId: z.string(),
  host: z.string(),
  worktreeId: z.string().nullable(),
  /** Pitter created this worktree. */
  made: z.boolean(),
  sessionId: z.string(),
  effort: z.string().optional(),
  /** The assigned chat was closed with task close. */
  chatClosed: z.boolean().optional(),
  /** The tasks before and after a reassignment. */
  retryOf: z.string().optional(),
  retriedBy: z.string().optional(),
  /** Tries of this work that failed in a row, counted up to and including this task. Absent when none did. */
  failures: z.int().nonnegative().optional(),
  /** Three tries failed in a row, so it is not handed out again until the user asks. */
  circuitBroken: z.boolean().optional(),
  /** The user asked for this try after three failed, so the count starts again here. */
  reopened: z.boolean().optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
  /** The latest news. held: not delivered to the assigning chat yet. */
  news: z
    .object({
      state: z.enum(CLI_TASK_STATES),
      answer: z.string().nullable(),
      cut: z.boolean(),
      held: z.boolean(),
    })
    .nullable(),
})
export type CliTask = z.infer<typeof CliTask>

export const CliTaskStarted = z.object({
  task: CliTask,
  /** wait: the assigning chat cannot be notified, so the caller has to wait with a command. */
  tell: z.enum(['chat', 'wait']),
  /** Number of uncommitted changes missing from the new worktree. null if they could not be counted. */
  left: z.number().nullable(),
  setupSkipped: z.boolean(),
  baseChanged: z.boolean(),
})
export type CliTaskStarted = z.infer<typeof CliTaskStarted>

export const CliTaskStopped = z.object({
  task: CliTask,
  /** halted: confirmed that it stopped. settled: the turn had already ended before the stop. idle: there was no turn to stop. unconfirmed: the stop was sent but not confirmed. */
  outcome: z.enum(['halted', 'settled', 'idle', 'unconfirmed']),
  /** The last text sent is still queued. It runs together with the next text that is sent. */
  queued: z.boolean(),
})
export type CliTaskStopped = z.infer<typeof CliTaskStopped>

/** Whether new text can follow a stop: the turn was stopped and no earlier text is left to run with it. */
export const cleanStop = (s: Pick<CliTaskStopped, 'outcome' | 'queued'>) => s.outcome === 'halted' && !s.queued

export const CliTaskSent = z.object({
  task: CliTask,
  /** The running turn was stopped before this text was sent. Absent when there was no turn to stop. */
  interrupt: z.literal('halted').optional(),
})
export type CliTaskSent = z.infer<typeof CliTaskSent>
