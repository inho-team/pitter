import type { ClientMessage, TerminalConversation } from '@pitter/protocol'
import { supportsTerminalChat, terminalConversation } from '../terminals/terminal-chat.js'
import type { WsOptions } from './ws-options.js'

/** Only a submitted turn is a writer. Stop and inspection must still work while it holds the lease. */
export async function dispatchTerminal(
  opts: Pick<WsOptions, 'leases' | 'hosts' | 'deps' | 'files'>,
  conn: Parameters<typeof terminalConversation>[0],
  { hostId, terminalId, action }: Extract<ClientMessage, { type: 'terminal.chat' }>,
  connected: () => boolean,
): Promise<TerminalConversation | null> {
  const caps = opts.hosts.capabilities(hostId)
  if (action.kind !== 'send') return terminalConversation(conn, caps, terminalId, action, connected)
  if (!supportsTerminalChat(caps)) return null
  const current = () => connected() && opts.hosts.connection(hostId) === conn
  const location = async () =>
    (await opts.deps.listTerminals(conn)).find((t) => t.live && t.handle === terminalId)?.worktreeId
  const worktreeId = await location()
  if (!worktreeId || !current()) throw new Error('Open the terminal again before sending.')
  let result: TerminalConversation | null = null
  await opts.leases.terminal({ hostId, worktreeId }, terminalId, current, async () => {
    if ((await location()) !== worktreeId || !current()) throw new Error('The terminal changed. Open it again.')
    result = await terminalConversation(
      conn,
      caps,
      terminalId,
      action,
      current,
      action.files ? opts.files.take(action.files) : [],
    )
  })
  return result
}
