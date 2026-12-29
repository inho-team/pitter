import * as z from 'zod'

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,256}$/)
const name = z.string().trim().min(1).max(255)
export const DriveQuery = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('ls'),
    id,
    search: z.string().max(255).optional(),
    view: z.enum(['folder', 'shared', 'trash', 'drives']).optional(),
    page: z.string().max(4096).optional(),
  }),
  z.object({ action: z.literal('info'), id }),
  z.object({ action: z.literal('mkdir'), id, name }),
  z.object({ action: z.literal('rename'), id, name }),
  z.object({ action: z.literal('move'), id, to: id }),
  z.object({ action: z.literal('trash'), id }),
  z.object({ action: z.literal('restore'), id }),
  z.object({ action: z.literal('grant'), id, mode: z.enum(['read', 'upload', 'off']) }),
  z.object({ action: z.literal('roots') }),
  z.object({ action: z.literal('download'), id, pdf: z.boolean().optional() }),
  z.object({ action: z.literal('upload'), id, name, size: z.int().nonnegative() }),
  z.object({ action: z.literal('replace'), id, size: z.int().nonnegative() }),
])
export type DriveQuery = z.infer<typeof DriveQuery>
export type DriveItem = {
  id: string
  name: string
  mimeType: string
  version?: string
  modifiedTime?: string
  size?: string
  trashed?: boolean
  parents?: string[]
  shortcutDetails?: { targetId: string }
  capabilities?: {
    canAddChildren?: boolean
    canDownload?: boolean
    canEdit?: boolean
    canRename?: boolean
    canTrash?: boolean
    canUntrash?: boolean
  }
}
export type DrivePage = { files: DriveItem[]; nextPageToken?: string; mode?: 'read' | 'upload' }
export type DriveStatus = { connected: boolean; manage: boolean }
export const driveFolder = 'application/vnd.google-apps.folder'
