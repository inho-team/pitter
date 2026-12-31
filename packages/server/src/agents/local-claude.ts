import { providerPrompt } from './local-visual-guide.js'
import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { z } from 'zod'
import { ownProcess, providerEnvironment, type LocalProvider, type ProviderTurn } from './local-provider.js'
import { ClaudeStream } from './local-claude-stream.js'

// --help does not describe the stdio permission handshake. Qualify each version
// with a denied write and a resume before allowing it to receive a prompt.
const version = '2.1.358'
const execute = promisify(execFile)
const tools = ['Read', 'Glob', 'Grep', 'Write', 'Edit']
const ready = z.object({
  type: z.literal('control_response'),
  response: z.object({
    request_id: z.literal('init'),
    subtype: z.literal('success'),
    response: z.object({
      claude_code_version: z.literal(version),
      current_permission_mode: z.literal('default'),
      models: z.unknown().optional(),
    }),
  }),
})

const initialize = { type: 'control_request', request_id: 'init', request: { subtype: 'initialize' } }
const modelId = z
  .string()
  .max(256)
  .regex(/^[\w][\w.\-:[\]]*$/)
const effortLevel = z.enum(['low', 'medium', 'high', 'xhigh', 'max'])
const catalog = z.array(
  z.object({
    value: modelId,
    displayName: z.string().min(1),
    supportsEffort: z.boolean().optional(),
    supportedEffortLevels: z.array(z.string()).optional(),
  }),
)
const baseOptions = [
  '--print',
  '--verbose',
  '--input-format',
  'stream-json',
  '--output-format',
  'stream-json',
  '--include-partial-messages',
  '--restricted',
  '--strict-mcp-config',
  '--disable-slash-commands',
  '--permission-mode',
  'manual',
  '--permission-prompts',
  'host',
  '--permission-prompt-tool',
  'stdio',
  '--settings',
  JSON.stringify({ permissions: { ask: ['Write', 'Edit'] } }),
  '--tools',
  [...tools, 'AskUserQuestion'].join(','),
]

function options(turn: ProviderTurn, id: string) {
  const args = [...baseOptions, turn.providerId === undefined ? '--session-id' : '--resume', id]
  if (turn.mcpServers?.length) {
    const mcpServers = Object.fromEntries(turn.mcpServers.map(({ name, url }) => [name, { type: 'http', url }]))
    args.push('--mcp-config', JSON.stringify({ mcpServers }))
  }
  if (turn.model) args.push('--model', modelId.parse(turn.model))
  if (turn.effort) args.push('--effort', effortLevel.parse(turn.effort))
  // The owner creates a private directory containing only this turn's files.
  if (turn.files[0]) args.push('--add-dir', dirname(turn.files[0].path))
  if (turn.visualDir) args.push('--add-dir', turn.visualDir)
  return args
}

function prompt(turn: ProviderTurn, session_id: string, uuid: string) {
  const content = turn.files.map(({ name, path }) => ({
    type: 'text',
    text: 'Attached file: ' + JSON.stringify({ name, path }),
  }))
  if (turn.text) content.push({ type: 'text', text: providerPrompt(turn) })
  return { type: 'user', uuid, session_id, parent_tool_use_id: null, message: { role: 'user', content } }
}

async function run(command: string, prefix: readonly string[], turn: ProviderTurn) {
  turn.signal.throwIfAborted()
  const id = z.uuid().parse(turn.providerId ?? randomUUID())
  const uuid = randomUUID()
  const child = spawn(command, [...prefix, ...options(turn, id)], {
    cwd: turn.cwd,
    env: providerEnvironment(turn),
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
  })
  const closed = new Promise<number | null>((resolve) => child.once('close', resolve))
  ownProcess(turn, child)
  const lines = createInterface({ input: child.stdout })
  const stop = () => {
    if (child.exitCode === null && child.signalCode === null && !child.killed) child.kill('SIGTERM')
  }
  child.on('error', () => lines.close())
  child.stdin.on('error', stop)
  turn.signal.addEventListener('abort', stop, { once: true })
  const send = (value: unknown) => {
    turn.signal.throwIfAborted()
    child.stdin.write(JSON.stringify(value) + '\n')
  }
  const stream = new ClaudeStream(turn, id, tools)
  let sent = false
  const timeout = setTimeout(stop, 30_000)
  try {
    send(initialize)
    for await (const line of lines) {
      turn.signal.throwIfAborted()
      const frame: unknown = JSON.parse(line)
      if (!sent) {
        ready.parse(frame)
        clearTimeout(timeout)
        turn.connected(id)
        turn.started(uuid)
        send(prompt(turn, id, uuid))
        sent = true
        continue
      }
      if (stream.done) continue
      const response = stream.receive(frame)
      if (response) {
        const reply = await Promise.race([response, closed])
        if (!reply) throw new Error('Claude disconnected.')
        send(reply)
      }
      if (stream.done) {
        child.stdin.end()
      }
    }
    if (!stream.done || (await closed) !== 0) throw new Error('Claude did not complete the turn.')
  } catch (error) {
    if (turn.signal.aborted) throw new DOMException('Cancelled', 'AbortError')
    throw error
  } finally {
    clearTimeout(timeout)
    turn.signal.removeEventListener('abort', stop)
    stop()
    await closed
  }
}

export function claudeProvider(command = 'claude', prefix: readonly string[] = []): LocalProvider {
  return {
    id: 'claude',
    async available(profile) {
      const opts = () => ({ env: providerEnvironment(undefined, profile), timeout: 5000, windowsHide: true })
      try {
        const result = await execute(command, [...prefix, '--version'], opts())
        if (result.stdout.trim() !== version + ' (Claude Code)') return false
        const auth = await execute(command, [...prefix, 'auth', 'status', '--json'], opts())
        return JSON.parse(auth.stdout)?.loggedIn === true
      } catch {
        return false
      }
    },
    async models(profile) {
      try {
        if (!(await this.available(profile))) return []
        const result = execute(command, [...prefix, ...baseOptions, '--no-session-persistence'], {
          cwd: homedir(),
          env: providerEnvironment(undefined, profile),
          windowsHide: true,
          timeout: 15000,
        })
        result.child.stdin?.on('error', () => result.child.stdin?.destroy()).end(JSON.stringify(initialize) + '\n')
        const { models } = ready.parse(JSON.parse((await result).stdout)).response.response
        return catalog
          .parse(models)
          .map(({ value: id, displayName: label, supportsEffort, supportedEffortLevels }) => ({
            id,
            label,
            isDefault: id === 'default',
            efforts: supportsEffort
              ? (supportedEffortLevels ?? [])
                  .filter((value) => effortLevel.safeParse(value).success)
                  .map((value) => ({ value, label: value }))
              : [],
          }))
      } catch {
        return []
      }
    },
    run: (turn) => run(command, prefix, turn),
  }
}
