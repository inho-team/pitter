import { ChannelAccess, channelAccessModes } from './channel.js'
import { ENGINES } from './engines.js'
import * as z from 'zod'

const name = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((v) => v === v.trim() && !/[\p{Cc}\p{Cf}]/u.test(v))
const id = name(256)
export const ProjectScope = z.strictObject({ hostId: id, projectId: id })
export type ProjectScope = z.infer<typeof ProjectScope>

// Omitted values inherit. This record is not an execution grant.
export const ProjectDefaults = z
  .strictObject({
    teamId: id.optional(),
    leadId: id.optional(),
    engine: z.enum(ENGINES).optional(),
    model: name(120).optional(),
    effort: name(50).optional(),
    access: ChannelAccess.optional(),
    language: z.enum(['en', 'ko']).optional(),
    instructions: z
      .string()
      .max(16000)
      .refine((v) => !v.includes('\0'))
      .optional(),
    worktreeId: id.optional(),
    limit: z.number().int().min(1).max(16).optional(),
  })
  .refine(({ engine, access }) => !engine || !access || channelAccessModes[engine].includes(access))
export type ProjectDefaults = z.infer<typeof ProjectDefaults>

export type ProjectCatalog = {
  projects: { id: string; name: string; folders: { id: string; name: string }[] }[]
  teams: { id: string; name: string; memberIds: string[] }[]
  bots: { id: string; name: string }[]
  canRegister: boolean
}

export type ProjectSettings = { defaults: ProjectDefaults; effective: ProjectDefaults }
