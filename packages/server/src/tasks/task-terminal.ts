import type { CliTaskStart } from '@pitter/protocol'
import type { TerminalSessionPort } from '../hosts/local-session-port.js'
import type { CliCaller } from '../callers/cli-caller.js'
import type { SavedTask } from '../storage/records.js'
import { LookupError } from '../shared/errors.js'
import { isOver, type TaskStore } from './task-store.js'

export type TerminalPort = {
  taskAgent(
    hostId: string,
    handle: string,
    worktreeId: string | null,
    agent: string,
  ): { local: TerminalSessionPort; binding: { handle: string; sessionId: string; incarnation: string } }
}
const refused = (code: 400 | 403 = 400) =>
  new LookupError(code, 'Choose an idle agent in a Pitter terminal on this device.')
export function localCaller(caller: CliCaller, hostId: string) {
  if (!caller.local || caller.external || caller.hostId !== hostId) throw refused(403)
}
function check(
  port: TerminalPort | undefined,
  hostId: string,
  handle: string,
  worktreeId: string | null,
  agent: string,
  stop = false,
) {
  if (!port) throw refused()
  const target = port.taskAgent(hostId, handle, worktreeId, agent)
  const {
    local,
    binding: { sessionId },
  } = target
  const session = local.list(hostId).find((s) => s.sessionId === sessionId)
  if (
    !session ||
    session.agent !== agent ||
    session.worktreeId !== worktreeId ||
    session.status !== (stop ? 'working' : 'idle')
  )
    throw refused()
  const snapshot = local.snapshot(hostId, sessionId)
  if (
    snapshot.working !== stop ||
    snapshot.queue?.messages.length ||
    snapshot.items.some((i) => i.approval?.state === 'pending' || i.ask?.state === 'pending')
  )
    throw refused()
  return target
}
export function bindTerminal(
  port: TerminalPort | undefined,
  tasks: TaskStore,
  q: CliTaskStart,
  place: { hostId: string; id: string },
  caller: CliCaller,
  sender?: string,
) {
  localCaller(caller, place.hostId)
  if (!q.terminal || q.worktreeId !== place.id || q.fresh || q.model || q.effort) throw refused()
  const { binding } = check(port, place.hostId, q.terminal, place.id, q.agent)
  if (
    binding.sessionId === sender ||
    binding.sessionId === q.from.me ||
    tasks.all().some((t) => t.hostId === place.hostId && t.sessionId === binding.sessionId && !isOver(t.state))
  )
    throw refused()
  return binding
}
export async function terminalWrite(
  port: TerminalPort | undefined,
  t: SavedTask,
  stop: boolean,
  authorize: () => void,
) {
  const { hostId, sessionId, terminal, worktreeId, agent, round } = t
  if (
    !terminal ||
    !worktreeId ||
    t.owner.hostId !== hostId ||
    t.owner.sessionId === sessionId ||
    t.external ||
    t.permissionMode
  )
    throw refused()
  const verify = () => {
    const { binding, local } = check(port, hostId, terminal.handle, worktreeId, agent, stop)
    if (
      binding.sessionId !== sessionId ||
      terminal.sessionId !== sessionId ||
      binding.incarnation !== terminal.incarnation
    )
      throw refused()
    authorize()
    return local
  }
  const local = verify()
  const message = { hostId, sessionId, text: round.text, requestId: round.sendId ?? round.requestId }
  try {
    if (stop) return local.stopAutomation(message)
    await local.submitAutomation(message, () => {
      if (verify() !== local) throw refused()
    })
  } catch (error) {
    if (error instanceof LookupError) throw error
    throw refused()
  }
}
