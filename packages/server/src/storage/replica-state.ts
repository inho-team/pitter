import { channelSchemas } from './replica-channels.js'
import { isDeepStrictEqual } from 'node:util'
import * as z from 'zod'
import {
  KnowledgeTopic,
  KnowledgeSource,
  KnowledgeAnswer,
  MemberInput,
  TeamInput,
  type TicketComment,
  TicketQuestion,
  TicketComments,
  TicketInput,
  WorkflowInput,
  WorkflowScope,
} from '@pitter/protocol'

const timestamp = z.int().nonnegative()
const ref = z.string().min(1).max(256)
const schemas = {
  ...channelSchemas,
  topics: KnowledgeTopic.omit({ id: true, ai: true }).strict(),
  sources: KnowledgeSource.omit({ id: true, ai: true, original: true, status: true, reason: true })
    .extend({ parts: z.int().min(1).max(512), digest: z.string().regex(/^[a-f0-9]{64}$/) })
    .strict(),
  chunks: z.strictObject({ text: z.string().max(120000) }),
  knowledge_answers: KnowledgeAnswer.omit({ id: true })
    .extend({ status: z.enum(['done', 'failed', 'canceled']) })
    .strict(),
  projects: z.strictObject({
    computer: z.string().max(128),
    repos: z.array(z.strictObject({ name: z.string().max(512), group: z.string().max(1024).optional() })).max(5000),
  }),
  tickets: TicketInput.omit({ workspace: true })
    .required({
      title: true,
      body: true,
      tag: true,
      status: true,
      assigneeId: true,
      link: true,
    })
    .extend({
      comments: TicketComments.optional(),
      question: TicketQuestion.optional(),
      waitingAsk: z.string().max(256).optional(),
      order: z.number(),
      createdAt: timestamp,
      updatedAt: timestamp,
    }),
  members: MemberInput.in
    .omit({ teamIds: true, model: true })
    .required()
    .partial({ promptProfile: true })
    .extend({
      model: z.string().max(120).optional(),
      iconId: z.int().nonnegative().optional(),
      createdAt: timestamp,
    }),
  teams: TeamInput.omit({ defaultSpace: true, autoStartTickets: true }).required().extend({ createdAt: timestamp }),
  workflows: z.strictObject({
    graph: WorkflowInput,
    scope: WorkflowScope,
    ownerId: ref,
    process: z.boolean().optional(),
    updatedAt: timestamp,
  }),
}
export const tables = ['tickets', 'members', 'teams', 'workflows', 'knowledge_answers'] as const
export const kinds = [...tables, 'messages', 'rooms', 'projects', 'topics', 'sources', 'chunks'] as const
export type Kind = (typeof kinds)[number]
const dot = z.strictObject({ author: z.uuid(), n: z.int().positive(), value: z.unknown() })
const wire = z.strictObject({
  id: ref,
  kind: z.enum(kinds),
  clock: z.record(z.uuid(), z.int().positive()),
  deleted: z.boolean(),
  fields: z.record(z.string(), z.array(dot).nonempty().max(128)),
})
export type Document = z.infer<typeof wire>
type Dot = z.infer<typeof dot>
export type Row = Record<string, unknown>

// Version vectors are per record. A dot remains live until an edit of its field has seen it.
// Keep concurrent alternatives, including edits concurrent with a deletion, for explicit recovery.
function union(a: Dot[], b: Dot[], left: Document, right: Document) {
  const live = new Map<string, Dot>()
  function add(entries: Dot[], other: Dot[], clock: Document['clock']) {
    for (const d of entries) {
      const match = other.find((x) => x.author === d.author && x.n === d.n)
      if (match && !isDeepStrictEqual(d.value, match.value)) throw Error('Conflicting replica identity')
      if (match || d.n > (clock[d.author] ?? 0)) live.set(d.author, d)
    }
  }
  add(a, b, right.clock)
  add(b, a, left.clock)
  return [...live.values()].sort((x, y) => (x.author < y.author ? -1 : 1))
}

export function merge(left: Document, right: Document): Document {
  const clock = { ...left.clock }
  for (const [author, n] of Object.entries(right.clock)) clock[author] = Math.max(clock[author] ?? 0, n)
  const fields: Document['fields'] = {}
  for (const key of new Set([...Object.keys(left.fields), ...Object.keys(right.fields)])) {
    const dots = union(left.fields[key] ?? [], right.fields[key] ?? [], left, right)
    if (dots.length) fields[key] = dots
  }
  return { ...left, deleted: left.deleted || right.deleted, clock, fields }
}

function visibleComments(dots: Dot[]) {
  const comments = new Map<string, TicketComment>()
  for (const { value } of dots) {
    if (value === null) continue
    for (const comment of value as TicketComment[]) {
      if (!comments.has(comment.id)) comments.set(comment.id, comment)
    }
  }
  // Keep the full alternatives in the document while respecting the TicketComments limit.
  return [...comments.values()]
    .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .slice(0, 100)
}

export function visible(doc: Document): Row {
  const row: Row = {}
  for (const [key, dots] of Object.entries(doc.fields)) {
    if (doc.kind === 'tickets' && key === 'comments' && dots.length > 1 && !doc.deleted) {
      if (dots.some((d) => d.value !== null)) row.comments = visibleComments(dots)
      continue
    }
    const chosen = key === 'updatedAt' ? Math.max(...dots.map((d) => Number(d.value))) : dots[0]!.value
    if (chosen !== null || key === 'author' || key === 'assigneeId' || key === 'leadId') row[key] = chosen
  }
  return row
}

export function decode(input: unknown): Document {
  const doc = wire.parse(input)
  if (['topics', 'sources', 'knowledge_answers'].includes(doc.kind)) KnowledgeTopic.shape.id.parse(doc.id)
  if (doc.kind === 'chunks' && !/^[a-z0-9]{8,32}:[0-9]{1,3}$/.test(doc.id)) throw Error('Invalid chunk')
  if (doc.kind === 'projects') z.uuid().parse(doc.id)
  if (!Object.keys(doc.clock).length || Object.keys(doc.clock).length > 128) throw Error('Invalid author count')
  if (doc.deleted && (doc.kind === 'messages' || doc.kind === 'rooms')) throw Error('Cannot delete channel history')
  const schema = schemas[doc.kind]
  for (const [field, dots] of Object.entries(doc.fields)) {
    if (!Object.hasOwn(schema.shape, field)) throw Error('Unknown shared field')
    const rule: z.ZodType = Reflect.get(schema.shape, field)
    const authors = new Set<string>()
    for (const d of dots) {
      if (authors.has(d.author) || d.n > (doc.clock[d.author] ?? 0) || d.value === undefined)
        throw Error('Invalid revision')
      authors.add(d.author)
      rule.parse(d.value === null && rule.safeParse(undefined).success ? undefined : d.value)
    }
    dots.sort((x, y) => (x.author < y.author ? -1 : 1))
  }
  if (!doc.deleted) schema.parse(visible(doc))
  return doc
}

export function project(kind: Kind, row: Row): Row {
  if (kind === 'workflows') {
    const { chatRule, followUps, name, nodes, edges, scope, ownerId, process, updatedAt } = row
    return {
      graph: {
        name,
        nodes,
        edges,
        ...(chatRule !== undefined ? { chatRule } : {}),
        ...(followUps !== undefined ? { followUps } : {}),
      },
      scope,
      ownerId,
      process,
      updatedAt,
    }
  }
  return Object.fromEntries(
    Object.keys(schemas[kind].shape)
      .filter((k) => row[k] !== undefined)
      .map((k) => [k, row[k]]),
  )
}

export function edit(
  author: string,
  kind: Kind,
  id: string,
  before: Document | undefined,
  row: Row | undefined,
): Document {
  const n = (before?.clock[author] ?? 0) + 1
  const clock = { ...before?.clock, [author]: n }
  if (!row) return { kind, id, clock, deleted: true, fields: {} }
  if (before?.deleted) throw Error('Cannot reuse a deleted record')
  const old = before ? visible(before) : {}
  const next = project(kind, row)
  const fields = { ...before?.fields }
  for (const key of new Set([...Object.keys(old), ...Object.keys(next)])) {
    if (!isDeepStrictEqual(old[key], next[key])) fields[key] = [{ author, n, value: next[key] ?? null }]
  }
  if (before && isDeepStrictEqual(before.fields, fields)) return before
  return decode({ kind, id, clock, fields, deleted: false })
}
