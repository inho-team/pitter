import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { dirname } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { z } from 'zod'
import type { LocalProvider, ProviderTurn } from './local-provider.js'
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
    response: z.object({ claude_code_version: z.literal(version), current_permission_mode: z.literal('default') }),
  }),
})

function options(turn: ProviderTurn, id: string) {
  const args = [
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
    tools.join(','),
    turn.providerId === undefined ? '--session-id' : '--resume',
    id,
  ]
  if (turn.model)
    args.push(
      '--model',
      z
        .string()
        .regex(/^[\w][\w.\-:[\]]*$/)
        .parse(turn.model),
    )
  if (turn.effort) args.push('--effort', z.enum(['low', 'medium', 'high', 'xhigh', 'max']).parse(turn.effort))
  // The owner creates a private directory containing only this turn's files.
  if (turn.files[0]) args.push('--add-dir', dirname(turn.files[0].path))
  return args
}

function prompt(turn: ProviderTurn, session_id: string, uuid: string) {
  const content = turn.files.map(({ name, path }) => ({
    type: 'text',
    text: 'Attached file: ' + JSON.stringify({ name, path }),
  }))
  if (turn.text) content.push({ type: 'text', text: turn.text })
  return { type: 'user', uuid, session_id, parent_tool_use_id: null, message: { role: 'user', content } }
}

async function run(command: string, turn: ProviderTurn) {
  turn.signal.throwIfAborted()
  const id = z.uuid().parse(turn.providerId ?? randomUUID())
  const uuid = randomUUID()
  const child = spawn(command, options(turn, id), {
    cwd: turn.cwd,
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
  })
  const closed = new Promise<number | null>((resolve) => child.once('close', resolve))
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
    send({ type: 'control_request', request_id: 'init', request: { subtype: 'initialize' } })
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

export function claudeProvider(command = 'claude'): LocalProvider {
  return {
    id: 'claude',
    async available() {
      const opts = { timeout: 5000, windowsHide: true }
      try {
        const result = await execute(command, ['--version'], opts)
        if (result.stdout.trim() !== version + ' (Claude Code)') return false
        const auth = await execute(command, ['auth', 'status', '--json'], opts)
        return JSON.parse(auth.stdout)?.loggedIn === true
      } catch {
        return false
      }
    },
    run: (turn) => run(command, turn),
  }
}
