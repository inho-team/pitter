import { TrendsService } from '../trends/trends-service.js'
import { SessionLeases } from './session-leases.js'
import { ticketPickup } from './ticket-pickup.js'
import { workflowAgentPort } from './workflow-agent-port.js'
import type { ChannelService } from '../channels/channels.js'
import { scheduleTicker } from './schedule-ticker.js'
import { watchLocalWork } from './local-work.js'
import { kibitzerEnabled } from './cli-work.js'
import { startUsageWorker } from '../agents/usage-worker.js'
import { SendReceipts } from '../agents/send-receipts.js'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { VideoService } from '../video/video.js'
import { watchReviews } from '../git/pr-watch.js'
import { dagEvidence } from '../workflows/dag-evidence.js'
import { usageReader } from '../agents/usage-poll.js'
import { WorkflowEngine } from '../workflows/workflow-engine.js'
import { ticketPrompt, type AgentSummary, memberOf, type WorkflowsSnapshot } from '@pitter/protocol'
import { approvalService } from './assistant-approvals.js'
import { PushService } from '../remote/push.js'
import { Alerter } from '../remote/alerts.js'
import { readSettings } from '../hosts/settings-routes.js'
import { type PitterServerOptions } from './server-options.js'
import type { ServerServices } from './server-services.js'
export type ServerWorkflows = ReturnType<typeof createServerWorkflows>
export function createServerWorkflows(
  opts: PitterServerOptions,
  services: ServerServices,
  tools: () => { channels: ChannelService; video: VideoService },
) {
  const { deps, log, store, hosts, teams, tickets, workflows, watcher, agents, usage } = services
  const { mail, asks } = services
  const approvals = approvalService({ hosts }, (id, quick, session) => alerter.onApproval(id, quick, session))
  const port = workflowAgentPort(deps, hosts, agents, teams, watcher)
  const leases = new SessionLeases(store, watcher, tickets.snapshot().tickets, workflows.snapshot().runs)
  const runner: WorkflowEngine = new WorkflowEngine({
    detached: (lease, session) => leases.track(lease, session),
    store,
    approvals,
    evidence: dagEvidence((id) => hosts.gitFor(id)),
    work: (...args) => tools().channels.processWork(...args),
    chat: (m, text, signal) => tools().channels.processChat(m, text, signal),
    allowance: (hostId, engine) => usage.preflight(hostId, engine),
    workflows,
    tickets,
    teams,
    // The video engine is created below. By the time a node runs, it exists.
    video: {
      start: (q) =>
        tools().video.create({ kind: 'render', episode: q.episode, ...(q.final ? { final: true } : {}) }).id,
      wait: async (id, signal) => {
        const job = await tools().video.until(id, signal)
        if (!job) return { status: 'aborted' }
        const said = job.error?.message.trim().split(/\r?\n/).at(-1)
        return { status: job.status as 'done' | 'failed' | 'canceled', ...(said ? { error: said } : {}) }
      },
      cancel: (id) => void tools().video.cancel(id),
    },
    agents: port,
    newId: () => randomUUID(),
    now: Date.now,
    fetch,
    log,
  })
  const push = new PushService({
    approvalPending: (id) => approvals.isPending(id),
    store,
    box: opts.secrets,
    keyDir: join(opts.dataDir, 'push-keys'),
    ...(opts.pushFetch ? { fetch: opts.pushFetch } : {}),
    ...(opts.pushApns ? { apns: opts.pushApns } : {}),
    log,
  })
  const botName = (s: { hostId: string; sessionId: string }) => memberOf(teams.snapshot().members, s)?.name
  const sessionName = (s: AgentSummary) =>
    teams.assistant.owns(s.hostId, s.sessionId) ? teams.assistant.bot.name : (botName(s) ?? s.title)
  const lang = opts.alertLang ?? (() => 'en' as const)
  const alerter = new Alerter({
    assistant: (s) => teams.assistant.owns(s.hostId, s.sessionId),
    tail: async (s) =>
      hosts.localSessions
        ? hosts.localSessions.snapshot(s.hostId, s.sessionId).items.slice(-10)
        : (deps.notificationTail?.(hosts.connection(s.hostId), s.sessionId) ?? []),
    settings: () => readSettings(store),
    push,
    ...(opts.onAlert ? { desktop: opts.onAlert } : {}),
    lang,
    now: Date.now,
    sessionName,
    store,
    botName,
    log,
  })
  agents.onResponse = (kind, target) => alerter.activity.record(kind, target)
  approvals.watch((requests) => alerter.activity.decisions(requests))
  // Baseline: runs already waiting when the server starts are not announced.
  alerter.onWorkflows(workflows.snapshot())
  workflows.on('workflows', (snap: WorkflowsSnapshot) => alerter.onWorkflows(snap))
  workflows.on('notice', (text: string, notify = true) => {
    if (notify) alerter.onNotice(text)
  })
  alerter.watchAgents(hosts, watcher)
  const prWatch = watchReviews(hosts, deps, alerter.onChecks.bind(alerter))
  const stopLocalWork = opts.onLocalWork && watchLocalWork(hosts, watcher, opts.onLocalWork)
  const receipts = new SendReceipts(store)
  let stopUsageWorker: () => void = () => {}
  let usagePoll: ReturnType<typeof setInterval> | undefined
  if (!deps.disabled) {
    stopUsageWorker = startUsageWorker({
      store,
      hosts,
      watcher,
      agents,
      deps,
      receipts,
      log,
      enabled: () => readSettings(store).usage.autoResume === true,
      lang,
      notice: (text) => workflows.emit('notice', text, true),
    })
    const readUsage = usageReader(
      hosts,
      () => readSettings(store).usage.alert80 && (push.has() || !!opts.onAlert),
      () => runner.dag.running() || workflows.list().some((w) => w.on) || kibitzerEnabled(store),
      (id, name, engines) => alerter.onUsage(id, name, engines),
      log,
    )
    usagePoll = setInterval(() => readUsage(), opts.usagePollMs ?? 5 * 60_000)
    usagePoll.unref()
    // When a device attaches or a workflow is turned on, read once without waiting for the next round.
    hosts.on('hosts', () => readUsage(true))
    workflows.on('workflows', () => readUsage(true))
  }
  services.saved.detached = (lease, session) => leases.track(lease, session)
  const running = (id: string) =>
    workflows.snapshot().runs.some((r) => r.ticketId === id && ['running', 'waiting'].includes(r.status))
  runner.recover()
  tickets.on(
    'ticketEvent',
    ticketPickup({
      leases,
      running,
      runner,
      tickets,
      teams,
      port,
      delegate: (ticket, member, dmRef) => {
        const roomId = 'dm:' + member.id
        const threadId = randomUUID()
        tools().channels.act({ kind: 'post', roomId, id: threadId, dmRef, text: ticketPrompt(ticket) }, ticket.id)
        return { roomId, threadId }
      },
      allowed: (h, e) => usage.preflight(h, e) === 'ok',
      log,
    }),
  )
  watcher.on('agents', () => runner.onAgents())
  const trends = new TrendsService(store)
  trends.start(log)
  const stopTicker = scheduleTicker(store, runner, alerter, { calendar: opts.calendar, mail, asks, watcher, tickets })
  return {
    approvals,
    leases,
    runner,
    push,
    botName,
    alerter,
    prWatch,
    usagePoll,
    trends,
    stopTicker: () => {
      trends.stop()
      leases.close()
      stopTicker()
    },
    stopLocalWork,
    stopUsageWorker,
    receipts,
  }
}
