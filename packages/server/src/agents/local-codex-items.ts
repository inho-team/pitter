import { codexInput } from './local-questions.js'
import { z } from 'zod'
import type { AgentItem } from '@pitter/protocol'
import type { ProviderTurn } from './local-provider.js'

type Params = Record<string, unknown>
const itemSchema = z.object({
  id: z.string().min(1),
  type: z.string(),
  text: z.string().optional(),
  status: z.string().optional(),
  command: z.string().optional(),
  aggregatedOutput: z.string().nullish(),
  changes: z.array(z.object({ path: z.string(), diff: z.string() })).optional(),
  summary: z.array(z.string()).optional(),
})
const tokens = z.object({ inputTokens: z.int().nonnegative(), outputTokens: z.int().nonnegative() })
const usageSchema = z.object({ last: tokens, total: tokens })
const command = z.object({
  command: z.string().min(1),
  kind: z.literal('command').optional(),
  networkApprovalContext: z.nullish(z.never()),
  cwd: z.string().nullish(),
})

function content(item: z.infer<typeof itemSchema>): Pick<AgentItem, 'kind' | 'text' | 'tool'> | undefined {
  const state = item.status === 'inProgress' ? 'running' : item.status === 'completed' ? 'completed' : 'failed'
  switch (item.type) {
    case 'agentMessage':
      return { kind: 'assistant', text: item.text ?? '' }
    case 'plan':
      return { kind: 'reasoning', text: item.text ?? '' }
    case 'reasoning':
      return { kind: 'reasoning', text: item.summary?.join('\n') ?? '' }
    case 'commandExecution':
      return {
        kind: 'tool',
        tool: { name: 'Shell', input: item.command ?? '', state, output: item.aggregatedOutput ?? undefined },
      }
    case 'fileChange':
      return {
        kind: 'tool',
        tool: { name: 'Edit', state, input: item.changes?.map((c) => c.path + '\n' + c.diff).join('\n') ?? '' },
      }
  }
}

function sameTool(a: AgentItem['tool'], b: AgentItem['tool']) {
  if (!a || !b) return a === b
  return (
    a.name === b.name &&
    a.state === b.state &&
    a.outputBytes === b.outputBytes &&
    a.input === b.input &&
    a.output === b.output
  )
}

// Keep exact replay guards for the turn. Evicting old IDs would reopen approvals
// or restart revisions, so refuse excess requests and stop on stream overflow.
const maxActive = 1024
const maxCompleted = 65_536
const maxDecisions = 8192

export class CodexItems {
  private entries = new Map<string, AgentItem>()
  private completed = new Set<string>()
  private decisions = new Set<string>()
  private baseline?: { input: number; output: number }
  constructor(
    private turn: ProviderTurn,
    private threadId: string,
    private turnId: string,
  ) {}

  private update(key: string, part: Pick<AgentItem, 'kind' | 'text' | 'tool'>) {
    const old = this.entries.get(key)
    if (old && old.kind === part.kind && old.text === part.text && sameTool(old.tool, part.tool)) return
    const item = { ...part, turnId: this.turnId, id: this.turnId + ':item:' + key, revision: (old?.revision ?? 0) + 1 }
    if (!this.completed.has(key)) {
      if (!old && this.entries.size >= maxActive) throw new Error('Too many active Codex items.')
      this.entries.set(key, item)
    }
    this.turn.item(item)
  }

  receive(method: string | undefined, params: Params) {
    if (method === 'thread/tokenUsage/updated') {
      const usage = usageSchema.safeParse(params.tokenUsage)
      if (!usage.success) return
      const { total, last } = usage.data
      this.baseline ??= { input: total.inputTokens - last.inputTokens, output: total.outputTokens - last.outputTokens }
      this.turn.usage({
        input: Math.max(0, total.inputTokens - this.baseline.input),
        output: Math.max(0, total.outputTokens - this.baseline.output),
      })
    } else if (method === 'item/agentMessage/delta') {
      const { itemId, delta } = params
      if (typeof itemId !== 'string' || typeof delta !== 'string' || this.completed.has(itemId)) return
      this.update(itemId, { kind: 'assistant', text: (this.entries.get(itemId)?.text ?? '') + delta })
    } else if (method === 'item/started' || method === 'item/completed' || method === 'item/fileChange/patchUpdated') {
      const parsed = itemSchema.safeParse(
        method === 'item/fileChange/patchUpdated'
          ? { id: params.itemId, type: 'fileChange', changes: params.changes, status: 'inProgress' }
          : params.item,
      )
      if (!parsed.success) return
      this.snapshot(method, parsed.data)
    }
  }

  private snapshot(method: string, item: z.infer<typeof itemSchema>) {
    if (this.completed.has(item.id) || (method === 'item/started' && this.entries.has(item.id))) return
    if (method === 'item/completed') {
      if (this.completed.size >= maxCompleted) throw new Error('Too many completed Codex items.')
      this.completed.add(item.id)
    }
    const part = content(item)
    if (part) this.update(item.id, part)
    if (method === 'item/completed') this.entries.delete(item.id)
  }

  private detail(file: boolean, itemId: string, params: Params) {
    if (!file) return command.safeParse(params).data
    const tool = this.entries.get(itemId)?.tool
    return tool?.name === 'Edit' ? { command: tool.input, cwd: undefined } : undefined
  }

  async question(params: Params) {
    const { threadId, turnId, itemId } = params
    if (
      this.turn.signal.aborted ||
      threadId !== this.threadId ||
      turnId !== this.turnId ||
      typeof itemId !== 'string' ||
      !itemId ||
      this.completed.has(itemId)
    )
      throw new Error('Invalid question.')
    const result = await codexInput(this.turn, itemId, params)
    if (this.completed.has(itemId)) throw new Error('This request has already ended or changed.')
    return result
  }

  async approve(method: string, id: string | number, params: Params) {
    const { threadId, turnId, itemId, reason } = params
    if (
      this.turn.signal.aborted ||
      threadId !== this.threadId ||
      turnId !== this.turnId ||
      typeof itemId !== 'string' ||
      !itemId ||
      this.completed.has(itemId) ||
      params.grantRoot != null
    )
      return 'decline'
    const file = method === 'item/fileChange/requestApproval'
    const action = this.detail(file, itemId, params)
    if (!action?.command) return 'decline'
    const key = JSON.stringify([itemId, params.approvalId ?? id])
    if (this.decisions.has(key) || this.decisions.size >= maxDecisions) return 'decline'
    this.decisions.add(key)
    const answer = this.turn.approve(
      {
        id: this.turnId + ':approval:' + key,
        revision: 1,
        kind: 'approval',
        turnId,
        approval: {
          title: file ? 'Apply these changes?' : 'Run this command?',
          detail: action.command,
          requiredPath: action.cwd ?? undefined,
          reason: typeof reason === 'string' ? reason : undefined,
          state: 'pending',
          options: [
            { id: 'accept', label: 'Allow once', intent: 'allow_once' },
            { id: 'decline', label: 'Deny', intent: 'reject_once' },
          ],
        },
      },
      this.turnId + ':item:' + itemId,
    )
    const choice = await answer
    return choice === 'accept' && !this.turn.signal.aborted && !this.completed.has(itemId) ? 'accept' : 'decline'
  }
}
