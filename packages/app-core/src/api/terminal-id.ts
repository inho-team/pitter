/** The first characters of a terminal id tell its origin (same as the server's shared/terminal-id.ts). */
const DAEMON = 'krill:'
const SSH = 'ssh:'

/** A terminal started by the Pitter daemon. */
export const isDaemonTerminal = (terminalId: string) => terminalId.startsWith(DAEMON)
/** A terminal attached to a saved server. */
export const isSshTerminal = (terminalId: string) => terminalId.startsWith(SSH)
export const isSshHost = (hostId: string) => hostId.startsWith(SSH)
/** Only terminals created for an agent session can expose its conversation. */
export const isAgentTerminal = (terminalId: string) =>
  /^krill:agent-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(terminalId)

export const sshHostOf = (connectionId: string) => SSH + connectionId
export const connectionIdOf = (hostId: string) => hostId.slice(SSH.length)
