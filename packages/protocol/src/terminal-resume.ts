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

// A new session (including a fork) must report its own identity before it can be resumed.
export const AgentProgram = z
  .strictObject({
    agent: z.enum(['claude', 'codex', 'antigravity']),
    model: z
      .string()
      .max(256)
      .regex(/^[\w][\w.\-:[\]]*$/)
      .optional(),
    effort: z.enum(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']).optional(),
  })
  .refine(
    ({ agent, model, effort }) =>
      !effort ||
      (!!model && (agent === 'claude' ? !['none', 'minimal'].includes(effort) : agent === 'codex' && effort !== 'max')),
  )
export const TerminalCommand = z.union([
  ResumeArgv,
  z.tuple([z.literal('claude'), z.literal('--resume'), Id, z.literal('--fork-session')]),
  z.tuple([z.literal('codex'), z.literal('fork'), Id]),
  z.tuple([z.enum(['claude', 'codex', 'agy'])]),
  AgentProgram,
])
export type TerminalCommand = z.infer<typeof TerminalCommand>
