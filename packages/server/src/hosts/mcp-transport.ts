import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { isAbsolute, delimiter } from 'node:path'
import { createInterface } from 'node:readline'
import * as z from 'zod'
import type { Store } from '../storage/store.js'
import { invalid } from './settings-error.js'
import { send } from './mcp-http.js'
import { open, type Entry } from './mcp-state.js'
import { bearer } from './mcp-oauth.js'

export class SignIn extends Error {}
type Rpc = (method: string, params: unknown, id?: number) => Promise<unknown>
export type Client = {
  request: (method: string, params: unknown, guard?: () => void) => Promise<unknown>
  close: () => void
}
type Config = Entry['config']
function http(url: string, headers: Record<string, string>, signal: AbortSignal, allowLoopback: boolean): Rpc {
  let session: string | undefined, version: string | undefined
  return async (method, params, id) => {
    const reply = await send(url, {
      signal,
      rpcId: id,
      allowLoopback,
      headers: {
        ...headers,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...(session ? { 'Mcp-Session-Id': session } : {}),
        ...(version ? { 'MCP-Protocol-Version': version } : {}),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    })
    if (reply.status === 401 || reply.status === 403) throw new SignIn()
    if (reply.status !== 200 && reply.status !== 202 && reply.status !== 204) invalid()
    session ??= reply.session
    if (method === 'initialize')
      version = z.object({ result: z.object({ protocolVersion: z.string() }) }).parse(reply.data).result.protocolVersion
    return reply.data
  }
}
function stdio(
  config: Extract<Config, { transport: 'command' }>,
  env: Record<string, string>,
  signal: AbortSignal,
  cwd: string,
): Rpc {
  const PATH = process.env.PATH?.split(delimiter)
    .filter((d) => isAbsolute(d))
    .join(delimiter)
  if (!isAbsolute(config.command) && /[/\\]/.test(config.command)) invalid()
  const child = spawn(config.command, config.args, {
    cwd,
    signal,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
    env: { PATH, HOME: homedir(), SystemRoot: process.env.SystemRoot, ...env },
  })
  const lines = createInterface({ input: child.stdout })
  const stop = () => lines.close()
  child.on('error', stop)
  child.stdin.on('error', stop)
  child.stdout.on('error', stop)
  signal.addEventListener('abort', stop, { once: true })
  const input = lines[Symbol.asyncIterator]()
  return async (method, params, id) => {
    signal.throwIfAborted()
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params, id }) + '\n')
    if (id === undefined) return
    for (;;) {
      const line = await input.next()
      if (line.done || line.value.length > 4_194_304) invalid()
      const frame = JSON.parse(line.value)
      if (frame?.id === id) return frame
      if (frame?.id != null) invalid()
    }
  }
}
async function credentials(store: Store, item: Entry) {
  const fields: Record<string, string> = {}
  for (const [key, value] of Object.entries(item.secrets ?? {})) fields[key] = await open(store, value)
  if (item.oauth) fields.Authorization = 'Bearer ' + (await bearer(store, item))
  return fields
}
export async function connect(store: Store, item: Entry, signal: AbortSignal, cwd = homedir()): Promise<Client> {
  const controller = new AbortController()
  const running = AbortSignal.any([signal, controller.signal])
  const fields = await credentials(store, item)
  running.throwIfAborted()
  const { config } = item
  const rpc =
    config.transport === 'http'
      ? http(config.url, fields, running, !item.catalogId && !item.plugin)
      : stdio(config, fields, running, cwd)
  const close = () => controller.abort()
  let seq = 0
  const call = async (method: string, params: unknown) => {
    running.throwIfAborted()
    const id = method.startsWith('notifications/') ? undefined : ++seq
    const timer = setTimeout(close, 30_000)
    try {
      const frame = await rpc(method, params, id)
      if (id === undefined) return
      const { result } = z
        .object({ jsonrpc: z.literal('2.0'), id: z.literal(id), result: z.record(z.string(), z.unknown()) })
        .parse(frame)
      const text = JSON.stringify(result)
      for (const field of Object.values(fields)) {
        const value = field.replace(/^Bearer /i, '')
        if (text.includes(value) || text.includes(JSON.stringify(value).slice(1, -1))) invalid()
      }
      return result
    } finally {
      clearTimeout(timer)
    }
  }
  try {
    const result = await call('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'Pitter', version: '1' },
    })
    z.object({ capabilities: z.object({ tools: z.object({}) }) }).parse(result)
    await call('notifications/initialized', {})
    let queue: Promise<unknown> = Promise.resolve()
    return {
      close,
      request: (method, params, guard) =>
        (queue = queue
          .catch(() => {})
          .then(() => {
            guard?.()
            return call(method, params)
          })),
    }
  } catch (error) {
    close()
    throw error
  }
}
