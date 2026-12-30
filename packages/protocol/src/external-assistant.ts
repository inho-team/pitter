import * as z from 'zod'

export const ExternalAssistantId = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/)
export type ExternalAssistantId = z.infer<typeof ExternalAssistantId>
const ref = z.string().min(1).max(256)
export const TaskRequest = z.strictObject({
  id: z.uuid(),
  source: ExternalAssistantId,
  externalRef: z.strictObject({ conversationId: ref.optional(), threadId: ref.optional(), messageId: ref.optional() }),
  title: z.string().trim().min(1).max(200),
  brief: z.string().trim().min(1).max(16000),
  constraints: z.array(z.string().max(500)).max(32).optional(),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
  correlationId: z.string().max(128).optional(),
  replyTarget: z.strictObject({ kind: z.enum(['push', 'poll', 'thread']), ref }),
  workspace: z.strictObject({ hostId: ref, worktreeId: ref }).optional(),
  approvalPolicy: z.enum(['ask', 'auto-readonly']).default('ask'),
  createdAt: z.int(),
})
export type TaskRequest = z.infer<typeof TaskRequest>
export const TaskStatus = z.enum(['queued', 'running', 'needs_input', 'done', 'failed', 'canceled'])
export type TaskStatus = z.infer<typeof TaskStatus>
export const TaskQuestion = z.strictObject({
  id: z.uuid(),
  kind: z.enum(['confirm', 'choice', 'text']),
  prompt: z.string().max(4000),
  options: z
    .array(z.strictObject({ id: z.string().max(64), label: z.string().max(200) }))
    .max(16)
    .optional(),
  expiresAt: z.int().optional(),
})
export type TaskQuestion = z.infer<typeof TaskQuestion>
export const TaskEvent = z
  .strictObject({
    taskId: z.uuid(),
    seq: z.int().positive(),
    status: TaskStatus,
    summary: z.string().max(4000),
    question: TaskQuestion.optional(),
    links: z
      .array(
        z.strictObject({
          kind: z.enum(['pr', 'commit', 'session', 'file', 'artifact', 'ticket']),
          url: z.url({ protocol: /^https$/ }).max(2048),
          label: z.string().max(200),
        }),
      )
      .max(32)
      .optional(),
    error: z.strictObject({ code: z.string().max(64), message: z.string().max(1000) }).optional(),
    createdAt: z.int(),
  })
  .refine((e) => !e.question || e.status === 'needs_input')
export type TaskEvent = z.infer<typeof TaskEvent>
export const TaskAnswer = z.strictObject({
  taskId: z.uuid(),
  questionId: z.uuid(),
  answer: z.union([z.boolean(), z.string().max(4000), z.array(z.string().max(500)).max(16)]),
  answeredBy: ref.optional(),
})
export type TaskAnswer = z.infer<typeof TaskAnswer>

/** Assistants a person can connect in Settings. */
export const ConnectableAssistant = z.enum(['pickle', 'muse', 'dots'])
export type ConnectableAssistant = z.infer<typeof ConnectableAssistant>
/** How each one proves who it is. Pickle and Muse keep a key themselves. ChatGPT accepts only OAuth. */
export const ASSISTANT_CREDENTIAL = {
  pickle: 'key',
  muse: 'key',
  dots: 'oauth',
} as const satisfies Record<ConnectableAssistant, 'key' | 'oauth'>

export const AssistantConnection = z.strictObject({
  id: ExternalAssistantId,
  service: ConnectableAssistant,
  name: z.string().trim().min(1).max(80),
  hostId: ref,
  worktreeId: z.string().min(1).max(2048),
  createdAt: z.int(),
  lastUsedAt: z.int().nullable(),
})
export type AssistantConnection = z.infer<typeof AssistantConnection>
export const AssistantConnectionInput = AssistantConnection.pick({
  service: true,
  name: true,
  hostId: true,
  worktreeId: true,
})
export type AssistantConnectionInput = z.infer<typeof AssistantConnectionInput>
/** The key is shown once. Pitter keeps only its hash. */
export type AssistantConnectionAdded = { connection: AssistantConnection; key?: string }
export const AssistantAccessPatch = z.strictObject({ enabled: z.boolean() })
export type AssistantAccess = {
  enabled: boolean
  /** The public address, only while assistants can reach it. */
  address?: string
  /** Why the address could not be opened. */
  problem?: string
  connections: AssistantConnection[]
}
export type AssistantApprovalCode = { code: string; expiresAt: number }
