import * as z from 'zod'

const episode = z.string().trim().min(1).max(1024)
const base = { episode, revision: z.string().min(1).max(128) }
const index = z.number().int().nonnegative()
const value = z.string().trim().min(1).max(16384)
export const StudioEdit = z.discriminatedUnion('target', [
  z.object({ target: z.literal('line'), index, field: z.enum(['narration', 'gain_db']), value }).strict(),
  z
    .object({
      target: z.literal('scene'),
      index,
      field: z.enum(['heading', 'background', 'camera_path', 'text', 'order']),
      value,
    })
    .strict(),
])
export type StudioEdit = z.infer<typeof StudioEdit>
export const StudioRequest = z.discriminatedUnion('action', [
  z.object({ action: z.literal('recent') }).strict(),
  z.object({ action: z.literal('move'), ...base, from: index, to: index }).strict(),
  z
    .object({
      action: z.literal('cursor'),
      ...base,
      actor: z.string().trim().min(1).max(80),
      at: z.number().nonnegative(),
      edit: StudioEdit.optional(),
    })
    .strict(),
  z.object({ action: z.literal('open'), episode }).strict(),
  z.object({ action: z.literal('poll'), episode, since: index.optional() }).strict(),
  z
    .object({
      action: z.literal('preview'),
      ...base,
      at: z.number().nonnegative(),
      proposal: z.string().uuid().optional(),
      draftId: z.string().uuid().optional(),
    })
    .strict(),
  z
    .object({ action: z.literal('propose'), ...base, actor: z.string().trim().min(1).max(80), edit: StudioEdit })
    .strict(),
  z.object({ action: z.literal('edit'), ...base, edit: StudioEdit }).strict(),
  z.object({ action: z.literal('review'), ...base, id: z.string(), accept: z.boolean() }).strict(),
  z.object({ action: z.literal('undo'), ...base, lockId: z.string().uuid().optional() }).strict(),
  z
    .object({
      action: z.literal('history'),
      ...base,
      operation: z.enum(['lock', 'release', 'checkpoint', 'restore', 'redo']),
      lockId: z.string().uuid().optional(),
      name: z.string().trim().min(1).max(80).optional(),
    })
    .strict(),
])
export type StudioRequest = z.infer<typeof StudioRequest>
const span = { start: z.number(), end: z.number() }
export const StudioTimeline = z.object({
  totalSecs: z.number().positive(),
  fps: z.number().positive(),
  draft: z.boolean().default(false),
  lines: z.array(
    z.object({
      ...span,
      id: z.string(),
      gainDb: z.number().optional(),
      peaks: z.array(z.number().min(0).max(255)).max(128).optional(),
    }),
  ),
  scenes: z.array(z.object({ ...span, kind: z.string() })),
})
const proposal = z.object({ id: z.string(), actor: z.string(), edit: StudioEdit })
export const StudioProject = StudioTimeline.extend({
  episode,
  revision: base.revision,
  seq: index,
  canUndo: z.boolean(),
  canRedo: z.boolean().optional(),
  lines: z.array(StudioTimeline.shape.lines.element.extend({ narration: z.string() })),
  scenes: z.array(
    StudioTimeline.shape.scenes.element.extend({
      heading: z.string().optional(),
      background: z.string().optional(),
      camera_path: z.string().optional(),
      text: z.string().optional(),
      assets: z.array(z.string()).optional(),
    }),
  ),
  cursors: z
    .array(
      z.object({
        actor: z.string(),
        at: z.number(),
        updatedAt: z.number(),
        edit: StudioEdit.optional(),
        draftId: z.string().uuid().optional(),
        proposalId: z.string().uuid().optional(),
      }),
    )
    .optional(),
  pending: z.array(proposal),
  history: z.array(proposal.extend({ status: z.enum(['accepted', 'rejected', 'edited', 'undone']), time: z.number() })),
})
export type StudioProject = z.infer<typeof StudioProject>
export const StudioResult = z.object({
  recent: z.array(episode).optional(),
  lockId: z.string().uuid().optional(),
  project: StudioProject.optional(),
  image: z.string().optional(),
})
export type StudioResult = z.infer<typeof StudioResult>
