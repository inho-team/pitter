import type { ServerMessage } from '@pitter/protocol'

export type Frame = string | Extract<ServerMessage, { type: 'terminal.size' }>
