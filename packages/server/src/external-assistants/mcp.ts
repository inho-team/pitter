import { TaskAnswer, TaskRequest } from '@pitter/protocol'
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
  try {
    const { name, arguments: args } = call.parse(params)
    let value
    switch (name) {
      case 'pitter_task_start':
        value = await service.start(args)
        break
      case 'pitter_task_status':
        value = service.status(status.parse(args).taskId)
        break
      case 'pitter_task_answer':
        value = await service.answer(args)
        break
      default:
        throw new Error('Unknown tool')
    }
    return { ...base, result: { content: [{ type: 'text', text: JSON.stringify(value ?? null) }] } }
  } catch {
    return { ...base, error: { code: -32602, message: 'Invalid tool call' } }
  }
}
