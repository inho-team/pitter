import type { Session } from '@pitter/daemon/protocol'
import type { Store } from '../storage/store.js'
import { ProjectAccessDenied } from '../shared/errors.js'
import { bareTerminalId, isDaemonTerminal } from '../shared/terminal-id.js'

interface TitleHost {
  localProjects(id: string): { root(worktree: string): Promise<string> } | undefined
  localTerminals?: (host: string) => Promise<Session[]>
  emit(event: 'tree', host: string): void
}

type Labels = { title?: string; paneTitle?: string }
const identity = (s: Session) => JSON.stringify([s.id, s.createdAt, s.worktreeId, s.cwd])
const setting = 'terminal.local-titles'
export class TerminalTitles {
  private readonly names: Map<string, Labels>
  constructor(
    private store: Store,
    private hosts: TitleHost,
  ) {
    this.names = new Map(store.getSetting<[string, Labels][]>(setting, []))
  }
  apply(session: Session) {
    return { ...session, ...this.names.get(identity(session)) }
  }
  async edit(host: string, terminal: string, field: keyof Labels, raw: string, allowed = () => true) {
    const { hosts } = this
    const projects = hosts.localProjects(host)
    const refused = () => new ProjectAccessDenied('Choose an open terminal on this device.')
    if (!projects || !isDaemonTerminal(terminal) || raw.length > 1024 || /[\p{Cc}\u2028\u2029]/u.test(raw))
      throw refused()
    const id = bareTerminalId(terminal)
    const find = () => hosts.localTerminals?.(host).then((rows) => rows.find((s) => s.id === id && s.alive))
    const session = await find()
    if (!session?.worktreeId || session.cwd !== (await projects.root(session.worktreeId))) throw refused()
    const current = await find()
    const key = identity(session)
    if (!current || key !== identity(current) || !allowed()) throw refused()
    const labels = { ...this.names.get(key) }
    const value = raw.trim()
    if (value) labels[field] = value
    else delete labels[field]
    if (labels.title || labels.paneTitle) this.names.set(key, labels)
    else this.names.delete(key)
    this.store.setSetting(setting, [...this.names])
    hosts.emit('tree', host)
    return value || null
  }
}
