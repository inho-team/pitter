import * as z from 'zod'

const singleLine = /^[^\p{Cc}\u2028-\u202e\u2066-\u2069]+$/u
const directory = z.string().max(4096).regex(singleLine)

export const TerminalForeground = z.object({
  pid: z.number().int().positive(),
  name: z.string().max(256).regex(singleLine),
  argv: z.array(z.string()),
  cwd: directory.nullable().catch(null),
})
export type TerminalForeground = z.infer<typeof TerminalForeground>

export const terminalForegroundFields = {
  foreground: TerminalForeground.nullable().optional().catch(undefined),
  lastCwd: directory.optional().catch(undefined),
}

export const TerminalForegroundEvent = z.object({
  v: z.literal(1),
  type: z.literal('terminal.foreground'),
  hostId: z.string(),
  terminalId: z.string(),
  ...terminalForegroundFields,
  foreground: TerminalForeground.nullable(),
})
export type TerminalForegroundEvent = z.infer<typeof TerminalForegroundEvent>

const publicFlags = new Set([
  '-c',
  '-i',
  '-ic',
  '-l',
  '-lc',
  '-il',
  '-li',
  '--login',
  '--interactive',
  '--command',
  '-command',
  '-noprofile',
  '-nologo',
  '-noexit',
  '-noninteractive',
  '--version',
  '--help',
])

export function sanitizeArgv(argv: string[]): string[] {
  if (!argv.length) return []
  const program = argv[0]!.split(/[\\/]/).at(-1) ?? ''
  return [
    /^[a-zA-Z0-9_.+-]{1,100}$/.test(program) ? program : '…',
    ...argv.slice(1, 64).map((arg) => (publicFlags.has(arg.toLowerCase()) ? arg : '…')),
  ]
}
