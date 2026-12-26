import * as z from 'zod'

// Keep executable names, subcommands and argument count fixed at every trust boundary.
const Id = z
  .string()
  .max(200)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/)
export const ResumeArgv = z.union([
  z.tuple([z.literal('claude'), z.literal('--resume'), Id]),
  z.tuple([z.literal('codex'), z.literal('resume'), Id]),
])
export type ResumeArgv = z.infer<typeof ResumeArgv>

export function resumeArgv(agent: string, id: string) {
  return ResumeArgv.safeParse([agent, agent === 'claude' ? '--resume' : 'resume', id]).data
}
