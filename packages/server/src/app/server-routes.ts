import { mountSlots } from '../agents/slot-routes.js'
import { DriveService } from '../connections/drive-service.js'
import { mountDrive } from '../connections/drive-routes.js'
import { mountPaperTrades, type PaperTrades } from '../trading/paper-trades.js'
import { trendRoutes } from '../trends/trends-routes.js'
import { executionRoutes } from './execution-routes.js'
import { assistants } from '../external-assistants/runtime.js'
import { homedir } from 'node:os'
import { WsTickets } from './ws-ticket.js'
import { mountPeerAdmin } from '../remote/peers.js'
import { summarizeMail } from '../channels/mail-summary.js'
import { BrowserImporter } from '../browser/browser-import/index.js'
import { BrowserPicker } from '../browser/browser-pick.js'
import { mountBrowserRoutes } from '../browser/browser-routes.js'
import { mountComputerRoutes } from '../computer/computer-routes.js'
import { mountConnectionRoutes } from '../connections/connection-routes.js'
import { mountRemoteFileRoutes } from '../connections/remote-file-routes.js'
import { configureReports } from '../github/reports.js'
import { mountMailRoutes } from '../mail/mail-routes.js'
import { ExternalAccess, type ExternalOptions } from './external.js'
import { createApi, sessionTokenApiAuth } from './http.js'
import { mountReviewRoutes } from '../git/review-routes.js'
import { type WhoAmI } from '@pitter/protocol'
import { fleetReader } from './fleet-runtime.js'
import { mountFleetInbox } from '../hosts/fleet-inbox.js'
import { mountMachineRoutes } from '../hosts/machine-routes.js'
import { mountLogRoutes } from '../devices/log-routes.js'
import { mountWorktreeRoutes } from '../git/worktree-routes.js'
import { RemoteAccess } from '../remote/remote.js'
import { AdminLock } from '../remote/admin-lock.js'
import { mountAdminLockRoutes } from '../remote/admin-lock-routes.js'
import { createTailscale, systemTailscaleExec } from '../remote/tailscale.js'
import { watchAssistant } from './assistant-approvals.js'
import { mountApprovals, mountPracticeApproval } from '../shared/approvals.js'
import { createWsHandler } from './ws.js'
import { type PitterServerOptions } from './server-options.js'
import type { ServerServices } from './server-services.js'
import type { ServerWorkflows } from './server-workflows.js'
import type { ServerTools } from './server-tools.js'

function mountIntegrations(
  app: ReturnType<typeof createApi>,
  opts: PitterServerOptions,
  { store, log }: Pick<ServerServices, 'store' | 'log'>,
  flows: ServerWorkflows,
  paperTrades: PaperTrades,
) {
  mountPaperTrades(app, paperTrades)
  const drive = opts.drive ? new DriveService(opts.drive, store) : undefined
  mountDrive(app, drive)
  app.route('/api/v1/trends', trendRoutes(flows.trends))
  const reports = configureReports(opts.dataDir, opts.secrets, store, log)
  reports.mount(app)
  return { drive, reports }
}

/** Routes that paired devices get on top of the shared API. */
const deviceTools = (
  execution: ReturnType<typeof executionRoutes>['client'],
  assistantRuntime: () => ReturnType<typeof assistants>,
  paperTrades: PaperTrades,
): NonNullable<ExternalOptions['mountDeviceTools']> => [
  execution,
  (app) => assistantRuntime()?.mount(app),
  (app) => mountPaperTrades(app, paperTrades),
]

export function createServerRoutes(
  opts: PitterServerOptions,
  services: ServerServices,
  flows: ServerWorkflows,
  tools: ServerTools,
  assistantRuntime: () => ReturnType<typeof assistants>,
) {
  const {
    logs,
    log,
    store,
    daemons,
    hosts,
    teams,
    tickets,
    notes,
    workflows,
    botTools,
    connections,
    ssh,
    transfers,
    mail,
    terminals,
    worktrees,
    relay,
    watcher,
    agents,
    asks,
    work,
    chatImage,
    peers,
  } = services
  const { approvals, runner, push, alerter, prWatch } = flows
  const {
    phoneFit,
    devices,
    browser,
    browserAgents,
    lentTabs,
    files,
    screens,
    picker,
    sendPicked,
    computer,
    video,
    scenes,
    knowledge,
    channels,
  } = tools
  const app = createApi(hosts, {
    approveLocalProject: opts.approveLocalProject,
    channels,
    botTools,
    calendar: opts.calendar,
    devices,
    auth: sessionTokenApiAuth(opts.sessionToken),
    store,
    files,
    teams,
    tickets,
    workflows,
    runner,
    chatImage,
    suggestions: (enabled: boolean) => agents.local.setSuggestions(enabled),
    video,
    unityStudio: opts.game?.remote,
    scenes,
    ...(knowledge ? { knowledge } : {}),
  })
  const { drive, reports } = mountIntegrations(app, opts, services, flows, tools.paperTrades)
  const localTickets = new WsTickets()
  localTickets.mount(app, () => ({ kind: 'local' }))
  const remote = new RemoteAccess(store)
  const lock = new AdminLock(store, remote)
  remote.on('revoked', (id: string) => push.dropDevice(id))
  remote.on('revoked', (id: string) => void lentTabs.giveBackAll(id))
  lock.onReset = () => void lentTabs.giveBackAll()
  const wsDeps = {
    ...(tools.homes ? { homes: tools.homes } : {}),
    remote,
    canExecute: (id: string, token?: string) => remote.canExecute(id, lock.isUnlocked(id, token)),
    leases: flows.leases,
    approvals,
    hosts,
    files,
    relay,
    terminals,
    connections: ssh,
    transfers,
    mail,
    agents,
    watcher,
    asks,
    work,
    phoneFit,
    teams,
    tickets,
    notes,
    prWatch,
    workflows,
    devices,
    alerts: alerter,
    onBell: (hostId: string, terminalId: string) =>
      void alerter.onBell({ hostId, terminalId }, async () => {
        const open = ssh.list().find((x) => x.terminalId === terminalId)
        if (open) return { title: connections.get(open.connectionId).name }
        for (const { worktrees } of await hosts.tree(hostId))
          for (const w of worktrees) {
            const at = w.terminals.find((x) => x.id === terminalId)
            if (at) return { worktree: w.displayName, title: at.paneTitle || at.title }
          }
        return {}
      }),
    browser,
    computer,
    video,
    scenes,
    ...(knowledge ? { knowledge } : {}),
    screens,
    daemons,
    log,
  }
  const tailscaleExec = opts.tailscale === undefined ? systemTailscaleExec() : opts.tailscale
  const review = { hosts, notes, agents, prWatch, watcher }
  const stopApprovals = watchAssistant(wsDeps, approvals, (s, item) => alerter.onQuestion(s, item))
  mountApprovals(app, approvals, () => 'local')
  const execution = executionRoutes(services, tools.executionTunnels)
  mountPracticeApproval(app, approvals)
  const external = new ExternalAccess({
    approveLocalProject: opts.approveLocalProject,
    phoneGroup: (base) => peers.phoneGroup(base),
    mountPeers: execution.transport,
    tunnelListener: execution.tunnelListener,
    approvals,
    mountReports: (app, deviceOf) => reports.mount(app, { deviceOf, lock }),
    connections: { store: connections, terminals: ssh, files: services.fileServices },
    mountDeviceTools: deviceTools(execution.client, assistantRuntime, tools.paperTrades),
    botTools,
    channels,
    review,
    calendar: opts.calendar,
    drive,
    store,
    files,
    remote,
    lock,
    hosts,
    worktrees,
    awake: opts.awake,
    logs,
    teams,
    tickets,
    workflows,
    runner,
    chatImage,
    suggestions: (enabled: boolean) => agents.local.setSuggestions(enabled),
    devices,
    push,
    browser: { service: browser, agents: browserAgents, lent: lentTabs, picker, send: sendPicked },
    computer,
    video,
    scenes,
    unityStudio: opts.game?.remote,
    ...(knowledge ? { knowledge } : {}),
    tailscale: createTailscale(tailscaleExec),
    createWs: (authorize, allowedOrigins) => createWsHandler({ ...wsDeps, authorize, allowedOrigins }),
    port: opts.externalPort ?? 47801,
    proxyOrigin: opts.externalProxyOrigin,
    ...(opts.onRoutes ? { onRoutes: opts.onRoutes } : {}),
    ...(opts.webRoot ? { webRoot: opts.webRoot } : {}),
    log,
  })
  app.get('/api/v1/whoami', (c) => c.json({ kind: 'local' } satisfies WhoAmI))
  const externalUrl = async () => (await external.status()).url
  execution.admin(app, externalUrl)
  mountPeerAdmin(app, peers, externalUrl, () => remote.sharePhoneCode())
  mountAdminLockRoutes(app, lock)
  mountWorktreeRoutes(app, worktrees)
  mountSlots(app, hosts)
  mountMachineRoutes(app, hosts)
  if (opts.fleetInbox) mountFleetInbox(app, fleetReader(opts.fleetInbox, hosts, services.sessions))
  mountLogRoutes(app, logs)
  mountReviewRoutes(app, review)
  mountComputerRoutes(app, computer)
  mountConnectionRoutes(app, connections, ssh)
  mountRemoteFileRoutes(app, services.fileServices)
  if (mail)
    mountMailRoutes(
      app,
      mail,
      summarizeMail(() => hosts.router?.refinement()),
    )
  mountBrowserRoutes(app, browser, browserAgents, {
    lent: lentTabs,
    picker: new BrowserPicker(browser, browserAgents),
    ...(opts.browser ? { importer: new BrowserImporter({ browser, home: opts.browsersHome ?? homedir() }) } : {}),
    send: sendPicked,
  })
  return { drive, app, localTickets, wsDeps, external, review, stopApprovals, tailscaleExec, remote }
}
