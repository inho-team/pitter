import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import * as z from 'zod'
import { SYSTEM_PROMPT, writePrompt, type DriverReply, type PersonaDriver, type Turn } from './driver.js'

const REPLY_MS = 180_000

/** Nothing that names this repository, the checked app or the calling process may be in here. */
const KEPT_ENV = [
  'HOME',
  'USER',
  'USERNAME',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'TEMP',
  'TMP',
  'TMPDIR',
  'LANG',
  'SystemRoot',
  'ComSpec',
  'PATHEXT',
  'CLAUDE_CONFIG_DIR',
]
export function modelEnv(from: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const kept = KEPT_ENV.flatMap((name) => (from[name] === undefined ? [] : [[name, from[name]]]))
  const path = (from.PATH ?? from.Path ?? '').split(delimiter).filter((folder) => !folder.includes('node_modules'))
  return { HOME: homedir(), ...Object.fromEntries(kept), PATH: path.join(delimiter) }
}

export const claudeArgs = (model: string, effort: string): string[] => [
  '-p',
  '--model',
  model,
  '--effort',
  effort,
  '--system-prompt',
  SYSTEM_PROMPT,
  '--tools',
  '',
  '--strict-mcp-config',
  '--disable-slash-commands',
  '--no-session-persistence',
  '--setting-sources',
  '',
  '--safe-mode',
  '--input-format',
  'stream-json',
  '--output-format',
  'stream-json',
  '--verbose',
]

const message = (text: string, picture: Buffer) => {
  const source = { type: 'base64', media_type: 'image/png', data: picture.toString('base64') }
  const content = [
    { type: 'image', source },
    { type: 'text', text },
  ]
  return `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`
}

const Init = z.object({
  type: z.literal('system'),
  subtype: z.literal('init'),
  tools: z.array(z.unknown()),
  mcp_servers: z.array(z.unknown()),
})
const Result = z.object({
  type: z.literal('result'),
  is_error: z.boolean(),
  result: z.string().optional(),
  total_cost_usd: z.number().optional(),
})

/** Reads the event stream of one call. Refuses an answer from a process that had tools. */
export function readReply(output: string): { text: string; costUsd: number | undefined } {
  const events: unknown[] = output
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line))
  const init = events.map((event) => Init.safeParse(event).data).find(Boolean)
  if (!init) throw new Error('The model process did not say which tools it has')
  if (init.tools.length || init.mcp_servers.length) throw new Error('The model process has tools, so it is not blind')
  const result = events.map((event) => Result.safeParse(event).data).findLast(Boolean)
  if (!result || result.is_error || !result.result) throw new Error(result?.result ?? 'The model gave no answer')
  return { text: result.result, costUsd: result.total_cost_usd }
}

/** Models like to wrap JSON in a code fence. */
export function parseJson(text: string): unknown {
  const reply = text.trim()
  const fenced = reply.startsWith('```') && reply.endsWith('```')
  try {
    return JSON.parse(fenced ? reply.slice(reply.indexOf('\n') + 1, -3) : reply)
  } catch {
    throw new Error(`Not one JSON object: ${text.slice(0, 2000)}`)
  }
}

type Launch = typeof spawn

function run(launch: Launch, args: string[], cwd: string, input: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = launch('claude', args, {
      cwd,
      env: modelEnv(process.env),
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: REPLY_MS,
      windowsHide: true,
    })
    const output: Buffer[] = []
    const errors: Buffer[] = []
    child.stdout.on('data', (part: Buffer) => output.push(part))
    child.stderr.on('data', (part: Buffer) => errors.push(part))
    child.on('error', (error) => reject(new Error(`Could not start claude: ${error.message}`)))
    child.on('close', (code) => {
      const text = Buffer.concat(output).toString()
      // A refused request also ends with an error code, but says why in its result event.
      if (code === 0 || text.includes('"type":"result"')) resolve(text)
      else reject(new Error(`claude ended with ${code}: ${Buffer.concat(errors).toString().slice(0, 500)}`))
    })
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
}

/** Uses the Claude Code sign-in of this computer. Each decision is a new process that remembers nothing. */
export function claudeDriver({ model = 'sonnet', effort = 'medium', launch = spawn as Launch } = {}): PersonaDriver {
  async function decide(turn: Turn): Promise<DriverReply> {
    const sent = writePrompt(turn)
    const cwd = await mkdtemp(join(tmpdir(), 'persona-'))
    try {
      const output = await run(launch, claudeArgs(model, effort), cwd, message(sent, turn.screen.picture))
      const { text, costUsd } = readReply(output)
      return { reply: parseJson(text), sent, ...(costUsd === undefined ? {} : { costUsd }) }
    } finally {
      await rm(cwd, { recursive: true, force: true })
    }
  }
  return { name: `claude ${model}, ${effort} effort`, decide }
}
