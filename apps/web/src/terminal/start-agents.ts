import { ENGINES, isRetiredAgent, type NewTabMenuLayout } from '@pitter/protocol'

export const MENU_AGENTS = ENGINES

export function startAgents(available: string[], layout: NewTabMenuLayout, recent: string[]) {
  const valid = new Set(
    available.filter(
      (id) => !isRetiredAgent(id) && /^[a-z0-9-]{1,40}$/.test(id) && !['constructor', 'prototype'].includes(id),
    ),
  )
  const order = [...new Set([...layout.order, ...MENU_AGENTS, ...[...valid].sort()])].filter((id) => valid.has(id))
  const automatic = !layout.order.length && !layout.hidden.length
  const defaults = new Set([...MENU_AGENTS, ...recent])
  const hidden = order.filter((id) => (automatic ? !defaults.has(id) : layout.hidden.includes(id)))
  return { order, hidden, visible: order.filter((id) => !hidden.includes(id)), automatic }
}

export function startAgentSource(
  {
    hosts,
    agents,
    agentsAvailable,
  }: Pick<import('../api/store.js').PitterState, 'hosts' | 'agents' | 'agentsAvailable'>,
  hostId?: string,
) {
  if (!hostId || !hosts.some((h) => h.id === hostId && h.state === 'connected')) return { available: [], recent: [] }
  return { available: agentsAvailable[hostId] ?? [], recent: (agents[hostId] ?? []).map((s) => s.agent) }
}
