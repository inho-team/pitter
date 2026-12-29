import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { access, constants } from 'node:fs/promises'
import { delimiter, isAbsolute, join } from 'node:path'
import { createInterface } from 'node:readline'
import * as z from 'zod'
import type { AgentItem } from '@pitter/protocol'
import type { LocalProvider, ProviderTurn } from './local-provider.js'

const failure = () => new Error('Could not continue the conversation. Check the last reply before trying again.')

const profiles = {
  gemini: {
    command: 'gemini',
    args: ['--acp', '--approval-mode', 'default'],
    agent: z.object({ name: z.literal('gemini-cli') }),
    allow: 'proceed_once',
    deny: 'cancel',
  },
  antigravity: {
    command: 'agy',
    args: ['acp'],
    agent: z.object({ name: z.literal('Antigravity ACP Server'), version: z.literal('1.6.4') }),
    allow: 'allow',
    deny: 'deny',
  },
} as const
type Provider = keyof typeof profiles

async function executable(provider: Provider) {
  const { command } = profiles[provider]
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(dir)) continue
    const path = join(dir, process.platform === 'win32' ? command + '.exe' : command)
    try {
      await access(path, constants.X_OK)
      return path
    } catch {
      continue
    }
  }
}

const id = z.union([z.string(), z.int()])
const frame = z.object({
  jsonrpc: z.literal('2.0'),
  id: id.optional(),
  method: z.string().optional(),
  params: z.unknown().optional(),
  result: z.unknown().optional(),
  error: z.unknown().optional(),
})
const text = z.object({ type: z.literal('text'), text: z.string() })
const detail = z.discriminatedUnion('type', [
  z.object({ type: z.literal('content'), content: text }),
  z.object({ type: z.literal('diff'), path: z.string(), oldText: z.string().nullish(), newText: z.string() }),
])
const tool = z.object({
  toolCallId: z.string().min(1),
  title: z.string().optional(),
  status: z.enum(['pending', 'in_progress', 'completed', 'failed']).optional(),
  content: z.array(detail).optional(),
})
function describe(call: z.infer<typeof tool>) {
  return call.content
    ?.map((part) => (part.type === 'content' ? part.content.text : [part.path, part.oldText, part.newText].join('\n')))
    .join('\n')
}

const permission = z.object({
  toolCall: tool.extend({ title: z.string().min(1) }),
  options: z.array(z.object({ kind: z.string(), optionId: z.string(), name: z.string().min(1) })),
})
async function decision(provider: Provider, turn: ProviderTurn, turnId: string, params: unknown) {
  const { toolCall, options } = permission.parse(params)
  const once = options.filter(
    (o) =>
      (o.kind === 'allow_once' && o.optionId === profiles[provider].allow) ||
      (o.kind === 'reject_once' && o.optionId === profiles[provider].deny),
  )
  const cancelled = { outcome: { outcome: 'cancelled' } }
  if (once.length !== 2 || new Set(options.map((o) => o.optionId)).size !== options.length) return cancelled
  const optionId = await turn.approve({
    turnId,
    id: randomUUID(),
    revision: 1,
    kind: 'approval',
    approval: {
      title: toolCall.title,
      detail: describe(toolCall),
      state: 'pending',
      options: once.map((o) => ({ id: o.optionId, label: o.name, intent: o.kind })),
    },
  })
  if (!once.some((o) => o.optionId === optionId)) return cancelled
  return { outcome: { outcome: 'selected', optionId } }
}

function updates(turn: ProviderTurn, turnId: string) {
  let bubble: AgentItem | undefined
  const calls = new Map<string, AgentItem>()
  function updateTool(data: unknown) {
    const call = tool.parse(data)
    const previous = calls.get(call.toolCallId)
    const name = call.title ?? previous?.tool?.name
    if (!name) throw failure()
    const state = call.status === 'completed' || call.status === 'failed' ? call.status : 'running'
    const item: AgentItem = {
      id: previous?.id ?? randomUUID(),
      turnId,
      kind: 'tool',
      revision: (previous?.revision ?? 0) + 1,
      tool: {
        name,
        input: previous?.tool?.input ?? (state === 'running' ? (describe(call) ?? '') : ''),
        state,
        output: state === 'running' ? undefined : describe(call),
      },
    }
    calls.set(call.toolCallId, item)
    turn.item(item)
  }
  return (data: unknown) => {
    const { sessionUpdate, content } = z
      .object({ sessionUpdate: z.string(), content: z.unknown().optional() })
      .parse(data)
    if (sessionUpdate === 'agent_message_chunk' || sessionUpdate === 'agent_thought_chunk') {
      const kind = sessionUpdate === 'agent_message_chunk' ? 'assistant' : 'reasoning'
      if (bubble?.kind !== kind) bubble = { id: randomUUID(), turnId, kind, revision: 0, text: '' }
      bubble = { ...bubble, revision: bubble.revision + 1, text: bubble.text + text.parse(content).text }
      turn.item(bubble)
    } else if (sessionUpdate === 'tool_call' || sessionUpdate === 'tool_call_update') {
      bubble = undefined
      updateTool(data)
    }
  }
}

const init = z.object({
  protocolVersion: z.literal(1),
  agentInfo: z.unknown(),
  agentCapabilities: z.object({ loadSession: z.literal(true) }),
})
const mode = z.object({ currentModeId: z.literal('default') })
const options = z
  .array(z.object({ id: z.string(), currentValue: z.unknown() }))
  .refine((entries) => entries.every((entry) => entry.id !== 'mode' || entry.currentValue === 'default'))
const opened = z.object({ sessionId: z.uuid().optional(), modes: mode, configOptions: options.optional() })
function checkMode(update: unknown) {
  const { sessionUpdate } = z.object({ sessionUpdate: z.string() }).parse(update)
  if (sessionUpdate === 'current_mode_update') mode.parse(update)
  if (sessionUpdate === 'config_option_update') z.object({ configOptions: options }).parse(update)
}
const completed = z.object({
  stopReason: z.literal('end_turn'),
  usage: z.object({ inputTokens: z.int().nonnegative(), outputTokens: z.int().nonnegative() }).nullish(),
  _meta: z
    .object({
      quota: z
        .object({
          token_count: z.object({ input_tokens: z.int().nonnegative(), output_tokens: z.int().nonnegative() }),
        })
        .optional(),
    })
    .optional(),
})

async function run(provider: Provider, turn: ProviderTurn) {
  const profile = profiles[provider]
  if (provider === 'antigravity' && turn.effort !== undefined) throw failure()
  const path = await executable(provider)
  if (!path || turn.signal.aborted || (turn.providerId !== undefined && !z.uuid().safeParse(turn.providerId).success))
    throw failure()
  const child = spawn(path, profile.args, {
    cwd: turn.cwd,
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
  })
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
  const reader = lines[Symbol.asyncIterator]()
  const turnId = randomUUID()
  const update = updates(turn, turnId)
  const stopped = Promise.withResolvers<never>()
  let closed = false
  const fail = () => stopped.reject(failure())
  child.on('error', fail)
  child.stdin.on('error', fail)
  lines.on('error', fail)
  child.on('close', () => {
    closed = true
    fail()
  })
  turn.signal.addEventListener('abort', fail, { once: true })
  const timer = setTimeout(fail, 60_000)
  const answered = new Set<string | number>()
  let seq = 0
  let sessionId = turn.providerId
  let observedId: string | undefined
  let active = false
  function send(message: object) {
    if (turn.signal.aborted || child.stdin.destroyed || child.stdin.writableEnded) throw failure()
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
  }
  async function request(method: string, params: object) {
    const id = ++seq
    send({ id, method, params })
    while (true) {
      const line = await reader.next()
      if (line.done) throw failure()
      const msg = frame.parse(JSON.parse(line.value))
      if (!msg.method) {
        if (msg.id !== id || msg.error !== undefined || msg.result == null) throw failure()
        return msg.result
      }
      if (msg.method === 'session/update' && msg.id === undefined) {
        const event = z.object({ sessionId: z.uuid(), update: z.unknown() }).parse(msg.params)
        observedId ??= event.sessionId
        if (event.sessionId !== observedId || (sessionId && event.sessionId !== sessionId)) throw failure()
        checkMode(event.update)
        if (active) update(event.update)
      } else if (msg.method === 'session/request_permission' && msg.id !== undefined && active) {
        if (z.object({ sessionId: z.uuid() }).parse(msg.params).sessionId !== sessionId) throw failure()
        if (answered.has(msg.id)) throw failure()
        answered.add(msg.id)
        const result = await decision(provider, turn, turnId, msg.params)
        send({ id: msg.id, result })
      } else if (msg.id !== undefined) throw failure()
    }
  }
  async function chat() {
    const info = init.parse(await request('initialize', { protocolVersion: 1, clientCapabilities: {} }))
    profile.agent.parse(info.agentInfo)
    const params = { cwd: turn.cwd, mcpServers: [], sessionId }
    const response = opened.parse(await request(sessionId ? 'session/load' : 'session/new', params))
    // Gemini can acknowledge session/load without echoing the UUID. Antigravity echoes it.
    if (provider === 'antigravity' && !response.sessionId) throw failure()
    if (sessionId && response.sessionId && response.sessionId !== sessionId) throw failure()
    sessionId ??= response.sessionId
    if (!sessionId || (observedId && observedId !== sessionId)) throw failure()
    turn.connected(sessionId)
    // Let replay notifications drain before accepting updates for this prompt.
    await request('session/set_mode', { sessionId, modeId: 'default' })
    if (turn.model) await request('session/set_model', { sessionId, modelId: turn.model })
    clearTimeout(timer)
    const prompt = [
      { type: 'text', text: turn.text },
      ...turn.files.map((file) => ({ type: 'resource_link', name: file.name, uri: 'file://' + file.path })),
    ]
    turn.started(turnId)
    active = true
    const result = completed.parse(await request('session/prompt', { sessionId, prompt }))
    const counts = result._meta?.quota?.token_count
    if (result.usage) turn.usage({ input: result.usage.inputTokens, output: result.usage.outputTokens })
    else if (counts) turn.usage({ input: counts.input_tokens, output: counts.output_tokens })
  }
  try {
    await Promise.race([chat(), stopped.promise])
  } catch {
    throw failure()
  } finally {
    clearTimeout(timer)
    turn.signal.removeEventListener('abort', fail)
    lines.close()
    if (!closed) {
      // Give the CLI time to cancel a running tool and flush the conversation before terminating it.
      await new Promise<void>((resolve) => {
        const timeout = setTimeout(() => {
          child.kill()
          resolve()
        }, 1500)
        child.once('close', () => {
          clearTimeout(timeout)
          resolve()
        })
        const cancel =
          active && turn.signal.aborted
            ? JSON.stringify({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId } }) + '\n'
            : ''
        child.stdin.end(cancel)
      })
    }
  }
}

function acpProvider(id: Provider): LocalProvider {
  return { id, available: async () => !!(await executable(id)), run: (turn) => run(id, turn) }
}

export function geminiProvider(): LocalProvider {
  return acpProvider('gemini')
}

export function antigravityProvider(): LocalProvider {
  return acpProvider('antigravity')
}
