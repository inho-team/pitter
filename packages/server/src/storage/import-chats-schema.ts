import { z } from 'zod'

const id = z
  .string()
  .min(1)
  .refine((value) => !/[\p{Cc}]/u.test(value))
const count = z.int().nonnegative()
const hash = z.string().regex(/^[a-f0-9]{64}$/)
const kind = z.enum(['chat', 'terminal'])
const source = { hostId: id, sessionId: id }
const location = { ...source, worktreeId: id.nullable(), agent: id.nullable() }
const thread = { roomId: id, threadId: id }
const file = id.refine((value) => !/[\\/:]/u.test(value) && value !== '.' && value !== '..')
const relative = id.refine((value) => value.split(/[\\/]/u).every((segment) => file.safeParse(segment).success))
// These are labels from another machine. Never resolve, open or create anything at these paths.
const path = id.refine((value) => {
  const root = /^(?:[a-zA-Z]:[\\/]|\/)/u.exec(value)?.[0]
  if (!root) return false
  const tail = value.slice(root.length)
  return !tail || relative.safeParse(tail).success
})
const visual = { id, file: relative }
const local = z.strictObject({
  type: z.literal('pitter'),
  version: z.literal(1),
  devices: z.array(z.strictObject({ id, connected: z.boolean() })),
  rooms: z.array(z.strictObject({ id, name: z.string() })),
  messages: z.array(
    z.strictObject({
      id,
      ...thread,
      author: id.nullable(),
      text: z.string(),
      at: z.number(),
      sessionId: id.optional(),
    }),
  ),
  sessions: z.array(
    z.strictObject({ ...location, worktreeId: id, agent: id, ...thread, memberId: id, kind: z.literal('chat') }),
  ),
  tasks: z.array(
    z.strictObject({
      ...location,
      agent: id,
      sessionId: z.union([z.literal(''), id]),
      kind,
      id,
      body: z.string().optional(),
    }),
  ),
  bindings: z.array(z.strictObject({ ...location, worktreeId: id, memberId: id.optional(), kind: z.literal('chat') })),
  visuals: z.array(z.strictObject(visual)),
})
const projects = z.strictObject({
  type: z.literal('projects'),
  hostId: id,
  repos: z.array(z.strictObject({ id, path, hidden: z.boolean() })),
  worktrees: z.array(z.strictObject({ id, repoId: id, path, branch: z.string() })),
})
const chat = z.strictObject({ type: z.literal('chat'), ...location, worktreeId: id, kind, providerId: id.optional() })
const agentItem = z.strictObject({
  id,
  kind: z.enum([
    'handoff',
    'user',
    'assistant',
    'reasoning',
    'tool',
    'approval',
    'question',
    'diff',
    'status',
    'turn',
    'unknown',
  ]),
  text: z.string().optional(),
  revision: count,
  observedAt: z.number().optional(),
  sequence: count.optional(),
  files: z.array(file).optional(),
})
const terminalItem = z.strictObject({
  kind: z.enum(['message', 'tool', 'approval', 'question', 'error']),
  role: z.string().optional(),
  text: z.string().optional(),
})
const page = z.strictObject({ type: z.literal('page'), ...source, items: z.array(z.union([agentItem, terminalItem])) })
const slot = { ...source, itemId: id, index: count, name: file }
const attachment = z.strictObject({ type: z.literal('attachment'), ...slot, data: z.string().min(1), sha256: hash })
const cursor = z.strictObject({ epoch: id, sequence: z.int().positive() }).optional()
const gap = z.union([
  z.strictObject({ reason: z.enum(['offline', 'projects', 'sessions']), hostId: id, type: z.literal('gap') }),
  z.strictObject({ reason: z.literal('unnamed'), hostId: id, worktreeId: id.nullable(), type: z.literal('gap') }),
  z.strictObject({ reason: z.literal('unregistered'), hostId: id, sessionId: z.string(), type: z.literal('gap') }),
  z.strictObject({
    reason: z.literal('location'),
    hostId: id,
    sessionId: z.string(),
    worktreeId: id.nullable(),
    type: z.literal('gap'),
  }),
  z.strictObject({ reason: z.enum(['provider', 'cursor']), ...source, type: z.literal('gap') }),
  z.strictObject({
    reason: z.literal('history'),
    ...source,
    cursor,
    worktreeId: id.optional(),
    type: z.literal('gap'),
  }),
  z.strictObject({ reason: z.literal('truncated'), ...source, cursor, type: z.literal('gap') }),
  z.strictObject({ reason: z.literal('unknown'), ...source, itemId: id, type: z.literal('gap') }),
  z.strictObject({ reason: z.literal('attachment'), ...slot, type: z.literal('gap') }),
  z.strictObject({ reason: z.literal('visual'), ...source, itemId: id, file: relative, type: z.literal('gap') }),
  z.strictObject({ reason: z.literal('visual'), ...visual, type: z.literal('gap') }),
])
const end = z.strictObject({
  type: z.literal('end'),
  sha256: hash,
  chats: count,
  messages: count,
  attachments: count,
  gaps: count,
  complete: z.boolean(),
})
const record = z.discriminatedUnion('type', [local, projects, chat, page, attachment, end])
export const archiveRecord = z.union([record, gap])
export type ArchiveGap = z.infer<typeof gap>
export type ArchiveProjects = z.infer<typeof projects>
export type ArchiveLocal = z.infer<typeof local>
export type ImportReport = Omit<z.infer<typeof end>, 'type'>
export type ArchivedChat = Omit<z.infer<typeof chat>, 'type'> & { path: string; branch: string }
export type ArchivedConversation = ArchivedChat & {
  items: {
    id?: string
    kind: string
    text?: string | undefined
    role?: string | undefined
    files?: string[] | undefined
    revision?: number
    observedAt?: number | undefined
    sequence?: number | undefined
  }[]
  attachments: z.infer<typeof attachment>[]
  gaps: ArchiveGap[]
}
export type ImportedArchive = {
  report: ImportReport
  local: ArchiveLocal
  projects: ArchiveProjects[]
  gaps: ArchiveGap[]
}
export type ArchiveRecord = z.infer<typeof archiveRecord>
