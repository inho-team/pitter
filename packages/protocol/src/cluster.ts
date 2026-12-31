import * as z from 'zod'

export const ClusterId = z
  .string()
  .min(1)
  .max(128)
  .refine((value) => value === value.trim())
const tags = z.array(ClusterId).max(128)
const slots = z.strictObject({ used: z.int().nonnegative(), limit: z.int().nonnegative() })

// Counts exclude reservations held by this coordinator. A desktop explicitly
// reports null for battery. Missing measurements never imply spare capacity.
export const ClusterReport = z.strictObject({
  tags,
  ai: slots,
  build: slots,
  device: slots,
  ramGB: z.number().nonnegative(),
  diskGB: z.number().nonnegative(),
  sleeping: z.boolean(),
  battery: z.number().min(0).max(100).nullable(),
})
export type ClusterReport = z.infer<typeof ClusterReport>

export const ClusterRequest = z.strictObject({
  id: ClusterId,
  host: ClusterId,
  placement: z.enum(['pinned', 'portable']),
  requires: tags,
  kind: z.enum(['ai', 'build', 'render', 'device']),
})
export type ClusterRequest = z.infer<typeof ClusterRequest>

export const ClusterMove = z.strictObject({ id: ClusterId, to: ClusterId })
export type ClusterMove = z.infer<typeof ClusterMove>

export const ClusterWaitReason = z.enum(['offline', 'missing', 'capability', 'power', 'disk', 'memory', 'full'])
export type ClusterWaitReason = z.infer<typeof ClusterWaitReason>

export const ClusterSummary = z.strictObject({
  hosts: z.array(
    z.discriminatedUnion('state', [
      z.strictObject({ id: ClusterId, state: z.enum(['offline', 'missing']) }),
      z.strictObject({ id: ClusterId, state: z.literal('online'), ai: slots, build: slots, device: slots }),
    ]),
  ),
  waiting: z.array(ClusterRequest.extend({ reason: ClusterWaitReason, destinations: z.array(ClusterId) })),
})
export type ClusterSummary = z.infer<typeof ClusterSummary>
