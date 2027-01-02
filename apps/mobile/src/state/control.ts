import type { ComputerAsk, ComputerUse } from '@pitter/protocol'
import type { Lists } from './lists'
import type { SessionRef } from './views'

/** One thing to show on the app control screen: a request to answer, or an app the person denied. */
export type ControlItem = { kind: 'ask'; ask: ComputerAsk } | { kind: 'denied'; use: ComputerUse }

/** App control requests waiting for an answer. */
export const controlAsks = (l: Lists): ComputerAsk[] => l.computer?.asks ?? []

const denied = (l: Lists) => (l.computer?.uses ?? []).filter((u) => u.state === 'denied')

/** What this chat asked for and what it was denied, requests first. */
export function controlsOf(l: Lists, at: SessionRef): ControlItem[] {
  const mine = ({ session: s }: { session: SessionRef }) => s.hostId === at.hostId && s.sessionId === at.sessionId
  return [
    ...controlAsks(l)
      .filter(mine)
      .map((ask) => ({ kind: 'ask' as const, ask })),
    ...denied(l)
      .filter(mine)
      .map((use) => ({ kind: 'denied' as const, use })),
  ]
}

/** Finds only this exact id. A newer request never takes its place. */
export function findControl(l: Lists, id: string): ControlItem | undefined {
  const ask = controlAsks(l).find((a) => a.id === id)
  if (ask) return { kind: 'ask', ask }
  const use = denied(l).find((u) => u.id === id)
  return use && { kind: 'denied', use }
}

export const controlId = (c: ControlItem) => (c.kind === 'ask' ? c.ask.id : c.use.id)
