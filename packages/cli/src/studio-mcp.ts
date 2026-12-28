import { isAbsolute } from 'node:path'
import { StudioRequest, type StudioResult } from '@pitter/protocol'
import * as z from 'zod'
import type { Io } from './io.js'

const descriptions = new Map([
  ['open', 'Read a Studio project by absolute episode.json path. Returns revision, seq, timeline and proposals.'],
  ['poll', 'Check an absolute episode.json path for changes since seq. An empty object means no change.'],
  [
    'cursor',
    'Share your current position in seconds. Send edit with each real draft revision to show live work before studio_propose. Omit edit to clear your draft. Expires after 30 seconds. Never saves the project.',
  ],
  ['preview', 'Preview the given revision of an absolute episode.json path at a time in seconds.'],
  [
    'propose',
    'Suggest one edit for human review on an absolute episode.json path. Use a zero-based index. For scene order, value is the zero-based final index as text. Encode camera_path as JSON text. For recorded lines, use gain_db with a numeric string from -60 to +12.',
  ],
])

// Explicitly exclude the editor-only operations in the shared protocol.
const tools = StudioRequest.options.flatMap((schema) => {
  const { action: tag, ...fields } = schema.shape
  const action = tag.value
  const description = descriptions.get(action)
  if (!description) return []
  const input = z.strictObject(fields)
  return [{ action, input, spec: { name: 'studio_' + action, description, inputSchema: z.toJSONSchema(input) } }]
})

type Request = (body: unknown) => Promise<StudioResult>
const rpc = z.object({
  jsonrpc: z.literal('2.0'),
  method: z.string(),
  id: z.union([z.string(), z.int()]).optional(),
  params: z.unknown().optional(),
})
const invocation = z.object({ name: z.string(), arguments: z.record(z.string(), z.unknown()) })
const error = (code: number, message: string) => ({ error: { code, message } })

async function invoke(params: unknown, request: Request) {
  const call = invocation.safeParse(params)
  if (!call.success) return error(-32602, 'Expected a tool name and arguments.')
  const tool = tools.find((t) => t.spec.name === call.data.name)
  if (!tool) return error(-32602, 'Unknown Studio tool.')
  const input = tool.input.safeParse(call.data.arguments)
  if (!input.success) return error(-32602, input.error.message)
  if (!('episode' in input.data) || typeof input.data.episode !== 'string' || !isAbsolute(input.data.episode))
    return error(-32602, 'Use an absolute path to episode.json.')
  try {
    const { image, ...data } = await request({ ...input.data, action: tool.action })
    const png = image?.match(/^data:(image\/[\w.+-]+);base64,(.+)$/)
    const content = [
      ...(!png || Object.keys(data).length ? [{ type: 'text', text: JSON.stringify(data) }] : []),
      ...(png ? [{ type: 'image', mimeType: png[1], data: png[2] }] : []),
    ]
    return { result: { content } }
  } catch (e) {
    return {
      result: {
        isError: true,
        content: [{ type: 'text', text: e instanceof Error ? e.message : 'Studio request failed.' }],
      },
    }
  }
}

async function dispatch(method: string, params: unknown, request: Request) {
  switch (method) {
    case 'initialize': {
      const version = z.object({ protocolVersion: z.string() }).safeParse(params)
      const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
      const protocolVersion =
        version.success && versions.includes(version.data.protocolVersion) ? version.data.protocolVersion : versions[0]
      return {
        result: {
          protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: 'pitter-studio', version: '1.0.0' },
        },
      }
    }
    case 'ping':
      return { result: {} }
    case 'tools/list':
      return { result: { tools: tools.map((t) => t.spec) } }
    case 'tools/call':
      return invoke(params, request)
    default:
      return error(-32601, 'Method not found.')
  }
}

export async function serveStudio(io: Io, request: Request) {
  const lines = io.lines?.() ?? (await io.stdin()).split('\n')
  const reply = (id: number | string | null, body: object) =>
    io.out(JSON.stringify({ jsonrpc: '2.0', id, ...body }) + '\n')
  for await (const line of lines) {
    if (!line.trim()) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      reply(null, error(-32700, 'Parse error.'))
      continue
    }
    const message = rpc.safeParse(parsed)
    if (!message.success) {
      reply(null, error(-32600, 'Invalid request.'))
      continue
    }
    const { id, method, params } = message.data
    if (id !== undefined) reply(id, await dispatch(method, params, request))
  }
}
