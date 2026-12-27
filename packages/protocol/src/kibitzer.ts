import * as z from 'zod'
import { ENGINES } from './team.js'

const line = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u)
    .trim()
    .min(1)
const target = line(1024)
const add = z.strictObject({
  op: z.literal('add'),
  scope: z.enum(['worktree', 'repo', 'bot', 'member']),
  target,
  when: line(240),
  text: line(240),
  evidence: line(240),
  cue: line(240).optional(),
  pitfall: line(110).optional(),
  strategy: line(110).optional(),
})
export type Lesson = Omit<z.infer<typeof add>, 'op'> & {
  id: string
  createdAt: number
  hits: number
  lastHitAt?: number
}
export const KibitzerRequest = z.discriminatedUnion('op', [
  add,
  z.strictObject({ op: z.enum(['list', 'status', 'disable']) }),
  z.strictObject({ op: z.enum(['show', 'remove']), id: z.uuid() }),
  z.strictObject({ op: z.literal('enable'), engine: z.enum(ENGINES), dailyTokens: z.int().positive().max(1000000) }),
  z.strictObject({ op: z.enum(['exclude', 'include']), scope: z.enum(['member', 'task']), target }),
])
export type KibitzerRequest = z.infer<typeof KibitzerRequest>
