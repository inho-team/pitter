import { badShape } from './agent-items.js'
import { OrcaRpcError } from './errors.js'
import { type RuntimeRpcResponse } from './orca-runtime.js'
import { callOrcaRaw, type OrcaConnection } from './rpc.js'

/** Client capabilities Pitter declares. A host that does not know a name ignores it. */
export const AGENT_CLIENT_CAPABILITIES = [
  'agent-session.structured.v1',
  'agent-session.structured.claude.v1',
  'agent-session.structured.registered-agents.v1',
  'agentSession.create.message.v1',
  'agent-session.turn-item.v1',
  'agent-session.commands-on-request.v1',
  // Also accepts queued messages that contain images.
  'agent-session.queued-image-cards.v1',
] as const

export const opts = { capabilities: AGENT_CLIENT_CAPABILITIES, timeoutMs: 30_000 }
export type Obj = Record<string, unknown>
export const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Turns failed responses and refusals into errors that carry the method name, and returns the success value. */
export function unwrap(method: string, response: RuntimeRpcResponse<unknown>): Obj {
  if (!response.ok) throw new OrcaRpcError(method, response.error.code, response.error.message, response.error.data)
  const r = response.result
  if (!isObj(r)) throw badShape(method, r, 'The result is not an object')
  if (r.ok === false) {
    const refusal = isObj(r.refusal) ? r.refusal : {}
    const code = typeof refusal.code === 'string' ? refusal.code : 'refused'
    throw new OrcaRpcError(method, code, typeof refusal.message === 'string' ? refusal.message : code, refusal.details)
  }
  return r
}

export async function call(
  conn: OrcaConnection,
  method: string,
  params: unknown,
  timeoutMs = opts.timeoutMs,
): Promise<Obj> {
  return unwrap(method, await callOrcaRaw(conn, method, params, { ...opts, timeoutMs }))
}

export const fenceOf = (r: Obj, fallback: number) => (typeof r.fence === 'number' ? r.fence : fallback)
