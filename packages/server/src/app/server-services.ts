import { retireAccess } from '../storage/upgrade-owner.js'
import { configureMcp } from '../hosts/local-mcp.js'
import { AgentUsage } from '../hosts/agent-usage.js'
import { resolveBotRoot } from '../channels/bot-home.js'
import { LocalSessions } from '../agents/local-session.js'
import { claudeProvider } from '../agents/local-claude.js'
import { antigravityProvider } from '../agents/local-antigravity.js'
import { codexProvider } from '../agents/local-codex.js'
import { ticketProgress } from '../workflows/ticket-progress.js'
import { createAgentViews } from './agent-views.js'
import { createTeamRuntime } from './team-runtime.js'
import { Peers } from '../remote/peers.js'
import { createServerLogger, installProcessErrorLogging } from '../shared/process-errors.js'
import { BotTools } from '../channels/bot-tools.js'
import { join } from 'node:path'
import { AgentStatusWatcher } from '../agents/agent-status.js'
import { terminalAgents } from '../terminals/terminal-agents.js'
import { DaemonLinks } from '../hosts/daemon-links.js'
import { isSshHost } from '../shared/terminal-id.js'
import { ConnectionsStore } from '../connections/connections-store.js'
import { SshTerminals } from '../connections/ssh-terminals.js'
import { RemoteSessions } from '../connections/remote-sessions.js'
import { Transfers } from '../connections/transfers.js'
import { MailService } from '../mail/mail.js'
import { checkpointHosts } from '../git/checkpoint-hosts.js'
import { serverAdapter } from '../orca/adapter.js'
import { openStore } from '../storage/store.js'
import { NotesService } from '../git/notes.js'
import { TicketsService } from '../teams/tickets.js'
import { WorkflowsService } from '../workflows/workflows.js'
import { usageSpend } from './usage-spend.js'
import { EngineRouter } from '../hosts/engine-router.js'
import { type HostSummary } from '@pitter/protocol'
import { TerminalRelay } from '../terminals/terminal-relay.js'
import { Terminals } from '../terminals/terminals.js'
import { localLogcat } from '../devices/local-devices.js'
import { LogError, LogService } from '../devices/logs.js'
import { branchRecorder } from '../git/removed-branches.js'
import { WorktreeService } from '../git/worktree-service.js'
import { readSettings } from '../hosts/settings-routes.js'
import { type PitterServerOptions, PITTER_CLIENT_ID } from './server-options.js'
export type ServerServices = ReturnType<typeof createServerServices>
export function createServerServices(opts: PitterServerOptions, upgrade = false) {
  installProcessErrorLogging()
  const deps = serverAdapter(opts, join(opts.dataDir, 'orca-client'))
  const logs = new LogService({
    logcat: (device, lines) => {
      if (deps.disabled) return localLogcat(device, lines)
      const local = hosts.summaries().find((h) => h.isLocal)
      if (!local) throw new LogError('Choose this computer in Pitter settings.')
      return deps.emulator.logcat(hosts.connection(local.id), device, lines)
    },
  })
  const log = createServerLogger(logs, opts.log)
  const store = openStore(opts.dataDir)
  if (upgrade) {
    try {
      retireAccess(store)
    } catch (error) {
      store.close()
      throw error
    }
  }
  const daemons = new DaemonLinks(store, log, opts.daemonFile)
  const hosts = checkpointHosts(store, deps, log, daemons, opts.dataDir)
  const { teams, live } = createTeamRuntime(store, hosts, opts)
  const tickets = new TicketsService(store, teams)
  const notes = new NotesService(store)
  hosts.on('hosts', (list: HostSummary[]) => notes.keepHosts(list.map((h) => h.id)))
  const workflows = new WorkflowsService(store, {
    team: (id) => teams.team(id),
    member: (id) => teams.member(id),
    people: (ids) => ids.flatMap((id) => teams.snapshot().members.filter((m) => m.id === id)),
  })
  store.replica.onChange((kinds) => {
    if (kinds.has('members') || kinds.has('teams')) teams.reload()
    if (kinds.has('tickets')) tickets.reload()
    if (kinds.has('workflows')) workflows.reload()
  })
  const peers = new Peers(store, opts.secrets, undefined, log)
  const botTools = new BotTools(store, Date.now, (id) => teams.snapshot().members.find((m) => m.id === id)?.name)
  teams.on('memberDeleted', (id: string) => {
    botTools.dropOwner(id)
    tickets.unassign(id)
    workflows.dropOwner('member', id)
  })
  teams.on('teamWorkflow', (id: string) => workflows.retemplate(id))
  teams.on('teamDeleted', (id: string) => workflows.dropOwner('team', id))
  const connections = new ConnectionsStore(store, opts.secrets)
  const ssh = new SshTerminals({ store: connections, log })
  // The screen rereads the list and the open terminals on a single notification.
  connections.on('changed', () => ssh.emit('changed'))
  const remoteFiles = new RemoteSessions(ssh.opener)
  const transfers = new Transfers(store, remoteFiles)
  connections.on('removed', (id) => void transfers.removed(id))
  const fileServices = { opener: ssh.opener, sessions: remoteFiles, transfers }
  const mail = opts.mail && new MailService({ ...opts.mail, store, box: opts.secrets, dataDir: opts.dataDir, log })
  const terminals = new Terminals({
    store,
    deps,
    hosts,
    daemons,
    ssh,
    clientId: PITTER_CLIENT_ID,
    ...(deps.disabled && opts.daemonFile
      ? {
          local: {
            dataDir: opts.dataDir,
            daemonFile: opts.daemonFile,
            daemonNode: opts.daemonNode ?? process.execPath,
          },
        }
      : {}),
  })
  const worktrees = new WorktreeService(
    hosts,
    deps,
    terminals,
    notes,
    branchRecorder(opts.dataDir),
    store,
    () => workflows.snapshot().runs,
  )
  hosts.cleanupRuns = () => workflows.snapshot().runs
  hosts.onCleanupRemoved = (host, id) => notes.dropWorktree(host, id)
  const relay = new TerminalRelay({
    deps,
    connection: (id) => hosts.connection(id),
    clientId: PITTER_CLIENT_ID,
    openStream: (...args) => terminals.openStream(...args),
    onStreamEnd: (hostId, why) => {
      if (why.reason !== 'end' && !isSshHost(hostId))
        hosts.reportFailure(hostId, why.error ?? why.reason ?? 'stream closed')
    },
  })
  if (deps.disabled) configureMcp(store, opts.secrets)
  const sessions = deps.disabled
    ? new LocalSessions({
        onQuota: (host, readings) => hosts.router?.set(host, readings),
        dataDir: opts.dataDir,
        store,
        providers: opts.localProviders ?? [codexProvider(), claudeProvider(), antigravityProvider()],
        resolve: (hostId, worktreeId) => {
          const projects = hosts.localProjects(hostId)
          if (!projects) throw new Error('Choose the project folder again.')
          if (opts.botsDir && worktreeId.startsWith('bot::')) return resolveBotRoot(opts.botsDir, worktreeId)
          return projects.root(worktreeId)
        },
      })
    : undefined
  if (sessions) hosts.localSessions = sessions
  const watcher = new AgentStatusWatcher({
    ...(sessions ? { local: sessions } : {}),
    deps,
    connection: (id) => hosts.connection(id),
    log,
    // State from while it was disconnected is stale, so it is not shown.
    terminals: (id) => {
      const daemon = daemons.get(id)
      return daemon?.state === 'connected' ? terminalAgents(id, daemon.sessions) : []
    },
    // The assistant's own repository is always hidden, but the assistant must be visible.
    hidden: (s) => hosts.isHidden(s.hostId, s.worktreeId) && !teams.assistant.matches(s.hostId, s.sessionId),
  })
  daemons.on('state', (id) => watcher.refresh(id))
  daemons.on('sessions', (id) => watcher.refresh(id))
  hosts.on('hosts', (list) => watcher.sync(list))
  hosts.on('hidden', (id: string) => watcher.rehide(id))
  const views = createAgentViews({ sessions, store, teams, deps, hosts, watcher, log, clientId: PITTER_CLIENT_ID })
  const { agents, suggestions, asks, saved, work, chatImage } = views
  saved.onTicketState = (task) => {
    const ticket = task.ticket && tickets.findKey(task.ticket)
    if (!ticket) return
    if (task.state === 'working') ticketProgress({ tickets, log }, ticket.id, task.id, 'start')
    if (
      task.state === 'done' &&
      !saved.all().some((t) => t.ticket === task.ticket && !['done', 'retried', 'dropped', 'halted'].includes(t.state))
    )
      ticketProgress({ tickets, log }, ticket.id, task.id, 'done')
    if (task.state === 'halted') ticketProgress({ tickets, log }, ticket.id, task.id, 'canceled')
    if (['blocked', 'not_done', 'failed'].includes(task.state))
      ticketProgress({ tickets, log }, ticket.id, task.id, 'failed')
  }
  const usage = new EngineRouter(
    hosts,
    watcher,
    () => readSettings(store).usage,
    log,
    (line, notify) => workflows.emit('notice', line, notify),
  )
  usage.ledger = new AgentUsage(store, (line) => workflows.emit('notice', line, false))
  hosts.router = usage
  hosts.spend = usageSpend(hosts, watcher, deps, saved, teams, workflows)
  return {
    deps,
    logs,
    log,
    store,
    daemons,
    hosts,
    teams,
    live,
    tickets,
    notes,
    workflows,
    peers,
    botTools,
    connections,
    ssh,
    remoteFiles,
    transfers,
    fileServices,
    mail,
    terminals,
    worktrees,
    relay,
    watcher,
    agents,
    suggestions,
    asks,
    saved,
    work,
    chatImage,
    usage,
    sessions,
  }
}
