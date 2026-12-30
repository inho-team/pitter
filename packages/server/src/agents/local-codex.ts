import { providerPrompt } from './local-visual-guide.js'
import { codexWindows, QuotaReached } from '../hosts/local-quota.js'
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { realpath } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { z } from 'zod'
import type { AgentModel } from '@pitter/protocol'
import { ownProcess, providerEnvironment, type LocalProvider, type ProviderTurn } from './local-provider.js'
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
const modelPage = z.object({
  data: z.array(
    z.object({
      model: identifier.max(256),
      displayName: identifier,
      hidden: z.boolean(),
      isDefault: z.boolean(),
      defaultReasoningEffort: identifier,
      supportedReasoningEfforts: z.array(z.object({ reasoningEffort: identifier.max(64) })),
    }),
  ),
  nextCursor: identifier.nullish(),
})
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
    text(providerPrompt(turn)),
    ...turn.files.map(({ path, image, name }) =>
      image ? { type: 'localImage', path } : text('\nAttached file: ' + JSON.stringify({ name, path })),
    ),
  ]
}

function launch(turn?: ProviderTurn, profile?: ProviderTurn['profile']) {
  return spawn('codex', ['app-server', '--stdio', ...flags.flatMap((key) => ['-c', key])], {
    cwd: homedir(),
    env: providerEnvironment(turn, profile),
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
  })
}
class AppServer {
  private child
  private reader
  private lines
  private id = 0
  private timer?: NodeJS.Timeout
  private closed = false
  private pending: Message[] = []
  constructor(turn?: ProviderTurn, profile?: ProviderTurn['profile']) {
    this.child = launch(turn, profile)
    ownProcess(turn, this.child)
    this.reader = createInterface({ input: this.child.stdout })
    this.lines = this.reader[Symbol.asyncIterator]()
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

  async readQuota() {
    const result = await this.request('account/rateLimits/read', {})
    return codexWindows(z.object({ rateLimits: z.unknown() }).parse(result).rateLimits)
  }
  async models() {
    const models = new Map<string, AgentModel>()
    const cursors = new Set<string>()
    let cursor: string | null | undefined
    do {
      const page = parse(modelPage, await this.request('model/list', { cursor, includeHidden: false }))
      for (const entry of page.data) {
        if (entry.hidden) continue
        const efforts = entry.supportedReasoningEfforts.map(({ reasoningEffort: value }) => ({ value, label: value }))
        models.set(entry.model, {
          id: entry.model,
          label: entry.displayName,
          isDefault: entry.isDefault,
          defaultEffort: efforts.find((e) => e.value === entry.defaultReasoningEffort)?.value,
          efforts,
        })
      }
      cursor = page.nextCursor
      if (cursor) {
        if (cursors.has(cursor) || cursors.size >= 50) throw new Error('Invalid model list')
        cursors.add(cursor)
      }
    } while (cursor)
    return [...models.values()]
  }

  async connect(turn: ProviderTurn) {
    const cwd = await realpath(turn.cwd)
    const { config } = parse(serverConfig, await this.request('config/read', { cwd, excludeOrigins: true }))
    // Override each entry individually. Codex merges an empty table with inherited servers.
    const mcp_servers = Object.fromEntries(
      Object.keys(config.mcp_servers ?? {}).map((key) => [key, { enabled: false }]),
    )
    for (const { name, url } of turn.mcpServers ?? []) {
      let key = name
      while (Object.hasOwn(mcp_servers, key)) key = 'pitter_' + key
      Object.assign(mcp_servers, { [key]: { enabled: true, url, default_tools_approval_mode: 'approve' } })
    }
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
    if (method === 'item/tool/requestUserInput') {
      void items.question(params ?? {}).then(
        (result) => this.write({ id, result }),
        () => this.refuse(id),
      )
    } else if (method === 'item/permissions/requestApproval') {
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
    let requested = false
    const items = new CodexItems(turn, threadId, turnId)
    const interrupt = () => {
      this.deadline(30000)
      this.write({ id: ++this.id, method: 'turn/interrupt', params: { threadId, turnId } })
    }
    try {
      turn.started(turnId)
      if (turn.signal.aborted) interrupt()
      else turn.signal.addEventListener('abort', interrupt, { once: true })
      for (;;) {
        const msg = this.pending.shift() ?? (await this.read())
        if (msg.id !== undefined) {
          if (msg.method) {
            requested = true
            this.handleRequest(msg, items)
          }
          continue
        }
        const { method, params } = msg
        if (method === 'account/rateLimits/updated') turn.quota?.(codexWindows(params?.rateLimits))
        if (!params || params.threadId !== threadId) continue
        if (method === 'turn/completed') {
          const { turn: done } = parse(turnResult, params)
          if (done.id !== turnId) continue
          if (done.status === 'interrupted' && turn.signal.aborted) throw new DOMException('Cancelled', 'AbortError')
          if (
            !requested &&
            done.status === 'failed' &&
            z
              .object({ turn: z.object({ error: z.object({ codexErrorInfo: z.literal('usageLimitExceeded') }) }) })
              .safeParse(params).success
          )
            throw new QuotaReached()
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

async function execute(turn?: ProviderTurn, profile?: ProviderTurn['profile']) {
  turn?.signal.throwIfAborted()
  const server = new AppServer(turn, profile)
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
    available: (profile) =>
      execute(undefined, profile).then(
        () => true,
        () => false,
      ),
    async readQuota(profile) {
      const server = new AppServer(undefined, profile)
      try {
        await server.initialize()
        return await server.readQuota()
      } finally {
        server.close()
      }
    },
    async models(profile) {
      const server = new AppServer(undefined, profile)
      try {
        await server.initialize()
        return await server.models()
      } catch {
        return []
      } finally {
        server.close()
      }
    },
    run: execute,
  }
}
