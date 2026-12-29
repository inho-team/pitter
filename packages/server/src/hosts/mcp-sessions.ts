import { isDeepStrictEqual } from 'node:util'
import type { McpOperation, McpState } from '@pitter/protocol'
import type { Store } from '../storage/store.js'
import { sign, signature, type Entry } from './mcp-state.js'
import { invalid } from './settings-error.js'

type Binding = { available: () => Entry[]; items: Entry[]; busy: boolean }
type Context = { sessions: Map<string, Binding>; review?: string }
const contexts = new WeakMap<Store, Context>()
function context(store: Store) {
  let value = contexts.get(store)
  if (!value) {
    value = { sessions: new Map() }
    contexts.set(store, value)
  }
  return value
}
export function forgetMcp(store: Store, id?: string) {
  if (id === undefined) contexts.delete(store)
  else contexts.get(store)?.sessions.delete(id)
}
const version = (items: Entry[]) => sign(items.map(signature))
export function withMcpBinding(
  store: Store,
  id: string,
  available: () => Entry[],
  run: (items: Entry[]) => Promise<void>,
) {
  const { sessions } = context(store)
  const current = sessions.get(id)
  const next = available()
  const items = current && sign(current.items) === sign(next) ? current.items : next
  const binding = { available, items, busy: true }
  sessions.set(id, binding)
  try {
    const result = run(items)
    // Keep the provider promise itself. LocalSessions observes its completion before admitting the next message.
    void result.then(
      () => {
        binding.busy = false
      },
      () => {
        if (sessions.get(id) === binding) sessions.delete(id)
      },
    )
    return result
  } catch (error) {
    sessions.delete(id)
    throw error
  }
}

export function manageSessions(store: Store, op: Extract<McpOperation, { op: 'sessions' | 'restart' }>): McpState {
  const owner = context(store)
  const stale = Array.from(owner.sessions).flatMap(([id, binding]) => {
    const items = binding.available()
    const before = version(binding.items),
      after = version(items)
    return before === after ? [] : [{ id, binding, items, before, after }]
  })
  const count = stale.length
  const busy = stale.filter((row) => row.binding.busy).length
  const sessions = { count, busy, restartable: count - busy }
  const review = sign(stale.map(({ id, binding, before, after }) => [id, binding.busy, before, after]))
  if (op.op === 'sessions') {
    owner.review = review
    return { sessions }
  }
  if (!sessions.restartable || owner.review !== review || !isDeepStrictEqual(sessions, op.previous)) invalid()
  delete owner.review
  // The provider process ends with its turn. Replace idle bindings without interrupting active approval prompts.
  for (const { binding, items } of stale) if (!binding.busy) binding.items = items
  return { restarted: { restarted: sessions.restartable, skipped: busy } }
}
