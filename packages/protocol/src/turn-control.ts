import type { AgentServerMessage, StopState } from './agent.js'

export type TurnControl = { turnId?: string; stopping?: StopState; sending?: boolean }

/** Partial stream updates keep the target until completion. A snapshot replaces it. */
export function turnControl(
  previous: TurnControl,
  m: Extract<AgentServerMessage, { type: 'agent.items' | 'agent.snapshot' }>,
): TurnControl {
  const prior = m.type === 'agent.snapshot' ? {} : previous
  const turnId = m.working === false ? undefined : (m.turnId ?? prior.turnId)
  const stopping = m.stopping === undefined ? prior.stopping : m.stopping
  const sending = m.sending ?? prior.sending
  return { ...(turnId ? { turnId } : {}), ...(stopping ? { stopping } : {}), ...(sending ? { sending: true } : {}) }
}
