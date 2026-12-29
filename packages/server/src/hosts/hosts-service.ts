import { TerminalImages } from './terminal-images.js'
import { TerminalTitles } from './terminal-titles.js'
import { HostUptime } from './uptime.js'
import { LocalCleanup } from './local-cleanup.js'
import { localSettings } from './local-settings.js'
import { terminalShell } from './shell-settings.js'
import { LocalProjects } from '../projects/local-projects.js'
import { devicePorts } from './device-ports.js'
import { projectPorts, type ProjectPorts } from '../projects/project-ports.js'
import { draftKeys, draftSettings } from './templates.js'
import type { DraftEdit, DraftTarget } from '@pitter/protocol'
import type { ShellChoice, TerminalShellInfo } from '@pitter/protocol'
import { archiveLines } from '../storage/chat-archive.js'
import { hostname } from 'node:os'
import { EventEmitter } from 'node:events'
import type { HostSummary, TreeRepo, TreeTerminal } from '@pitter/protocol'
import { TERMINAL_PREFIX, type DaemonLinks } from './daemon-links.js'
import type { Session } from '@pitter/daemon/protocol'
import type { Store } from '../storage/store.js'
import { HostNotFound } from '../shared/errors.js'
import { localIdentity } from './local-identity.js'

import { previewLink } from '../knowledge/link-preview.js'
import type { AgentSummary } from '@pitter/protocol'

export type OpenAgent = AgentSummary & { kind: 'chat'; workspace: string; repo: string | null }
export class HostsService extends EventEmitter {
  readonly terminalImages = new TerminalImages()
  readonly terminalTitles: TerminalTitles
  parentOf?: (host: string, id: string) => string | undefined
  spend?: (host: string) => Promise<import('@pitter/protocol').UsageSpend[]>
  router?: import('./engine-router.js').EngineRouter
  localSessions?: import('./local-session-port.js').LocalSessionPort
  localTerminals?: (host: string) => Promise<Session[]>
  cleanupRuns?: () => import('@pitter/protocol').WorkflowRun[]
  onCleanupRemoved?: (host: string, id: string) => void
  private cleanup?: LocalCleanup | undefined
  private projects: LocalProjects | undefined
  private ports: ProjectPorts | undefined
  localProjects(id: string) {
    return this.local?.id === id ? this.projects : undefined
  }
  async openLocalProject(path: string) {
    if (!this.projects) throw new Error('This device is unavailable.')
    await this.projects.register(path)
  }
  private local: HostSummary | undefined
  private treeSig?: string | undefined
  private polling = false
  /** Daemon terminal list last announced per device (compared without titles, which change often). */
  private readonly daemonSigs = new Map<string, string>()
  private poller: ReturnType<typeof setInterval> | undefined

  constructor(
    private readonly store: Store,
    private readonly log: (line: string) => void,
    private readonly treePollMs = 5000,
    private readonly daemons?: DaemonLinks,
  ) {
    super()
    this.terminalTitles = new TerminalTitles(store, this)
    daemons?.on('state', () => this.emit('hosts', this.summaries()))
    daemons?.on('sessions', (id) => {
      if (id === this.local?.id) return
      const sig = JSON.stringify(
        this.daemonSessions(id).map((s) => [s.id, s.alive, s.worktreeId, s.keep, s.detectTitle, s.recoveryError]),
      )
      if (sig === (this.daemonSigs.get(id) ?? '[]')) return
      this.daemonSigs.set(id, sig)
      this.emit('tree', id)
    })
  }

  start(): void {
    this.local = {
      ...localIdentity(this.store),
      isLocal: true,
      state: 'connected',
      ...(this.localSessions ? { localChat: true as const } : {}),
    }
    if (this.local) {
      const { id } = this.local
      this.projects = new LocalProjects(
        this.store,
        () => this.emit('tree', id),
        () => this.emit('hidden', id),
      )
      this.cleanup = new LocalCleanup(this.store, this.projects, {
        host: id,
        occupied: async () => {
          const terminals = (await this.localTerminals?.(id)) ?? []
          const chats = this.localSessions?.list(id) ?? []
          return new Set(
            [...terminals.filter((t) => t.alive || t.recoveryError), ...chats].map((t) => t.worktreeId ?? ''),
          )
        },
        runs: () => this.cleanupRuns?.() ?? [],
        failed: () => this.log('Could not save the cleanup report.'),
        removed: (worktree) => {
          this.onCleanupRemoved?.(id, worktree)
          this.moveCard(id, { worktree, status: null })
        },
      })
      this.cleanup.start()
    }
    if (this.local) this.emit('hosts', this.summaries())
    this.poller = setInterval(() => void this.pollTrees(), this.treePollMs)
    this.poller.unref?.()
  }

  stop() {
    const stopped = this.cleanup?.stop()
    this.cleanup = undefined
    if (this.poller) clearInterval(this.poller)
    this.localSessions?.dispose()
    this.local = undefined
    this.projects = undefined
    this.device?.speech.dispose()
    this.device = undefined
    this.ports = undefined
    return stopped
  }

  private readonly uptime = new Map<string, HostUptime>()
  summaries(): HostSummary[] {
    if (!this.local) return []
    const rows: HostSummary[] = [this.withDaemon(this.local)]
    for (const { id, name } of this.daemons?.namedHosts() ?? []) {
      if (id === this.local.id) continue
      const daemon = this.daemons?.get(id)
      if (!daemon) continue
      const uptime = this.uptime.get(id) ?? new HostUptime(this.store, id)
      this.uptime.set(id, uptime)
      const connected = daemon.state === 'connected'
      if (daemon.state !== 'connecting') uptime.observe(connected)
      rows.push(this.withDaemon({ id, name, isLocal: false, state: daemon.state, ...uptime.summary(connected) }))
    }
    for (const [id, history] of this.uptime) {
      if (rows.some((row) => row.id === id)) continue
      history.clear()
      this.uptime.delete(id)
    }
    return rows
  }

  private withDaemon(host: HostSummary): HostSummary {
    const daemon = this.daemons?.get(host.id)
    if (!daemon) return host
    const update = this.daemons?.updateState(host.id)
    return {
      ...host,
      daemon: {
        state: daemon.state,
        ...(daemon.reason ? { reason: daemon.reason } : {}),
        ...(update ? { update } : {}),
        ...(host.isLocal || !daemon.terminals ? { terminals: false as const } : {}),
        ...(daemon.screen && daemon.platform === 'win32' ? { windows: true as const } : {}),
        ...(daemon.screen ? { screen: daemon.screen } : {}),
      },
    }
  }

  archive(signal: AbortSignal) {
    const sessions = this.localSessions
    if (!sessions) throw Error('Chat history is unavailable.')
    return archiveLines(
      this.store,
      this,
      {
        page: async (host, id) => ({
          items: sessions.snapshot(host, id).items,
          providerId: sessions.providerId?.(host, id),
          incomplete: false,
        }),
        image: async (host, id, item, index) => {
          const result = await sessions.image?.(host, id, item.id, index)
          return result?.ok ? result.data : undefined
        },
        terminal: async () => {
          throw Error('Terminal history is unavailable.')
        },
      },
      signal,
    )
  }

  isHidden(id: string, worktreeId: string) {
    return this.localProjects(id)?.isHidden(worktreeId) ?? false
  }
  requireHost(id: string) {
    if (this.local?.id !== id && !this.summaries().some((h) => h.id === id)) throw new HostNotFound(id)
  }
  usageProject(host: string, tree: string) {
    return this.localProjects(host)?.usageProject(tree)
  }

  gitFor(id: string): ProjectPorts {
    const projects = this.localProjects(id)
    if (!projects) throw new HostNotFound(id)
    return (this.ports ??= projectPorts(projects))
  }

  /** The default base branch set by this worktree's repository. null if unknown. */
  async repoOf(id: string, worktreeId: string): Promise<TreeRepo | undefined> {
    return (await this.tree(id)).find((r) => r.kind !== 'krill' && r.worktrees.some((w) => w.id === worktreeId))
  }

  templateFiles?: import('../live/template-files.js').TemplateFiles
  async templates(target: DraftTarget, edit?: DraftEdit) {
    return draftSettings(this.store, await draftKeys(this, target), edit, this.templateFiles?.read())
  }

  async defaultBase(id: string, worktreeId: string, upstream?: string): Promise<string | null> {
    const { repos, worktrees } = await this.worktrees(id)
    const tree = worktrees.find((w) => w.id === worktreeId)
    const repo = repos.find((r) => r.id === tree?.repoId && !r.hidden)
    if (!tree || !repo) return null
    return tree.baseRef || repo.worktreeBaseRef || upstream || null
  }

  previewLink(id: string, url: string, signal: AbortSignal) {
    if (!this.localProjects(id)) throw new HostNotFound(id)
    return previewLink(url, signal)
  }

  private device?: ReturnType<typeof devicePorts>
  private deviceFor(id: string) {
    const projects = this.localProjects(id)
    if (projects)
      return (this.device ??= devicePorts(this.store, projects, () => this.localTerminals?.(id) ?? Promise.resolve([])))
    throw new HostNotFound(id)
  }
  speechFor = this.deviceFor
  usageFor = this.deviceFor
  machineFor = this.deviceFor

  terminalShell(id: string): TerminalShellInfo {
    this.requireHost(id)
    if (this.localProjects(id)) return terminalShell(this.store, id)
    const daemon = this.daemons?.get(id)
    if (!daemon?.terminals) throw new HostNotFound(id)
    return terminalShell(this.store, id, daemon)
  }
  setTerminalShell(id: string, choice: ShellChoice) {
    const info = this.terminalShell(id)
    if (choice.shell && !info.choices.includes(choice.shell)) return undefined
    if (choice.posix && !info.posixShells?.includes(choice.posix.file)) return undefined
    if (choice.wslDistro && !info.supportsWslDistro) return undefined
    this.store.setSetting('terminalShell.' + id, choice.shell || choice.posix ? choice : null)
    return this.terminalShell(id)
  }

  preferencesFor(id: string) {
    const projects = this.localProjects(id)
    if (projects && this.cleanup) return localSettings(this.store, projects, this.cleanup, this.localSessions)
    throw new HostNotFound(id)
  }

  capabilities(id: string): readonly string[] {
    return this.localProjects(id) ? ['agent-session.permission-modes.v1', 'agent-session.attachments.v1'] : []
  }

  private board(id: string) {
    return new Map(this.store.getSetting<[string, import('@pitter/protocol').BoardPosition][]>('workBoard:' + id, []))
  }

  moveCard(hostId: string, { worktree, status, order }: import('@pitter/protocol').WorktreeMove) {
    const board = this.board(hostId)
    const position = status ? { status, order: order ?? Date.now(), updatedAt: Date.now() } : null
    if (position) board.set(worktree, position)
    else if (!board.delete(worktree)) return { position }
    this.store.setSetting('workBoard:' + hostId, [...board])
    this.emit('tree', hostId)
    return { position }
  }

  async tree(id: string): Promise<TreeRepo[]> {
    const local = this.localProjects(id)
    if (local) {
      const [tree, sessions] = await Promise.all([local.tree(), this.localTerminals?.(id)])
      const board = this.board(id)
      for (const repo of tree)
        for (const w of repo.worktrees) {
          if (board.has(w.id)) w.board = board.get(w.id)!
          if (sessions)
            w.terminals = sessions
              .filter((s) => s.worktreeId === w.id && s.cwd === w.rootPath)
              .map((s) => daemonTerminal({ ...this.terminalTitles.apply(s), parent: this.parentOf?.(id, s.id) }))
        }
      const replica = this.store.replica
      if (replica?.identity()) {
        replica.publish('projects', replica.identity(), {
          computer: hostname().slice(0, 128),
          repos: tree
            .slice(0, 5000)
            .map((r) => ({ name: r.name.slice(0, 512), ...(r.group ? { group: r.group.name.slice(0, 1024) } : {}) })),
        })
      }
      return tree
    }
    this.requireHost(id)
    return looseTerminals(this.daemonSessions(id).map((s) => ({ ...s, parent: this.parentOf?.(id, s.id) })))
  }

  async worktrees(id: string) {
    const projects = this.localProjects(id)
    if (!projects) throw new HostNotFound(id)
    return projects.list()
  }

  /** For command lookups: open agents (chats and terminals). */
  async openAgents(id: string): Promise<{ agents: OpenAgent[]; truncated: boolean }> {
    if (this.localSessions && this.localProjects(id)) {
      const { worktrees, repos, truncated } = await this.worktrees(id)
      const agents = this.localSessions.list(id).map((s): OpenAgent => {
        const tree = worktrees.find((w) => w.id === s.worktreeId)
        return {
          ...s,
          kind: 'chat',
          status: s.status === 'unknown' ? 'attention' : s.status,
          workspace: tree?.displayName ?? '',
          repo: repos.find((r) => r.id === tree?.repoId)?.name ?? null,
        }
      })
      return { agents, truncated }
    }
    this.requireHost(id)
    return { agents: [], truncated: false }
  }

  /** For command lookups: turns a running session ID into the conversation ID shown in lists. */
  async agentRoot(id: string, sessionId: string): Promise<string> {
    if (this.localSessions && this.localProjects(id)) return this.localSessions.snapshot(id, sessionId).sessionId
    throw new HostNotFound(id)
  }

  private daemonSessions(id: string): Session[] {
    const daemon = this.daemons?.get(id)
    return daemon?.terminals ? daemon.sessions : []
  }

  private async pollTrees() {
    const host = this.local
    if (!host || this.polling) return
    this.polling = true
    try {
      this.summaries()
      const tree = await this.tree(host.id)
      if (this.local !== host) return
      this.emit('observed', host.id, tree)
      const sig = JSON.stringify(tree)
      if (this.treeSig !== undefined && this.treeSig !== sig) this.emit('tree', host.id)
      this.treeSig = sig
    } catch {
      this.log('Could not refresh the project list.')
    } finally {
      this.polling = false
    }
  }
}

type TreeSession = Session & { paneTitle?: string; parent?: string | undefined }
const daemonTerminal = (s: TreeSession): TreeTerminal => ({
  id: TERMINAL_PREFIX + s.id,
  title: s.title,
  ...(s.paneTitle ? { paneTitle: s.paneTitle } : {}),
  ...(s.keep ? { keep: true } : {}),
  ...(s.detectTitle ? { detectTitle: true } : {}),
  ...(s.recoveryError ? { recoveryError: s.recoveryError } : {}),
  ...(s.parent ? { parentTerminalId: TERMINAL_PREFIX + s.parent } : {}),
  ...(s.alive ? {} : { ended: true as const }),
})

/** Groups daemon terminals that have no worktree to sit in by folder. */
function looseTerminals(sessions: TreeSession[]): TreeRepo[] {
  if (sessions.length === 0) return []
  const folders = [...new Set(sessions.map((s) => s.cwd))]
  return [
    {
      id: 'krill',
      name: 'krill',
      kind: 'krill',
      worktrees: folders.map((cwd) => ({
        id: TERMINAL_PREFIX + cwd,
        branch: '',
        isMain: false,
        displayName: cwd.split(/[\\/]/).findLast((part) => part !== '') ?? cwd,
        terminals: sessions.filter((s) => s.cwd === cwd).map(daemonTerminal),
      })),
    },
  ]
}
