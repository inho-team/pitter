import { fixMcp, TaskAnswer, TaskRequest } from '@pitter/protocol'
import * as z from 'zod'
import type { AssistantService } from './service.js'
const status = z.strictObject({ taskId: z.uuid() })
const tools = [
  { name: 'pitter_task_start', inputSchema: z.toJSONSchema(TaskRequest, { io: 'input' }) },
  { name: 'pitter_task_status', inputSchema: z.toJSONSchema(status) },
  { name: 'pitter_task_answer', inputSchema: z.toJSONSchema(TaskAnswer) },
]
const rpc = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string(),
  params: z.unknown().optional(),
})
const call = z.object({ name: z.string(), arguments: z.unknown() })
export async function mcp(service: AssistantService, raw: unknown) {
  const { id, method, params } = rpc.parse(raw)
  if (id === undefined) return
  const base = { jsonrpc: '2.0', id }
  if (method === 'initialize')
    return {
      ...base,
      result: {
        protocolVersion: '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'pitter', version: '1' },
      },
    }
  if (method === 'ping') return { ...base, result: {} }
  if (method === 'tools/list') return { ...base, result: { tools } }
  if (method !== 'tools/call') return { ...base, error: { code: -32601, message: 'Method not found' } }
  let input: unknown = params
  try {
    const { name, arguments: args } = call.parse(params)
    const tool = tools.find((t) => t.name === name)
    if (!tool) throw new Error('Unknown tool')
    const { value: fixed, fixes } = fixMcp(args, tool.inputSchema as Parameters<typeof fixMcp>[1])
    input = fixed
    let value
    switch (name) {
      case 'pitter_task_start':
        value = await service.start(TaskRequest.parse(fixed))
        break
      case 'pitter_task_status':
        value = service.status(status.parse(fixed).taskId)
        break
      case 'pitter_task_answer':
        value = await service.answer(TaskAnswer.parse(fixed))
        break
    }
    return { ...base, result: { corrected: fixes, content: [{ type: 'text', text: JSON.stringify(value ?? null) }] } }
  } catch (e) {
    const issues =
      e instanceof z.ZodError
        ? e.issues.map((i) => {
            const got = i.path.reduce<unknown>(
              (v, k) =>
                v && typeof v === 'object' && Object.hasOwn(v, k) ? (v as Record<PropertyKey, unknown>)[k] : undefined,
              input,
            )
            return {
              field: i.path.join('.'),
              got: got === null ? 'null' : Array.isArray(got) ? 'array' : typeof got,
              expected: 'expected' in i ? i.expected : i.message,
            }
          })
        : undefined
    return { ...base, error: { code: -32602, message: 'Invalid tool call', ...(issues ? { data: { issues } } : {}) } }
  }
}
