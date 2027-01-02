import type { TerminalForeground } from '@pitter/protocol'
import type { PitterStore, TerminalTab } from '../api/store.js'
import { paneKey } from './pane-layout.js'

/** How long every terminal of a hidden tab must stay safe to rebuild before the tab is parked. */
export const PARK_AFTER_MS = 10 * 60_000

type Panes = {
  /** Mounted panes, and whether the server's snapshot would bring each one back unchanged. */
  mounted: Map<string, () => boolean>
  parked: ReadonlySet<string>
  /** Stops listening to a parked pane's output. */
  listening: Map<string, () => void>
}
const byStore = new WeakMap<PitterStore, Panes>()

function panesOf(store: PitterStore): Panes {
  let panes = byStore.get(store)
  if (!panes) byStore.set(store, (panes = { mounted: new Map(), parked: new Set(), listening: new Map() }))
  return panes
}

export function registerPane(store: PitterStore, key: string, restorable: () => boolean): () => void {
  const { mounted } = panesOf(store)
  mounted.set(key, restorable)
  return () => {
    if (mounted.get(key) === restorable) mounted.delete(key)
  }
}

/** Replaces the set of parked panes. Panes that left it stop listening, so the next mount attaches afresh. */
export function setParkedPanes(store: PitterStore, keys: ReadonlySet<string>): void {
  const panes = panesOf(store)
  panes.parked = keys
  for (const [key, stop] of panes.listening)
    if (!keys.has(key)) {
      panes.listening.delete(key)
      stop()
    }
}

/** Called while a pane unmounts. Only a parked pane goes on listening; a closed one returns false and detaches. */
export function keepListening(store: PitterStore, key: string, start: () => () => void): boolean {
  const { parked, listening } = panesOf(store)
  if (!parked.has(key)) return false
  listening.get(key)?.()
  listening.set(key, start())
  return true
}

const SHELL = /^-?(?:ash|bash|csh|dash|fish|ksh|ksh93|mksh|nu|sh|tcsh|yash|zsh)(?:\.exe)?$/i
const INTERACTIVE = /^(?:-i|-l|-il|-li|--login|--interactive)$/

/** Arguments the server hid, a script and a missing report all count as a running command. */
function atPrompt(foreground: TerminalForeground | null | undefined): boolean {
  const [program, ...args] = foreground?.argv ?? []
  return !!program && SHELL.test(program) && args.every((arg) => INTERACTIVE.test(arg))
}

/** Whether nothing the user has in this tab would be lost or interrupted by taking its terminals off the page. */
export function canPark(store: PitterStore, tab: TerminalTab): boolean {
  const { disconnected, hosts, tabs, trees, agents } = store.get()
  if (disconnected) return false
  const open = tabs.flatMap((t) => (t.kind === 'terminal' ? t.panes.map(paneKey) : []))
  return tab.panes.every((pane) => {
    const { hostId, terminalId } = pane
    const key = paneKey(pane)
    // What a device last reported is out of date once it cannot be reached.
    const host = hosts.find((h) => h.id === hostId)
    const terminal = trees[hostId]
      ?.flatMap((repo) => repo.worktrees)
      .flatMap((worktree) => worktree.terminals)
      .find((t) => t.id === terminalId)
    const { draft, pending, hold, uncertain } = store.terminalMemory(pane)
    return (
      (host?.state === 'connected' || host?.daemon?.state === 'connected') &&
      open.filter((k) => k === key).length === 1 &&
      !pane.chat &&
      !draft &&
      !pending &&
      !hold &&
      !uncertain &&
      !agents[hostId]?.some((s) => s.sessionId === terminalId || s.terminalId === terminalId) &&
      !terminal?.ended &&
      atPrompt(terminal?.foreground) &&
      panesOf(store).mounted.get(key)?.() === true
    )
  })
}
