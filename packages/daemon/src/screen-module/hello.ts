import * as z from 'zod'
export const Hello = z.object({
  type: z.literal('hello'),
  privacy: z.boolean().optional(),
  masked: z.int().nonnegative().optional(),
  secure: z.boolean().optional(),
  v: z.literal(1),
  screen: z.boolean(),
  input: z.boolean(),
  width: z.number().int().min(0),
  height: z.number().int().min(0),
})
export type Hello = z.infer<typeof Hello>
