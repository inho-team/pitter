import { terminalChatTarget, sendTerminalChat, stopTerminalChat, type ReadEntry } from '@pitter/orca-client'
import type { CliTaskStart } from '@pitter/protocol'
import type { HostsService } from '../hosts/hosts-service.js'
import { LookupError } from '../shared/errors.js'
import type { SavedTask } from '../storage/records.js'
import { isOver, type TaskStore } from './task-store.js'

const refused = () => new LookupError(400, 'Choose an idle, verified agent in a Pitter terminal.')
export async function bindTerminal(hosts: HostsService, q: CliTaskStart, hostId: string, probe = terminalChatTarget) {
  const handle = q.terminal
  if (!handle) return
  const capabilities = hosts.capabilities(hostId)
  if (!capabilities.includes('terminal.send-approval-guard.v1') || !capabilities.includes('terminal.agent-id.v1'))
    throw refused()
  const target = await probe(hosts.connection(hostId), handle)
  if (!target || target.status !== 'idle' || target.agent !== q.agent || target.sessionId === q.from.me) throw refused()
  return { handle, sessionId: target.sessionId, incarnation: target.incarnation }
}
export function available(tasks: TaskStore, binding: SavedTask['terminal'], hostId: string) {
  if (binding && tasks.all().some((x) => x.hostId === hostId && x.sessionId === binding.sessionId && !isOver(x.state)))
    throw refused()
}
export async function terminalWrite(hosts: HostsService, t: SavedTask, stop = false) {
  const binding = t.terminal!
  const conn = hosts.connection(t.hostId)
  const connected = () => hosts.connection(t.hostId) === conn
  if (stop) {
    if (!(await stopTerminalChat(conn, binding.handle, binding, t.agent, connected))) throw refused()
    return
  }
  const text = t.round.text.replaceAll('\r\n', '\n')
  if (/\p{Cc}/u.test(text.replaceAll('\n', '').replaceAll('\t', ''))) throw refused()
  await sendTerminalChat(conn, binding.handle, binding, text, connected)
}
export function terminalTurn(entries: ReadEntry[], text: string) {
  const ask = entries.findLast((e) => e.kind === 'message' && e.role === 'user')
  return ask?.kind === 'message' && !ask.shortened && ask.text.trim() === text.replaceAll('\r\n', '\n').trim()
}
