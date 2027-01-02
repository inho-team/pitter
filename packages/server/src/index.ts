import { mountDebug } from './app/debug-routes.js'
export { GoogleAuthError } from './connections/drive-routes.js'
import { trendRoutes } from './trends/trends-routes.js'
import { mountTimelineAdmin } from './computer/timeline-routes.js'
import { ownProfile } from './storage/upgrade-owner.js'
import { localPreviewPath } from './git/local-preview.js'
import { mountDelegation, removeDelegation } from './tasks/delegation.js'
import { mountTaskBoard } from './tasks/task-board.js'
import { createCliWork } from './app/cli-work.js'
import { assistants } from './external-assistants/runtime.js'
import { assistantAccess } from './external-assistants/access.js'
import { installProcessErrorLogging } from './shared/process-errors.js'
import { startEventLoopStall } from './diagnostics/event-loop-stall.js'
import { knowledgeCliRoutes } from './knowledge/knowledge-cli-routes.js'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { httpTimeouts } from './shared/http-timeouts.js'
import { getRequestListener } from '@hono/node-server'
import { mountWebUi } from './app/web-ui.js'
import { BrowserService } from './browser/browser.js'
import { BrowserAgents } from './browser/browser-agent.js'
import { mountComputerSettingRoutes } from './computer/computer-routes.js'
import { removeCliConnection, writeCliConnection } from './cli/cli-access.js'
import { CliDevices } from './cli/cli-devices.js'
import { mountDaemonRoutes } from './hosts/daemon-routes.js'
import { CliRemote, mountCliDeviceRoutes } from './cli/cli-remote.js'
import { createCliTerminals } from './app/terminal-wait-source.js'
import type { Hono } from 'hono'
import { mountRemoteRoutes } from './app/external.js'
import { mountPastSessions } from './app/past-sessions.js'
import { localCli } from './app/cli-git.js'
import { teamService } from './tasks/team-service.js'
import { DesignChecks } from './design/design-check.js'
import { Captures } from './capture/captures.js'
import { SceneShots } from './scenes/scene-shot.js'
import { CLI_HTTPS_PORT, createTailscale } from './remote/tailscale.js'
import { createWsHandler } from './app/ws.js'
import { CloudflareAccess, mountCloudflareRoutes } from './remote/cloudflare.js'
import { createCloudflared, systemCloudflaredBin } from './remote/cloudflared.js'
export { installProcessErrorLogging }
export { defaultKnowledgeDir } from './knowledge/folder.js'
export type { ReaderSpawn } from './knowledge/reader-process.js'
export { GoogleCalendar, type GoogleAuth } from './schedule/google-calendar.js'
export { CalendarAuthError } from './schedule/calendar.js'

export { restrictFolder } from '@pitter/daemon'
export { terminalsHeld } from './app/server-busy.js'
export { QuarantinedDatabase } from './storage/recovery.js'
export { GameRegistry } from './game/registry.js'
export { GameService } from './game/service.js'
/** Used to check the scrcpy jar that the desktop app ships with. */
export { SCRCPY_JAR_SHA256, defaultScrcpyJarPath } from './devices/scrcpy-asset.js'
export type { BrowserAgents } from './browser/browser-agent.js'
export { ROUTE_HEADER, type RouteFailure, type RouteProxy } from './browser/browser-route.js'
export type { BrowserHost, BrowserHostEvents } from './browser/browser-host.js'
export type { BrowserService } from './browser/browser.js'
export { siteOf } from './browser/browser-site.js'

import type { PitterServerOptions } from './app/server-options.js'
import { createServerLogging, createServerServices, type ServerServices } from './app/server-services.js'
import { createServerWorkflows } from './app/server-workflows.js'
import { createServerTools, isChat, type ServerTools } from './app/server-tools.js'
import { createServerRoutes } from './app/server-routes.js'
import { serverBusy } from './app/server-busy.js'
import { runDaemons } from './app/run-daemons.js'
export { type PitterServerOptions, phoneSettings } from './app/server-options.js'
export type PitterServer = {
  url: string
  port: number
  browser: BrowserService
  browserAgents: BrowserAgents
  openLocalProject?(path: string): Promise<void>
  localPreviewPath(request: unknown): Promise<string | undefined>
  /** Reseals the connection secrets one by one. A secret stays as it is when the callback returns nothing. */
  resealSecrets(reseal: (data: Buffer) => Promise<Buffer | undefined>): Promise<void>
  /** The computer woke up from sleep. */
  wake(): void
  /** Whether closing the server now would interrupt an agent, a task, a transfer or an SSH terminal. */
  busy(): Promise<boolean>
  close(): Promise<void>
}

export async function startPitterServer(opts: PitterServerOptions): Promise<PitterServer> {
  const release = await ownProfile(opts.dataDir, true)
  let stopStalls: (() => void) | undefined
  let logging: ReturnType<typeof createServerLogging> | undefined
  try {
    logging = createServerLogging(opts.log)
    stopStalls = startEventLoopStall({ dataDir: opts.dataDir, log: logging.log, sleepEvents: opts.sleepEvents })
    const owner = await startOwner(opts, createServerServices(opts, logging))
    return {
      ...owner,
      close: async () => {
        try {
          await owner.close()
          release()
        } finally {
          stopStalls?.()
        }
      },
    }
  } catch (error) {
    try {
      stopStalls?.()
      logging?.logs.close()
    } finally {
      release()
    }
    throw error
  }
}
async function startOwner(opts: PitterServerOptions, services: ServerServices): Promise<PitterServer> {
  let port = 0
  const flows = createServerWorkflows(opts, services, () => tools)
  const tools: ServerTools = createServerTools(
    opts,
    services,
    flows,
    () => port,
    () => [external.listeningPort ?? 0, cloudflare.listeningPort ?? 0, cliRemote.listeningPort ?? 0, access.port ?? 0],
  )
  const routes = createServerRoutes(opts, services, flows, tools, () => assistantRuntime)
  const {
    logs,
    log,
    store,
    daemons,
    hosts,
    teams,
    live,
    tickets,
    botTools,
    connections,
    ssh,
    remoteFiles,
    transfers,
    mail,
    terminals,
    worktrees,
    relay,
    watcher,
    saved,
    agents,
    peers,
  } = services
  const { approvals, prWatch, usagePoll, stopUsageWorker, stopTicker, stopLocalWork } = flows
  const {
    phoneFit,
    devices,
    browserRoutes,
    forwards,
    browser,
    browserAgents,
    screens,
    lookup,
    computerLinks,
    computer,
    video,
    scenes,
    knowledge,
    channels,
  } = tools
  const { app, localTickets, wsDeps, external, review, stopApprovals, tailscaleExec, remote } = routes
  // The pitter command uses a different token from the screen. Attach it before static file handling.
  const cliToken = randomBytes(32).toString('hex')
  const cliTerminals = createCliTerminals(hosts, lookup, store, log, { relay, daemons, ssh, terminals })
  const workOptions = { terminals: cliTerminals, hosts, lookup, log, teams, watcher, saved, channels, store }
  const { messaging, tasks, taskWatch, botOf, kibitzer } = createCliWork(workOptions)
  const assistantRuntime = assistants(opts.dataDir, tasks, tickets, log)
  const access = assistantAccess(opts, { store, tasks, tickets, hosts, exec: tailscaleExec, log })
  const agentTeams = teamService(store, saved, tasks, lookup, hosts, agents)
  const cli = {
    drive: routes.drive,
    trendsRoutes: trendRoutes(flows.trends),
    paperTrades: tools.paperTrades,
    knowledgeRoutes: knowledgeCliRoutes(knowledge),
    teamRun: agentTeams.request,
    approvals,
    tickets,
    teams,
    lookup,
    ...messaging,
    tasks,
    terminals: cliTerminals,
    browser: browserAgents,
    computer,
    video,
    scenes: { service: scenes, shots: new SceneShots(scenes, browserAgents) },
    design: new DesignChecks(browserAgents),
    capture: new Captures(browserAgents, { webRoot: opts.webRoot, menus: opts.menus }),
    tools: { service: botTools, botOf },
  }
  const closeDebug = mountDebug(app, { hosts, browser, approvals }, cliToken)
  app.route('/cli/v1', localCli(cli, cliToken, review, worktrees, forwards, kibitzer, log, opts, store, logs))
  const cliDevices = new CliDevices(store, hosts, (id) => daemons.awaitingLogin(id))
  const cliRemote = new CliRemote({
    devices: cliDevices,
    services: cli,
    store,
    tailscale: createTailscale(tailscaleExec, CLI_HTTPS_PORT),
    port: opts.cliPort ?? 47803,
    bundleDir: opts.cliBundle,
    retryMs: opts.cliRetryMs ?? 30_000,
    log,
  })
  const cloudflare = new CloudflareAccess({
    box: opts.secrets,
    store,
    ext: external,
    cloudflared:
      opts.cloudflared ??
      createCloudflared({ bin: systemCloudflaredBin(), log, pidFile: join(opts.dataDir, 'cloudflared.pid') }),
    port: opts.cloudflarePort ?? 47802,
    ...(opts.accessFetch ? { fetch: opts.accessFetch } : {}),
    log,
  })
  // The Mac window and phones use the same admin API. On phones it sits behind the extra lock.
  watcher.on('removed', removeDelegation(saved))
  const mountAdmin = (a: Hono) => {
    mountTimelineAdmin(a, computer.timeline)
    mountTaskBoard(a, tasks, saved)
    mountDelegation(a, saved, (host, id) => isChat(watcher.find(host, id)))
    mountPastSessions(a, { hosts, store, terminals })
    mountRemoteRoutes(a, external, remote)
    mountComputerSettingRoutes(a, computerLinks, computer, a === app)
    mountDaemonRoutes(a, hosts, daemons)
    mountCliDeviceRoutes(a, hosts, cliDevices, cliRemote, a === app)
    mountCloudflareRoutes(a, cloudflare)
    access.mount(a)
  }
  mountLocalSetup(app, wsDeps)
  mountAdmin(app)
  opts.onRoutes?.('local', app.routes)
  external.setAdmin(mountAdmin, cloudflare)
  if (opts.webRoot) mountWebUi(app, opts.webRoot)

  const origins = () => [`http://127.0.0.1:${port}`, `http://localhost:${port}`, ...(opts.extraOrigins ?? [])]
  const ws = createWsHandler({ ...wsDeps, authorize: (_req, url) => localTickets.take(url), allowedOrigins: origins })
  const server = localListener(origins, getRequestListener(app.fetch), ws.handleUpgrade)
  port = await listen(server, opts.port ?? 47800)
  const published = publishCommand(opts.dataDir, port, cliToken, !!agentTeams.request, log)
  live.start()
  hosts.start()
  mail?.start()
  taskWatch.start()
  agentTeams.start()
  const stopDaemons = runDaemons({ links: daemons, store, watcher, log })
  cliDevices.start()
  // The first window does not need the command, which takes a while to publish on Windows.
  if (!opts.firstPaint) await published
  await external.resume()
  peers.start()
  void cloudflare.resume()
  await cliRemote.sync()
  await access.start()
  log(`server started: http://127.0.0.1:${port}`)
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    browser,
    browserAgents,
    openLocalProject: (path: string) => hosts.openLocalProject(path),
    localPreviewPath: (request) => localPreviewPath(hosts, request),
    resealSecrets: async (reseal) => {
      for (const service of [connections, peers, flows.push, cloudflare, daemons]) await service.reseal(reseal)
    },
    wake: () => mail?.wake(),
    busy: () => serverBusy({ ...services, video }),
    close: async () => {
      stopTicker()
      closeDebug()
      flows.alerter.activity.close()
      await forwards.close()
      live.close()
      kibitzer.stop()
      await assistantRuntime?.close()
      await access.close()
      peers.close()
      stopApprovals()
      channels.close()
      mail?.close()
      await transfers.close()
      remoteFiles.close()
      ssh.close()
      await agentTeams.close()
      taskWatch.stop()
      video.close()
      await knowledge?.close()
      computer.close()
      // The screen must finish first so that leftover timers do not read a deleted space.
      screens.close()
      await browserAgents.close()
      await browser.close()
      await browserRoutes.close()
      await published.then(() => removeCliConnection(opts.dataDir, cliToken))
      devices.closeAll()
      logs.close()
      stopUsageWorker()
      clearInterval(usagePoll)
      await phoneFit.closeAll()
      await cloudflare.close()
      await cliRemote.close()
      await external.close()
      watcher.stopAll()
      stopLocalWork?.()
      prWatch.stop()
      await terminals.detach()
      await hosts.stop()
      stopDaemons()
      ws.close()
      await closeHttp(server)
      store.close()
    },
  }
}

function localListener(
  origins: () => string[],
  serveLocal: ReturnType<typeof getRequestListener>,
  upgrade: ReturnType<typeof createWsHandler>['handleUpgrade'],
) {
  // Validate the authority before Hono constructs a URL from it.
  const acceptsHost = (host: string | undefined) =>
    !!host && origins().some((o) => URL.parse(o)?.host === host.toLowerCase())
  const server = createServer(httpTimeouts, (req, res) => {
    if (!acceptsHost(req.headers.host)) {
      res.writeHead(421).end()
      return
    }
    serveLocal(req, res)
  })
  server.on('upgrade', (req, socket, head) => {
    if (!acceptsHost(req.headers.host)) {
      socket.destroy()
      return
    }
    upgrade(req, socket, head)
  })
  return server
}

async function closeHttp(server: ReturnType<typeof createServer>): Promise<void> {
  server.closeAllConnections()
  await new Promise<void>((resolve) => server.close(() => resolve()))
}

async function listen(server: ReturnType<typeof createServer>, first: number): Promise<number> {
  for (let p = first; ; p++) {
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(p, '127.0.0.1', () => {
          server.off('error', reject)
          resolve()
        })
      })
      return (server.address() as AddressInfo).port
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE' || first === 0 || p > first + 50) throw e
    }
  }
}

async function publishCommand(
  dataDir: string,
  port: number,
  cliToken: string,
  hasTeams: boolean,
  log: (message: string) => void,
) {
  try {
    await writeCliConnection(dataDir, {
      v: 1,
      url: `http://127.0.0.1:${port}`,
      token: cliToken,
      ...(hasTeams ? { agentTeam: true as const } : {}),
    })
  } catch (e) {
    // Only the command is unavailable; the app still starts.
    log(
      `could not write the pitter command connection details: ${(e as NodeJS.ErrnoException).code ?? 'unknown error'}`,
    )
  }
}

function mountLocalSetup(
  app: Hono,
  { hosts, watcher }: Pick<import('./app/ws-options.js').WsOptions, 'hosts' | 'watcher'>,
) {
  // The desktop setup guide may recheck its own installed providers. Never expose this on remote or CLI routes.
  app.post('/api/v1/hosts/:id/recheck-agents', async (c) => {
    const id = c.req.param('id')
    if (!hosts.summaries().some((h) => h.id === id && h.isLocal && h.localChat && h.state === 'connected'))
      return c.json({ code: 'not_found', message: 'Connect this computer and try again.' }, 404)
    await watcher.reconcile(id)
    return c.json({ ok: true })
  })
}
