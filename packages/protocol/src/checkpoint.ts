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
export type CheckpointEntry = {
  id: string
  at: number
  label: 'manual' | 'turn' | 'undo'
  baseOid: string
  sessionId?: string
  turnId?: string
}
export type CheckpointFile = {
  path: string
  oldPath?: string
  kind: 'added' | 'deleted' | 'modified' | 'renamed'
  added: number | null
  removed: number | null
  committed: boolean
}
export type CheckpointResult = {
  checkpointDrift?: number
  selected?: string
  entries: CheckpointEntry[]
  files: CheckpointFile[]
  token: string
  commits: number
  error?: 'busy' | 'conflict' | 'missing' | 'changed' | 'limit' | 'unsupported' | 'failed'
}
