import type { ProfileRef } from '../hosts/local-profile-files.js'
import { LocalTerminals, type Delivery, type LocalTerminalOptions } from './local-terminals.js'
import { AgentProgram, ResumeArgv, TerminalCommand, type TerminalLaunch } from '@pitter/protocol'
import { TerminalResume } from './terminal-resume.js'
import type { TerminalStreamHandle } from '@pitter/core-runtime/terminal-stream'
import type { DaemonLinks } from '../hosts/daemon-links.js'
import type { DaemonConnection, DaemonStreamSink } from '../hosts/daemon-connection.js'
import type { HostsService } from '../hosts/hosts-service.js'
import { DaemonRequestFailed } from '../shared/errors.js'
import { isDaemonTerminal, bareTerminalId, isSshTerminal, isSshHost, TERMINAL_PREFIX } from '../shared/terminal-id.js'
import { ChildNotes } from './child-notes.js'
import { Drafts } from '../shared/terminal-draft.js'

type Size = { cols: number; rows: number }
type FitResult = { mode: 'mobile-fit' | 'desktop-fit' } & Size

/** The size wanted for a daemon terminal. While a phone is watching, the phone size comes first. */
type Wanted = { desktop?: Size; phone?: Size; before?: Size; applied?: Size }

/** Owner of terminals Pitter runs directly. Daemon connections and SSH connections have this shape. */
type Owner = Pick<DaemonConnection, 'state' | 'open' | 'resize' | 'closeSession'> & {
  readonly sessions: readonly (Size & { id: string; alive: boolean })[]
  input(id: string, data: string, automatic?: 'reply' | 'note', check?: () => void): void
}
/** SSH terminals. hostId is `ssh:<connection id>`. */
export type SshOwners = {
  host(hostId: string): Owner
  on(event: 'sessions', fn: (hostId: string) => void): unknown
}

export type TerminalsOptions = {
  hosts: HostsService
  daemons: DaemonLinks
  local?: LocalTerminalOptions
  ssh?: SshOwners
}

/** Only a refused message is known to be missing from the terminal. The others may have arrived. */
const UNDELIVERED: Record<Exclude<Delivery, 'delivered'>, string> = {
  agent_blocked:
    'The agent is waiting for an approval or an answer, so your message was not typed. Open the terminal and respond first.',
  agent_prompt_stalled:
    'The agent has not started on your message yet. It may already be in the terminal, so read the screen before sending it again.',
  unconfirmed: 'Check the terminal before sending your message again.',
}

const key = (hostId: string, terminalId: string) => `${hostId}\u0000${terminalId}`
const same = (a: Size | undefined, b: Size) => a?.cols === b.cols && a.rows === b.rows
/** The daemon does not accept sizes below 2 columns by 2 rows. */
const atLeast2 = ({ cols, rows }: Size): Size => ({ cols: Math.max(2, cols), rows: Math.max(2, rows) })
const sizeOf = ({ cols, rows }: Size): Size => ({ cols, rows })

/**
 * The daemon and SSH know only one size, so the desktop and phone sizes are remembered here.
 */
export class Terminals {
  agents?: import('./agent-terminals.js').AgentTerminals
  private pane(host: string, id: string) {
    return isDaemonTerminal(id) ? this.agents?.find(host, bareTerminalId(id)) : undefined
  }
  readonly drafts = new Drafts()
  private readonly wanted = new Map<string, Wanted>()

  private readonly notes = new Map<string, ChildNotes>()

  async preference(host: string, terminal: string, setting: 'keep' | 'detectTitle', enabled: boolean) {
    const daemon = this.source(host)
    if (!daemon || !isDaemonTerminal(terminal)) throw new Error('A daemon terminal is required.')
    await daemon.preference(bareTerminalId(terminal), setting, enabled)
  }

  setParent(host: string, child: string, parent: string | null) {
    const daemon = this.source(host)
    if (
      !daemon ||
      daemon.state !== 'connected' ||
      !isDaemonTerminal(child) ||
      (parent !== null && !isDaemonTerminal(parent))
    )
      throw new Error('Terminal notes require a connected daemon.')
    let notes = this.notes.get(host)
    if (!notes) {
      notes = new ChildNotes(
        host,
        this.drafts,
        (id, text) => this.input(host, id, text, 'note'),
        () => this.opts.hosts.emit('tree', host),
      )
      this.notes.set(host, notes)
    }
    notes.set(bareTerminalId(child), parent === null ? null : bareTerminalId(parent), daemon.sessions)
  }

  private localOwner?: LocalTerminals
  private local(hostId: string) {
    const { hosts, local } = this.opts
    if (!local) return
    const projects = hosts.localProjects(hostId)
    if (!projects) return
    return (this.localOwner ??= new LocalTerminals(
      local,
      (id) => projects.root(id),
      (agent, provider) => hosts.localSessions?.providerBusy?.(hostId, agent, provider) ?? false,
      () => {
        const sessions = this.localOwner?.sessions ?? []
        this.notes.get(hostId)?.update(sessions)
        hosts.localTerminalsChanged(hostId, sessions)
        this.refresh(hostId, false)
      },
    ))
  }

  async detach() {
    this.agents?.dispose()
    await this.localOwner?.detach()
  }

  readonly resume: TerminalResume
  constructor(private readonly opts: TerminalsOptions) {
    this.resume = new TerminalResume(
      (host) => this.source(host),
      (host, command, start) => this.exclusive(host, command, start),
    )
    opts.hosts.localTerminals = async (host) => [
      ...(this.agents?.list(host) ?? []),
      ...((await this.local(host)?.list()) ?? []),
    ]
    opts.hosts.parentOf = (host, id) => this.notes.get(host)?.parent(id)
    opts.daemons.on('sessions', (host) => {
      if (opts.hosts.localProjects(host)) return
      this.notes.get(host)?.update(opts.daemons.get(host)?.sessions ?? [])
      this.refresh(host, false)
    })
    opts.daemons.on('state', (host) => {
      if (opts.hosts.localProjects(host)) return
      this.refresh(host, true)
      if (opts.daemons.get(host)?.state === 'connected') return
      this.notes.get(host)?.clear()
      this.notes.delete(host)
    })
    opts.ssh?.on('sessions', (hostId) => this.refresh(hostId, false))
  }

  private source(hostId: string) {
    if (this.opts.hosts.localProjects(hostId)) return this.local(hostId)
    const daemon = this.opts.daemons.get(hostId)
    return daemon?.terminals ? daemon : undefined
  }

  async sessions(hostId: string) {
    if (this.opts.hosts.localProjects(hostId)) return this.opts.hosts.localTerminals?.(hostId) ?? []
    const daemon = this.source(hostId)
    if (!daemon) return []
    if (daemon.state !== 'connected')
      throw new DaemonRequestFailed('unreachable', 'Could not connect to the Pitter daemon')
    return daemon.sessions
  }

  async history(hostId: string, terminalId: string, limit: number) {
    const p = this.pane(hostId, terminalId)
    if (p) return p.screen.history(limit)
    const source = this.source(hostId)
    if (!source || !isDaemonTerminal(terminalId)) throw new Error('Terminal history is unavailable.')
    return source.history(bareTerminalId(terminalId), limit)
  }

  async open(hostId: string, worktreeId: string): Promise<string> {
    return this.create(hostId, worktreeId)
  }

  private readonly starting = new Set<string>()

  private async active(host: string, agent: string, providerId: string) {
    const owner = this.source(host)
    if (!owner || owner.state !== 'connected') throw new Error('Could not check the running terminals.')
    const list = owner instanceof LocalTerminals ? await owner.list(true) : owner.sessions
    return list.some((s) => s.alive && s.resume?.[0] === agent && s.resume[2] === providerId)
  }

  async providerBusy(host: string, agent: string, providerId: string) {
    if (!this.opts.local && this.opts.hosts.localProjects(host)) return false
    const running = await this.active(host, agent, providerId)
    return running || this.starting.has(JSON.stringify([host, agent, providerId]))
  }

  private async exclusive(host: string, command: ResumeArgv, start: () => Promise<string>) {
    const [agent, , providerId] = command
    const id = JSON.stringify([host, agent, providerId])
    const busy = () => new Error('This conversation is already open in a terminal.')
    if (this.starting.has(id)) throw busy()
    this.starting.add(id)
    try {
      if (await this.active(host, agent, providerId)) throw busy()
      return await start()
    } finally {
      this.starting.delete(id)
    }
  }

  async launch(hostId: string, worktreeId: string, command: TerminalCommand, profile?: ProfileRef): Promise<string> {
    const spec = TerminalCommand.parse(command)
    const resume = ResumeArgv.safeParse(spec).data
    const start = () => this.create(hostId, worktreeId, spec, profile)
    return resume ? this.exclusive(hostId, resume, start) : start()
  }

  async launchAgent(
    host: string,
    worktree: string,
    input: { agent: string; text: string; model?: string | undefined; effort?: string | undefined },
    profile?: ProfileRef,
  ): Promise<TerminalLaunch> {
    const { agent, text, model, effort } = input
    const program = AgentProgram.parse({ agent, model, effort })
    const owner = this.local(host)
    if (!owner || !text.trim() || text.length > 256 * 1024 || /[\p{Cc}]/u.test(text.replace(/[\n\t\r]/g, '')))
      throw new Error('Check the message and try again.')
    const terminalId = await this.launch(host, worktree, program, profile)
    const result = await owner.deliver(bareTerminalId(terminalId), text).catch(() => 'unconfirmed' as const)
    if (result === 'delivered') return { terminalId, delivered: true }
    const warning = UNDELIVERED[result]
    return { terminalId, delivered: false, warning, ...(result === 'unconfirmed' ? {} : { reason: result }) }
  }

  private async create(hostId: string, worktreeId: string, command?: TerminalCommand, profile?: ProfileRef) {
    const { hosts } = this.opts
    const daemon = this.source(hostId)
    if (daemon instanceof LocalTerminals)
      return (
        TERMINAL_PREFIX + (await daemon.create(worktreeId, hosts.terminalShell(hostId), command, undefined, profile)).id
      )
    if (profile !== undefined) throw new Error('Open this chat on the computer that owns the profile.')
    if (!daemon || daemon.state !== 'connected')
      throw new DaemonRequestFailed('not_linked', 'Could not connect to the Pitter daemon')
    // Use only a directory the daemon advertised. Never derive a path from the request.
    const cwd = daemon.sessions.find((s) => TERMINAL_PREFIX + s.cwd === worktreeId)?.cwd
    if (!cwd || (daemon.platform === 'win32' && !/^[A-Za-z]:[\\/]/.test(cwd)))
      throw new Error('The worktree could not be found')
    const { shell, posix, wslDistro } = hosts.terminalShell(hostId)
    const session = await daemon.create({
      cwd,
      worktreeId,
      cols: 80,
      rows: 24,
      ...(command ? { command } : {}),
      ...(posix ? { posix } : {}),
      ...(wslDistro ? { wslDistro } : {}),
      ...(shell ? { windowsShell: shell } : {}),
    })
    return TERMINAL_PREFIX + session.id
  }

  async openStream(
    hostId: string,
    terminalId: string,
    _size: Size & { observe?: boolean },
    sink: DaemonStreamSink,
  ): Promise<TerminalStreamHandle> {
    const p = this.pane(hostId, terminalId)
    if (p) return this.agents!.open(p, sink)
    return this.owner(hostId, terminalId).open(bareTerminalId(terminalId), sink)
  }

  async input(
    hostId: string,
    terminalId: string,
    data: string,
    kind: 'human' | 'automatic' | 'note' | 'cli' = 'human',
    check?: () => void,
  ): Promise<void> {
    const write = async () => {
      check?.()
      const p = this.pane(hostId, terminalId)
      if (p) {
        if (kind === 'human') await this.agents!.input(p, data, check)
        return
      }
      await this.owner(hostId, terminalId).input(
        bareTerminalId(terminalId),
        data,
        kind === 'human' || kind === 'cli' ? undefined : kind === 'note' ? 'note' : 'reply',
        check,
      )
    }
    if (kind !== 'human') return write()
    await this.drafts.human(hostId, terminalId, data, write)
  }

  /** The size of the desktop screen. */
  async viewport(hostId: string, terminalId: string, cols: number, rows: number): Promise<void> {
    await this.local(hostId)?.list()
    this.want(hostId, terminalId).desktop = atLeast2({ cols, rows })
    await this.apply(hostId, terminalId)
  }

  async fit(hostId: string, terminalId: string, size: Size | 'restore'): Promise<FitResult> {
    await this.local(hostId)?.list()
    const w = this.want(hostId, terminalId)
    if (size !== 'restore') {
      const { phone, before } = w
      w.before ??= w.applied ?? this.sessionSize(hostId, terminalId)
      const wanted = (w.phone = atLeast2(size))
      try {
        await this.apply(hostId, terminalId)
      } catch (e) {
        // If kept, this size would be sent again every time a desktop attaches.
        if (w.phone === wanted) Object.assign(w, { phone, before })
        throw e
      }
      return { mode: 'mobile-fit', ...wanted }
    }
    const back = w.desktop ?? w.before
    if (!back) throw new Error('The size to restore is unknown')
    w.phone = undefined
    await this.apply(hostId, terminalId)
    w.before = undefined
    return { mode: 'desktop-fit', ...back }
  }

  async close(hostId: string, terminalId: string): Promise<void> {
    const p = this.pane(hostId, terminalId)
    if (p) this.agents!.close(p)
    else await this.owner(hostId, terminalId).closeSession(bareTerminalId(terminalId))
    this.drafts.clear(hostId, terminalId)
  }

  private find(hostId: string): Owner | LocalTerminals | undefined {
    return isSshHost(hostId) ? this.opts.ssh?.host(hostId) : this.source(hostId)
  }

  private owner(hostId: string, terminalId: string): Owner | LocalTerminals {
    const daemon = this.find(hostId)
    if (isSshHost(hostId) ? !isSshTerminal(terminalId) : !isDaemonTerminal(terminalId))
      throw new Error('Could not read the terminal')
    if (!daemon) throw new DaemonRequestFailed('not_linked', 'No Pitter daemon is connected on this device')
    return daemon
  }

  private want(hostId: string, terminalId: string): Wanted {
    const k = key(hostId, terminalId)
    const w = this.wanted.get(k) ?? {}
    this.wanted.set(k, w)
    return w
  }

  private sessionSize(hostId: string, terminalId: string): Size | undefined {
    const pane = this.pane(hostId, terminalId)
    if (pane) return sizeOf(pane)
    const s = this.find(hostId)?.sessions.find((x) => x.id === bareTerminalId(terminalId))
    return s && sizeOf(s)
  }

  /** Sends the wanted size to the daemon. If it is disconnected or not in the list yet, refresh fits it later. */
  private async apply(hostId: string, terminalId: string): Promise<void> {
    const w = this.want(hostId, terminalId)
    const size = w.phone ?? w.desktop ?? w.before
    const pane = this.pane(hostId, terminalId)
    if (pane) {
      if (size && !same(w.applied, size)) {
        this.agents!.resize(pane, size.cols, size.rows)
        w.applied = size
      }
      return
    }
    const daemon = this.owner(hostId, terminalId)
    const alive = daemon.sessions.some((s) => s.id === bareTerminalId(terminalId) && s.alive)
    if (!size || !alive || daemon.state !== 'connected' || same(w.applied, size)) return
    w.applied = size
    try {
      await daemon.resize(bareTerminalId(terminalId), size.cols, size.rows)
    } catch (e) {
      if (w.applied === size) w.applied = undefined
      if (daemon.state === 'connected') throw e
    }
  }

  private refresh(hostId: string, reconnected: boolean): void {
    const daemon = this.find(hostId)
    if (daemon && daemon.state !== 'connected') return
    for (const [k, w] of this.wanted) {
      const [host, terminalId] = k.split('\u0000') as [string, string]
      if (host !== hostId) continue
      if (this.pane(hostId, terminalId)) continue
      if (!daemon?.sessions.some((s) => s.id === bareTerminalId(terminalId))) {
        this.wanted.delete(k)
        continue
      }
      // Another Pitter may have changed the size while disconnected. The list received on reattaching has the current size.
      if (reconnected) w.applied = this.sessionSize(hostId, terminalId)
      // If it fails, it is fitted again on the next size change or reconnect.
      void this.apply(hostId, terminalId).catch(() => undefined)
    }
  }
}
