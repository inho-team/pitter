import type { AlertTarget } from '@pitter/protocol'

export type DesktopNotice = { title: string; body: string; tag: string; sessionAlert?: boolean; target?: AlertTarget }
type Notice = { close(): void }
export type DesktopAlertDeps = {
  focused(): boolean
  show(n: { title: string; body: string }, onClick: () => void, onClose: () => void): Notice | void
  open(checksTarget?: string, query?: string): void
}

/** Use the same allowlisted query on cold launch and in the running renderer. */
function queryFor({ assistant, approvalId, run, space, terminal, session, usage }: AlertTarget = {}) {
  if (approvalId) return new URLSearchParams({ approval: approvalId }).toString()
  if (assistant) return 'assistant=1'
  if (usage) return 'usage=1'
  if (space) return new URLSearchParams({ space }).toString()
  if (run) return new URLSearchParams({ run }).toString()
  if (terminal?.hostId && terminal.terminalId)
    return new URLSearchParams({ terminalHost: terminal.hostId, terminal: terminal.terminalId }).toString()
  if (session?.hostId && session.sessionId)
    return new URLSearchParams({ sessionHost: session.hostId, session: session.sessionId }).toString()
  return undefined
}

export function desktopAlerts(d: DesktopAlertDeps): (a: DesktopNotice) => void {
  const pending = new Map<string, { note?: Notice }>()
  return (a) => {
    if (!a.sessionAlert && d.focused()) return
    const target = a.target?.checksTarget
    const checks = typeof target === 'string' && /^[0-9a-f]{64}$/.test(target) ? target : undefined
    const entry: { note?: Notice } = {}
    const previous = pending.get(a.tag)
    pending.set(a.tag, entry)
    previous?.note?.close()
    const clear = () => pending.get(a.tag) === entry && pending.delete(a.tag)
    const click = () => {
      if (clear()) d.open(checks, queryFor(a.target))
    }
    const note = d.show({ title: a.title, body: a.body }, click, clear)
    if (note) entry.note = note
    else clear()
  }
}

export function electronShow(Notification: typeof import('electron').Notification): DesktopAlertDeps['show'] {
  return (n, onClick, onClose) => {
    if (!Notification.isSupported()) return
    const note = new Notification(n)
    note.once('click', onClick)
    note.once('close', onClose)
    note.once('failed', onClose)
    note.show()
    return note
  }
}

export function remoteNotice(n: DesktopNotice): DesktopNotice {
  return {
    title: String(n.title),
    body: String(n.body),
    tag: String(n.tag),
    sessionAlert: n.sessionAlert === true,
    ...(n.target ? { target: n.target } : {}),
  }
}
