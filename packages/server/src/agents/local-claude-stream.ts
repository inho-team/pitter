import { claudeInput } from './local-questions.js'
import { claudeWindows, QuotaReached } from '../hosts/local-quota.js'
import { z } from 'zod'
import type { AgentItem } from '@pitter/protocol'
import type { ProviderTurn } from './local-provider.js'

const envelope = z.object({ type: z.string(), uuid: z.string().optional(), session_id: z.string().optional() })
const init = z.object({ subtype: z.string(), permissionMode: z.string().optional() })
const permission = z.object({
  request_id: z.string().min(1),
  request: z.object({
    subtype: z.string(),
    tool_name: z.string().optional(),
    tool_use_id: z.string().optional(),
    input: z.record(z.string(), z.unknown()).optional(),
  }),
})
const delta = z.object({
  api_message_id: z.string(),
  event: z.object({
    type: z.literal('content_block_delta'),
    index: z.int().nonnegative(),
    delta: z.object({ type: z.literal('text_delta'), text: z.string() }),
  }),
})
const message = z.object({
  message: z.object({
    id: z.string().optional(),
    content: z.array(z.looseObject({ type: z.string() })),
  }),
})
const tool = z.object({ id: z.string(), name: z.string(), input: z.record(z.string(), z.unknown()) })
const result = z.object({ tool_use_id: z.string(), is_error: z.boolean().optional() })
const count = z.int().nonnegative()
const success = z.object({
  subtype: z.literal('success'),
  is_error: z.literal(false),
  usage: z.object({ input_tokens: count, output_tokens: count }),
})

// Retain exact IDs, never a sliding window that can replay an old frame.
// Frames are more frequent than messages. Only unfinished blocks need payloads.
const maxFrames = 262_144
const maxMessages = 65_536
const maxRequests = 8192
const maxActive = 1024

function checkCapacity(collection: { size: number }, limit: number) {
  if (collection.size >= limit) throw new Error('Claude turn exceeded its item limit.')
}

export class ClaudeStream {
  private readonly seen = new Set<string>()
  private readonly requests = new Set<string>()
  private readonly items = new Map<string, AgentItem>()
  private readonly indexes = new Map<string, number>()
  private readonly finishedTools = new Set<string>()
  private initialized = false
  private requested = false
  private limited = false
  done = false

  constructor(
    private readonly turn: ProviderTurn,
    private readonly id: string,
    private readonly tools: string[],
  ) {}

  receive(frame: unknown) {
    const { type, uuid, session_id } = envelope.parse(frame)
    if (session_id !== this.id && (session_id !== undefined || type !== 'control_request'))
      throw new Error('Unexpected Claude session.')
    if (uuid && this.seen.has(uuid)) return
    if (uuid) {
      checkCapacity(this.seen, maxFrames)
      this.seen.add(uuid)
    }
    if (type === 'system') {
      const system = init.parse(frame)
      if (system.subtype === 'init') {
        if (system.permissionMode !== 'default') throw new Error('Unexpected permission mode.')
        this.initialized = true
      }
      return
    }
    if (type === 'command_lifecycle') return
    if (!this.initialized) throw new Error('Claude did not initialize.')
    switch (type) {
      case 'rate_limit_event':
        this.turn.quota?.(claudeWindows(frame))
        break
      case 'control_request':
        this.requested = true
        return this.approval(frame)
      case 'stream_event':
        this.partial(frame)
        break
      case 'assistant':
        this.limited = z.object({ error: z.literal('rate_limit') }).safeParse(frame).success
        this.message(frame)
        break
      case 'user':
        this.message(frame)
        break
      case 'result': {
        this.finish(frame)
      }
    }
  }

  private finish(frame: unknown) {
    if (!this.requested && this.limited && z.object({ is_error: z.literal(true) }).safeParse(frame).success)
      throw new QuotaReached()
    const { usage } = success.parse(frame)
    this.turn.usage({ input: usage.input_tokens, output: usage.output_tokens })
    this.done = true
  }

  private async approval(frame: unknown) {
    const { request_id, request } = permission.parse(frame)
    if (this.requests.has(request_id)) throw new Error('Repeated approval request.')
    checkCapacity(this.requests, maxRequests)
    this.requests.add(request_id)
    const { tool_name: name, input } = request
    if (request.subtype === 'can_use_tool' && name === 'AskUserQuestion' && input) {
      const updatedInput = await claudeInput(this.turn, request_id, input)
      return {
        type: 'control_response',
        response: { subtype: 'success', request_id, response: { behavior: 'allow', updatedInput } },
      }
    }
    let allow = false
    if (
      request.subtype === 'can_use_tool' &&
      input &&
      this.turn.mcpServers?.some((s) => name?.startsWith('mcp__' + s.name + '__'))
    )
      allow = true
    else if (request.subtype === 'can_use_tool' && name && input && this.tools.includes(name)) {
      const decision = await this.turn.approve(
        {
          id: 'approval:' + request_id,
          revision: 1,
          kind: 'approval',
          approval: {
            title: name,
            detail: JSON.stringify(input, null, 2),
            state: 'pending',
            options: [
              { id: 'accept', label: 'Allow once', intent: 'allow_once' },
              { id: 'decline', label: 'Deny', intent: 'reject_once' },
            ],
          },
        },
        request.tool_use_id,
      )
      allow = decision === 'accept'
    }
    const response = allow
      ? { behavior: 'allow', updatedInput: input }
      : { behavior: 'deny', message: 'Permission denied.' }
    return { type: 'control_response', response: { subtype: 'success', request_id, response } }
  }

  private publish(item: Omit<AgentItem, 'revision'>, finished = false) {
    const old = this.items.get(item.id)
    const revision = (old?.revision ?? 0) + 1
    const update = { ...item, revision }
    if (finished) this.items.delete(item.id)
    else {
      if (!old) checkCapacity(this.items, maxActive)
      this.items.set(item.id, update)
    }
    this.turn.item(update)
  }

  private partial(frame: unknown) {
    const parsed = delta.safeParse(frame)
    if (!parsed.success) return
    const { api_message_id, event } = parsed.data
    if (event.index < (this.indexes.get(api_message_id) ?? 0)) return
    const id = api_message_id + ':' + event.index
    this.publish({ id, kind: 'assistant', text: (this.items.get(id)?.text ?? '') + event.delta.text })
  }

  // Claude sends one assistant envelope per completed block, sharing a message id.
  private message(frame: unknown) {
    const { id, content } = message.parse(frame).message
    if (id && !this.indexes.has(id)) checkCapacity(this.indexes, maxMessages)
    for (const block of content) {
      const index = id ? (this.indexes.get(id) ?? 0) : 0
      if (id) this.indexes.set(id, index + 1)
      if (block.type === 'text' && id) {
        const key = id + ':' + index
        const text = z.string().parse(block.text)
        if (this.items.get(key)?.text === text) this.items.delete(key)
        else this.publish({ id: key, kind: 'assistant', text }, true)
      } else if (block.type === 'tool_use') {
        const call = tool.parse(block)
        if (this.finishedTools.has(call.id)) continue
        this.publish({
          id: call.id,
          kind: 'tool',
          tool: { name: call.name, input: JSON.stringify(call.input), state: 'running' },
        })
      } else if (block.type === 'tool_result') {
        const { tool_use_id, is_error } = result.parse(block)
        const call = this.items.get(tool_use_id)?.tool
        if (call) {
          checkCapacity(this.finishedTools, maxMessages)
          this.finishedTools.add(tool_use_id)
          this.publish(
            { id: tool_use_id, kind: 'tool', tool: { ...call, state: is_error ? 'failed' : 'completed' } },
            true,
          )
        }
      }
    }
  }
}
