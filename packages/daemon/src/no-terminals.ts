import { DaemonError } from './errors.js'
import type { SessionManager } from './session-manager.js'

/** An entry point with only what `Connection` uses on the terminal side. */
export type TerminalPort = Pick<
  SessionManager,
  | 'preference'
  | 'history'
  | 'list'
  | 'onChange'
  | 'create'
  | 'attach'
  | 'write'
  | 'resize'
  | 'close'
  | 'detach'
  | 'destroy'
>

const REFUSED = 'This daemon does not handle terminals'

/** For daemons that handle only the screen, without a terminal host. The list is always empty, and requests to create or control terminals are refused. */
export function noTerminals(): TerminalPort {
  const refuse = (): never => {
    throw new DaemonError('terminals_off', REFUSED)
  }
  return {
    list: () => [],
    onChange: () => () => undefined,
    create: async () => refuse(),
    attach: async () => refuse(),
    history: refuse,
    preference: refuse,
    write: refuse,
    resize: async () => refuse(),
    close: async () => refuse(),
    detach: async () => undefined,
    destroy: () => undefined,
  }
}
