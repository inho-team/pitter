import { z } from 'zod'
export const CheckpointRequest = z.object({
  worktree: z.string().min(1),
  mode: z.enum(['files', 'conversation']).optional(),
  action: z.enum(['list', 'create', 'preview', 'restore']),
  sessionId: z.string().max(1024).optional(),
  turnId: z.string().max(4096).optional(),
  id: z.string().max(128).optional(),
  token: z.string().max(128).optional(),
})
export type CheckpointRequest = z.infer<typeof CheckpointRequest>
export const CheckpointEntry = z.object({
  id: z.string(),
  at: z.number(),
  /** A kind this client does not know is still a checkpoint that can be previewed. */
  label: z.enum(['manual', 'turn', 'undo']).catch('manual'),
  baseOid: z.string(),
  sessionId: z.string().optional(),
  turnId: z.string().optional(),
})
export type CheckpointEntry = z.infer<typeof CheckpointEntry>
export const CheckpointFile = z.object({
  path: z.string(),
  oldPath: z.string().optional(),
  kind: z.enum(['added', 'deleted', 'modified', 'renamed']),
  added: z.number().nullable(),
  removed: z.number().nullable(),
  committed: z.boolean(),
})
export type CheckpointFile = z.infer<typeof CheckpointFile>
export const CheckpointResult = z.object({
  checkpointDrift: z.number().optional(),
  selected: z.string().optional(),
  /** One unreadable entry does not hide the others. */
  entries: z
    .array(z.unknown())
    .transform((list) => list.flatMap((entry) => CheckpointEntry.safeParse(entry).data ?? [])),
  /** Checked as a whole, because a preview that leaves a file out would mislead. */
  files: z.array(CheckpointFile),
  token: z.string(),
  commits: z.number(),
  /** An unknown reason is still a failure. */
  error: z
    .enum(['busy', 'conflict', 'missing', 'changed', 'limit', 'unsupported', 'failed'])
    .optional()
    .catch('failed'),
})
export type CheckpointResult = z.infer<typeof CheckpointResult>
