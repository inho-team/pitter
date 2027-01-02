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
import { HostsService } from '../hosts/hosts-service.js'
import { usageLimits } from '../storage/assistant-rules.js'
import { openStore } from '../storage/store.js'
import { NotesService } from '../git/notes.js'
import { TicketsService } from '../teams/tickets.js'
import { WorkflowsService } from '../workflows/workflows.js'
import { usageSpend } from './usage-spend.js'
import { EngineRouter } from '../hosts/engine-router.js'
import { type HostSummary } from '@pitter/protocol'
import { TerminalRelay } from '../terminals/terminal-relay.js'
import { AgentTerminals } from '../terminals/agent-terminals.js'
import { Terminals } from '../terminals/terminals.js'
import { localLogcat } from '../devices/local-devices.js'
import { LogService } from '../devices/logs.js'
import { branchRecorder } from '../git/removed-branches.js'
import { WorktreeService } from '../git/worktree-service.js'
import { type PitterServerOptions } from './server-options.js'
export type ServerServices = ReturnType<typeof createServerServices>
export function createServerLogging(output?: PitterServerOptions['log']) {
  installProcessErrorLogging()
  const logs = new LogService({ logcat: localLogcat })
  return { logs, log: createServerLogger(logs, output) }
}

export function createServerServices(opts: PitterServerOptions, logging: ReturnType<typeof createServerLogging>) {
  const { log } = logging
  const store = openStore(opts.dataDir)
  try {
    retireAccess(store)
  } catch (error) {
    store.close()
    throw error
  }
  const daemons = new DaemonLinks(store, log, opts.daemonFile, undefined, opts.secrets)
  const hosts = new HostsService(store, log, undefined, daemons)
  const checkpoint = checkpointHosts(hosts, log, opts.dataDir)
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
    hosts,
    daemons,
    ssh,
    ...(opts.daemonFile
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
    notes,
    branchRecorder(opts.dataDir),
    store,
    () => workflows.snapshot().runs,
  )
  hosts.cleanupRuns = () => workflows.snapshot().runs
  hosts.onCleanupRemoved = (host, id) => notes.dropWorktree(host, id)
  const relay = new TerminalRelay({
    openStream: (...args) => terminals.openStream(...args),
    onStreamEnd: (hostId, why) => {
      if (why.reason !== 'end' && !isSshHost(hostId)) log('Terminal stream disconnected.')
    },
  })
  configureMcp(store, opts.secrets)
  const sessions = new LocalSessions({
    monitor: !opts.localProviders,
    resources: (host) => {
      const fleet = opts.fleetInbox
      const seen = fleet?.router.observations(fleet.now?.() ?? Date.now()).find((row) => row.id === host)
      return { build: seen?.build ?? null, device: seen?.device ?? null }
    },
    coordinator: (host, tree, session) => {
      const router = opts.fleetInbox?.router
      if (!router) return false
      const project = hosts.usageProject(host, tree)
      return !!project && router.isCoordinator(project.id, session)
    },
    checkpoint,
    providerBusy: (host, agent, id) => terminals.providerBusy(host, agent, id),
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
  hosts.localSessions = sessions
  terminals.agents = new AgentTerminals(hosts, sessions, store)
  const watcher = new AgentStatusWatcher({
    ...(opts.firstPaint ? { firstPaint: opts.firstPaint } : {}),
    local: sessions,
    hidden: (s) => hosts.isHidden(s.hostId, s.worktreeId) && !teams.assistant.matches(s.hostId, s.sessionId),
    terminals: (id) => {
      const daemon = daemons.get(id)
      return daemon?.state === 'connected' ? terminalAgents(id, daemon.sessions) : []
    },
  })
  daemons.on('state', (id) => watcher.refresh(id))
  daemons.on('sessions', (id) => watcher.refresh(id))
  hosts.on('hosts', (list) => watcher.sync(list))
  hosts.on('hidden', (id: string) => watcher.rehide(id))
  const views = createAgentViews({
    sessions,
    store,
    teams,
    watcher,
    log,
    checkUsage: (h, s) => hosts.router?.check(h, s),
  })
  const { agents, asks, saved, work, chatImage } = views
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
    () => usageLimits(store),
    log,
    (line, notify) => workflows.emit('notice', line, notify),
  )
  usage.ledger = new AgentUsage(
    store,
    (line) => workflows.emit('notice', line, false),
    Date.now,
    (event) => log(JSON.stringify(event)),
  )
  hosts.router = usage
  hosts.spend = usageSpend(hosts)
  return {
    ...logging,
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
    asks,
    saved,
    work,
    chatImage,
    usage,
    sessions,
  }
}
