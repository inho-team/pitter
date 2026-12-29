import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { realpath } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { z } from 'zod'
import type { LocalProvider, ProviderTurn } from './local-provider.js'
import { CodexItems } from './local-codex-items.js'

const manual = { approvalPolicy: 'on-request', approvalsReviewer: 'user' }
const sandbox = { type: 'readOnly', networkAccess: false }
const flags = [
  'approval_policy="on-request"',
  'approvals_reviewer="user"',
  'sandbox_mode="read-only"',
  'features.hooks=false',
  'features.apps=false',
  'features.plugins=false',
  'features.multi_agent=false',
  'features.multi_agent_v2=false',
  'web_search="disabled"',
]
const identifier = z.string().min(1)
const envelope = z.object({
  id: z.union([z.number(), z.string()]).optional(),
  method: z.string().optional(),
  params: z.record(z.string(), z.unknown()).optional(),
  result: z.unknown().optional(),
})
type Message = z.infer<typeof envelope>
const threadResult = z.object({
  thread: z.object({ id: identifier, status: z.object({ type: z.literal('idle') }), cwd: identifier }),
  cwd: identifier,
  approvalPolicy: z.literal(manual.approvalPolicy),
  approvalsReviewer: z.literal(manual.approvalsReviewer),
  sandbox: z.object({ type: z.literal(sandbox.type), networkAccess: z.literal(false) }),
})
const turnResult = z.object({ turn: z.object({ id: identifier, status: identifier }) })
const serverConfig = z.object({ config: z.object({ mcp_servers: z.record(z.string(), z.unknown()).nullish() }) })

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw new Error('Unexpected Codex response')
  return parsed.data
}

function input(turn: ProviderTurn) {
  const text = (text: string) => ({ type: 'text', text, text_elements: [] })
  return [
    text(turn.text),
    ...turn.files.map(({ path, image, name }) =>
      image ? { type: 'localImage', path } : text('\nAttached file: ' + JSON.stringify({ name, path })),
    ),
  ]
}

class AppServer {
  private child = spawn('codex', ['app-server', '--stdio', ...flags.flatMap((key) => ['-c', key])], {
    cwd: homedir(),
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  private reader = createInterface({ input: this.child.stdout })
  private lines = this.reader[Symbol.asyncIterator]()
  private id = 0
  private timer?: NodeJS.Timeout
  private closed = false
  private pending: Message[] = []
  constructor() {
    this.child.on('error', this.close)
    this.child.stdin.on('error', this.close)
    this.child.stdout.on('error', this.close)
  }

  close = () => {
    if (this.closed) return
    this.closed = true
    clearTimeout(this.timer)
    this.child.stdin.end()
    this.reader.close()
    this.child.stdout.destroy()
  }

  private deadline(ms: number) {
    clearTimeout(this.timer)
    this.timer = setTimeout(this.close, ms)
  }

  private write(message: unknown) {
    if (!this.closed) this.child.stdin.write(JSON.stringify(message) + '\n')
  }

  private async read() {
    const line = await this.lines.next()
    if (line.done || this.closed) throw new Error('Codex disconnected')
    try {
      return parse(envelope, JSON.parse(line.value))
    } catch {
      throw new Error('Unreadable Codex message')
    }
  }

  private async request(method: string, params: unknown) {
    const id = ++this.id
    this.deadline(30000)
    this.write({ id, method, params })
    for (;;) {
      const msg = await this.read()
      if (msg.method) {
        if (method === 'turn/start') this.pending.push(msg)
        else if (msg.id !== undefined) this.refuse(msg.id)
      } else if (msg.id === id) {
        clearTimeout(this.timer)
        if (msg.result === undefined) throw new Error('Codex request failed')
        return msg.result
      }
    }
  }

  private refuse(id: string | number) {
    this.write({ id, error: { code: -32601, message: 'Unsupported request' } })
  }

  async initialize() {
    await this.request('initialize', { clientInfo: { name: 'pitter', version: '1' } })
    this.write({ method: 'initialized' })
    const result = await this.request('account/read', { refreshToken: false })
    const { account } = parse(z.object({ account: z.object({}).nullable() }), result)
    if (!account) throw new Error('Codex sign-in required')
  }

  async connect(turn: ProviderTurn) {
    const cwd = await realpath(turn.cwd)
    const { config } = parse(serverConfig, await this.request('config/read', { cwd, excludeOrigins: true }))
    // Override each entry individually. Codex merges an empty table with inherited servers.
    const mcp_servers = Object.fromEntries(
      Object.keys(config.mcp_servers ?? {}).map((key) => [key, { enabled: false }]),
    )
    const params = { cwd, model: turn.model, ...manual, sandbox: 'read-only', config: { mcp_servers } }
    const result =
      turn.providerId === undefined
        ? await this.request('thread/start', params)
        : await this.request('thread/resume', { ...params, threadId: turn.providerId, excludeTurns: true })
    const info = parse(threadResult, result)
    if (
      (turn.providerId !== undefined && info.thread.id !== turn.providerId) ||
      (await realpath(info.cwd)) !== cwd ||
      (await realpath(info.thread.cwd)) !== cwd
    )
      throw new Error('Unexpected Codex conversation')
    turn.signal.throwIfAborted()
    turn.connected(info.thread.id)
    return info.thread.id
  }

  private handleRequest(msg: Message, items: CodexItems) {
    const { id, method, params } = msg
    if (id === undefined) return
    if (method === 'item/permissions/requestApproval') {
      this.write({ id, result: { permissions: {}, scope: 'turn' } })
    } else if (method === 'item/commandExecution/requestApproval' || method === 'item/fileChange/requestApproval') {
      void items.approve(method, id, params ?? {}).then(
        (decision) => this.write({ id, result: { decision } }),
        () => this.write({ id, result: { decision: 'decline' } }),
      )
    } else this.refuse(id)
  }

  async run(turn: ProviderTurn, threadId: string) {
    turn.signal.throwIfAborted()
    const result = await this.request('turn/start', {
      threadId,
      ...manual,
      sandboxPolicy: sandbox,
      input: input(turn),
      model: turn.model,
      effort: turn.effort,
    })
    const {
      turn: { id: turnId },
    } = parse(turnResult, result)
    const items = new CodexItems(turn, threadId, turnId)
    const interrupt = () => {
      this.deadline(10000)
      this.write({ id: ++this.id, method: 'turn/interrupt', params: { threadId, turnId } })
    }
    try {
      turn.started(turnId)
      if (turn.signal.aborted) interrupt()
      else turn.signal.addEventListener('abort', interrupt, { once: true })
      for (;;) {
        const msg = this.pending.shift() ?? (await this.read())
        if (msg.id !== undefined) {
          if (msg.method) this.handleRequest(msg, items)
          continue
        }
        const { method, params } = msg
        if (!params || params.threadId !== threadId) continue
        if (method === 'turn/completed') {
          const { turn: done } = parse(turnResult, params)
          if (done.id !== turnId) continue
          if (done.status === 'interrupted' && turn.signal.aborted) throw new DOMException('Cancelled', 'AbortError')
          if (done.status !== 'completed') throw new Error('Codex turn failed')
          return
        }
        if (params.turnId === turnId) items.receive(method, params)
      }
    } finally {
      turn.signal.removeEventListener('abort', interrupt)
    }
  }
}

async function execute(turn?: ProviderTurn) {
  turn?.signal.throwIfAborted()
  const server = new AppServer()
  try {
    turn?.signal.addEventListener('abort', server.close, { once: true })
    await server.initialize()
    if (!turn) return
    const thread = await server.connect(turn)
    turn.signal.removeEventListener('abort', server.close)
    await server.run(turn, thread)
  } finally {
    turn?.signal.removeEventListener('abort', server.close)
    server.close()
  }
}

export function codexProvider(): LocalProvider {
  return {
    id: 'codex',
    available: () =>
      execute().then(
        () => true,
        () => false,
      ),
    run: execute,
  }
}
