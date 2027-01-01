import type { Session } from '@pitter/daemon/protocol'
import { sanitizeArgv, type TerminalForegroundEvent, type TreeTerminal } from '@pitter/protocol'
import { TERMINAL_PREFIX } from '../shared/terminal-id.js'

type Details = Pick<TreeTerminal, 'foreground' | 'lastCwd'>

export function terminalForeground({ alive, foreground, lastCwd }: Session): Details {
  return {
    ...(foreground !== undefined
      ? { foreground: alive && foreground ? { ...foreground, argv: sanitizeArgv(foreground.argv) } : null }
      : {}),
    ...(lastCwd !== undefined ? { lastCwd } : {}),
  }
}

export class TerminalForegroundUpdates {
  private readonly byHost = new Map<string, Map<string, Details>>()

  constructor(private readonly emit: (event: TerminalForegroundEvent) => void) {}

  update(hostId: string, sessions: Session[]) {
    const previous = this.byHost.get(hostId) ?? new Map<string, Details>()
    const next = new Map<string, Details>()
    for (const session of sessions) {
      const details = terminalForeground(session)
      if (details.foreground !== undefined || details.lastCwd !== undefined) next.set(session.id, details)
    }
    if (next.size) this.byHost.set(hostId, next)
    else this.byHost.delete(hostId)

    for (const id of new Set([...previous.keys(), ...next.keys()])) {
      const now = next.get(id)
      if (JSON.stringify(now) === JSON.stringify(previous.get(id))) continue
      this.emit({
        v: 1,
        type: 'terminal.foreground',
        hostId,
        terminalId: TERMINAL_PREFIX + id,
        foreground: now?.foreground ?? null,
        ...(now?.lastCwd !== undefined ? { lastCwd: now.lastCwd } : {}),
      })
    }
  }
}
