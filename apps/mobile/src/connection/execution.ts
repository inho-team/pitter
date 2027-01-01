import { executionHeaders } from '../state/admin'
import type { AgentItem } from '@pitter/protocol'
import { newId } from '../state/rooms'
import { call, RequestFailed, type Credentials } from './api'

export type Capability = 'terminal' | 'chat'
export type Grant = { id: string; name: string; project: string; capabilities: Capability[] }
export type Target = { grant: Grant; mode: Capability }
export const agents = ['codex', 'claude', 'antigravity'] as const
export type Agent = (typeof agents)[number]
export type Mutation =
  | { op: 'terminal.open' | 'terminal.resize'; cols: number; rows: number }
  | { op: 'terminal.input'; data: string }
  | { op: 'terminal.close' | 'chat.stop' }
  | { op: 'chat.start'; agent: Agent; text: string }
  | { op: 'chat.send'; text: string }
  | { op: 'chat.approve'; itemId: string; revision: number; optionId: string }

export type Snapshot = { open: boolean; output: string } | { open: boolean; working: boolean; items: AgentItem[] }

export async function available(c: Credentials) {
  const data = (await call(fetch, c, '/api/v1/execution/available')) as { grants: Grant[] }
  if (!Array.isArray(data?.grants)) throw new RequestFailed('refused')
  return data.grants
}

export async function execute(c: Credentials, { grant, mode }: Target, mutation?: Mutation) {
  const path = '/api/v1/execution/' + encodeURIComponent(grant.id) + '/command'
  const body = mutation ? { ...mutation, requestId: newId() } : { op: mode + '.read' }
  const result = (await call(fetch, c, path, {
    method: 'POST',
    body,
    ...(mutation?.op === 'terminal.input' || mutation?.op === 'chat.approve' ? executionHeaders() : {}),
  })) as Snapshot
  if (typeof result?.open !== 'boolean') throw new RequestFailed('refused')
  if (mode === 'terminal' && 'output' in result && typeof result.output === 'string') return result
  if (mode === 'chat' && 'items' in result && Array.isArray(result.items)) return result
  throw new RequestFailed('refused')
}
