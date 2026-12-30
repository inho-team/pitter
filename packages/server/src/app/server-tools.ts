import { meterAgents } from './meter-agents.js'
import { localWork } from '../agents/local-work.js'
import videoPipeline from '../../../../docs/video-production/data/pipeline.json' with { type: 'json' }
import { gpuDesktop } from '../video/gpu-desktop.js'
import { BotHomes } from '../channels/bot-home.js'
import { ChannelService } from '../channels/channels.js'
import { chat } from '../channels/channel-chat.js'
import { KnowledgeService, type KnowledgeFiles } from '../knowledge/knowledge.js'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { videoFile } from '../video/project-path.js'
import { join } from 'node:path'
import { ExecutionGrants } from '../remote/execution-grants.js'
import { deviceRoutes } from './forward-routes.js'
import type { PageConsole } from '../browser/browser-host.js'
import { BrowserService } from '../browser/browser.js'
import { BrowserError } from '../browser/browser-url.js'
import { publicArticle } from '../knowledge/public-article.js'
import { BrowserAgents } from '../browser/browser-agent.js'
import { LentTabs } from '../browser/browser-lent.js'
import { BrowserScreens } from '../browser/browser-screen.js'
import { BrowserUploads } from '../browser/browser-uploads.js'
import { RemotePicker } from '../browser/browser-pick-at.js'
import { BrowserSessions } from '../browser/browser-sessions.js'
import { ComputerControl } from '../computer/computer-control.js'
import { ComputerLinks } from '../computer/computer-links.js'
import { HeldFiles } from '../agents/agent-files.js'
import { DeviceService } from '../devices/devices.js'
import { CliLookup } from '../callers/cli-lookup.js'
import { isPitterTerminal } from '../shared/terminal-id.js'
import { PhoneFit, type FitEvent } from '../terminals/phone-fit.js'
import { VideoService } from '../video/video.js'
import { SceneService } from '../scenes/scenes.js'
import {
  type AgentSummary,
  type BrowserSnapshot,
  type ComputerSnapshot,
  memberOf,
  parseTicketKey,
  type BrowserSend,
} from '@pitter/protocol'
import { readSettings } from '../hosts/settings-routes.js'
import { type PitterServerOptions, phoneSettings } from './server-options.js'
import type { ServerServices } from './server-services.js'
import type { ServerWorkflows } from './server-workflows.js'
export type ServerTools = ReturnType<typeof createServerTools>
export function createServerTools(
  opts: PitterServerOptions,
  services: ServerServices,
  flows: ServerWorkflows,
  port: () => number,
  listeningPorts: () => number[],
) {
  const {
    deps,
    logs,
    log,
    store,
    hosts,
    teams,
    tickets,
    workflows,
    botTools,
    terminals,
    relay,
    watcher,
    saved,
    usage,
  } = services
  const { approvals, runner, alerter } = flows
  const phoneFit = new PhoneFit({
    resize: (hostId, terminalId, size) => terminals.fit(hostId, terminalId, size),
    settings: () => phoneSettings(store),
    log,
    ...(opts.phoneMinuteMs ? { minuteMs: opts.phoneMinuteMs } : {}),
  })
  const devices = new DeviceService({
    local: (id) => !!hosts.localProjects(id),
    deps,
    connection: (id) => hosts.connection(id),
    log,
    ...(opts.scrcpyJarPath ? { scrcpyJarPath: opts.scrcpyJarPath } : {}),
  })
  // Orca also reports fit changes on some stream versions. Deduplicate at the relay.
  phoneFit.on('fit', ({ hostId, terminalId, cols, rows }: FitEvent) => {
    if (!isPitterTerminal(terminalId) && cols && rows) relay.size(hostId, terminalId, cols, rows)
  })
  const { browserRoutes, forwards, executionTunnels } = deviceRoutes(
    hosts,
    deps,
    () => [...pitterPorts(opts, port), ...listeningPorts()],
    new ExecutionGrants(store, opts.secrets),
  )
  const browser = new BrowserService({
    memoryPolicy: () => readSettings(store),
    store,
    ...(opts.browser ? { host: opts.browser } : {}),
    readDoc: (doc, a, signal) => {
      const h = hosts.gitFor(doc.hostId)
      return h.files.docChunk(h.conn, doc.worktreeId, a, signal)
    },
    routes: browserRoutes,
    pitterPorts: () => pitterPorts(opts, port),
  })
  browser.on('pages', (snap: BrowserSnapshot) => alerter.onSpaces(snap.spaces))
  browser.on('pages', (snap: BrowserSnapshot) => logs.keepPages(snap.pages.map((p) => p.id)))
  browser.on('console', (id: string, m: PageConsole) => logs.page(id, m))
  const ticketOf = (key: string | undefined) => {
    const n = key === undefined ? undefined : parseTicketKey(key)
    return n ? tickets.snapshot().tickets.find((t) => t.number === n) : undefined
  }
  const assigneeOf = (key: string | undefined) => {
    const id = ticketOf(key)?.assigneeId
    return id ? teams.snapshot().members.find((m) => m.id === id) : undefined
  }
  /** The session where the assignee works on that ticket. A session opened by a workflow comes first; otherwise the assignee's main conversation. */
  const ticketSession = (key: string) => {
    const member = assigneeOf(key)
    const runs = workflows.snapshot().runs.filter((r) => r.ticketId === ticketOf(key)?.id)
    const works = runs.flatMap((r) => r.sessions?.findLast((s) => s.memberId === member?.id) ?? [])
    return works.at(-1) ?? member?.session
  }
  const deliver = (hostId: string, id: string, text: string, requestId: string) => {
    const message = { id, text, requestId }
    const local = localWork(hosts, hostId)
    return local ? local.sendToAgent(message) : deps.sendToAgent(hosts.connection(hostId), message)
  }
  const browserSessions = new BrowserSessions({
    local: () => hosts.summaries().find((h) => h.isLocal)?.id,
    root: (hostId, me) => hosts.agentRoot(hostId, me),
    isChat: (hostId, sessionId) => !!watcher.find(hostId, sessionId),
    assignee: ticketSession,
    send: deliver,
    changed: () => {
      browser.refresh()
      video.refresh()
    },
    log,
  })
  const browserAgents = new BrowserAgents({
    ...articleOptions(opts.knowledge),
    browser,
    store,
    session: (me) => browserSessions.of(me),
    resumed: (s) => void browserSessions.tell(s),
    // The member the session is tied to, or else the ticket's assignee.
    who: ({ me, ticket }) => {
      const at = browserSessions.of(me)
      const bound = at && memberOf(teams.snapshot().members, at)
      return (bound ?? assigneeOf(ticket))?.name
    },
  })
  const lentTabs = new LentTabs(browser)
  const files = new HeldFiles()
  const uploads = new BrowserUploads(browser, join(opts.dataDir, 'browser-uploads'), (ids) => files.take(ids))
  const screens = new BrowserScreens(browser, browserAgents, lentTabs, uploads)
  const picker = new RemotePicker(browser, browserAgents, lentTabs)
  const sendPicked = sendSelection(services)
  const lookup = new CliLookup(hosts, log)
  const computerLinks = new ComputerLinks(store, hosts, deps, log)
  const computer = new ComputerControl({
    dataDir: opts.dataDir,
    approvals,
    guard: opts.computerGuard,
    links: computerLinks,
    lookup,
    computer: computerLinks.computer,
    root: (hostId, me) => hosts.agentRoot(hostId, me),
    chats: {
      has: (hostId, sessionId) => isChat(watcher.find(hostId, sessionId)),
      ready: (hostId) => watcher.ready(hostId),
    },
    tell: async ({ hostId, sessionId }, text) => void (await deliver(hostId, sessionId, text, randomUUID())),
    log,
  })
  observeControl(computer, services, flows)
  const video = new VideoService({
    gpu: gpuDesktop(opts.dataDir, opts.cliBundle, opts.videoEngine, log, opts.daemonNode),
    pipeline: videoPipeline,
    store,
    engine: opts.videoEngine,
    studioDir: join(opts.dataDir, 'video', 'studio'),
    themesDir: join(opts.dataDir, 'video', 'themes'),
    session: (me) => browserSessions.of(me),
    ...(opts.videoSpawn ? { spawn: opts.videoSpawn } : {}),
    log,
  })
  const scenes = new SceneService({ store, dir: join(opts.dataDir, 'scenes'), kitDir: opts.sceneKit, log })
  const knowledge =
    opts.knowledge &&
    new KnowledgeService({
      // As the user decided, ask Claude, in a new session for every question.
      ai: (prompt, signal) => chat({ engine: 'claude' }, '', prompt, signal, teams.profiles.get('claude')),
      ...opts.knowledge,
      store,
      dataDir: opts.dataDir,
      takeFile: (id) => files.take([id])[0]!,
      log,
    })
  void knowledge?.start()
  const channels = new ChannelService({
    outcomes: {
      video,
      approvals,
      lang: opts.alertLang,
      revision: episodeRevision,
    },
    detached: saved.detached,
    inventory: { hosts, base: deps.defaultBaseRef, create: deps.createWorktree },
    turnContext: (owner, session) => teams.turnContext(owner, session),
    toolGuide: (memberId) => botTools.guide(memberId),
    ...(opts.botsDir ? { homes: new BotHomes({ dir: opts.botsDir, hosts, deps, teams }) } : {}),
    tasks: () => saved.all(),
    asks: (t) => watcher.find(t.hostId, t.sessionId)?.status === 'attention',
    workflows,
    runner,
    teams: () => teams.snapshot().teams,
    store,
    hosts,
    deps,
    members: () => teams.snapshot().members,
    allowed: (host, engine) => usage.preflight(host, engine) === 'ok',
  })
  observeChannels(services, channels)
  return {
    executionTunnels,
    forwards,
    phoneFit,
    devices,
    browserRoutes,
    browser,
    browserAgents,
    lentTabs,
    files,
    screens,
    picker,
    sendPicked,
    lookup,
    computerLinks,
    computer,
    video,
    scenes,
    knowledge,
    channels,
  }
}
export const isChat = (s: AgentSummary | undefined) => !!s && s.terminalId === undefined

function pitterPorts(opts: PitterServerOptions, port: () => number) {
  return [
    port(),
    opts.externalPort ?? 47801,
    opts.cloudflarePort ?? 47802,
    opts.cliPort ?? 47803,
    opts.assistantPort ?? 47804,
  ].filter((p) => p > 0)
}

function articleOptions(files: KnowledgeFiles | undefined) {
  return files ? { article: publicArticle({ file: files.reader, spawn: files.spawnReader }) } : {}
}

function observeControl(computer: ComputerControl, { watcher }: ServerServices, { alerter, botName }: ServerWorkflows) {
  watcher.on('agents', (hostId: string) => computer.onAgents(hostId))
  computer.on('computer', ({ asks }: ComputerSnapshot) =>
    alerter.onComputer(asks, ({ hostId, sessionId }) => {
      const s = watcher.find(hostId, sessionId)
      return s && (botName(s) ?? s.title)
    }),
  )
}

function sendSelection({ hosts, watcher, deps, agents }: ServerServices) {
  /** Sends an element picked in the browser to an open chat. */
  return async ({ hostId, sessionId, text, images = [] }: BrowserSend) => {
    if (!watcher.find(hostId, sessionId))
      throw new BrowserError('session_gone', 'That chat is closed or does not exist.')
    const local = localWork(hosts, hostId)
    if (local) {
      hosts.router?.check(hostId, sessionId)
      const files = images.map((base64, i) => ({
        name: `pitter-page-${i + 1}.png`,
        bytes: Buffer.from(base64, 'base64'),
      }))
      return local.sessions.send(
        { v: 1, type: 'agent.send', hostId, sessionId, text, reqId: randomUUID(), files: files.map((f) => f.name) },
        () => files,
      )
    }
    if (images.length && !hosts.capabilities(hostId).includes('agent-session.attachments.v1'))
      throw new BrowserError('no_images', 'orca on this device cannot receive chat images. Send it without the image.')
    const paths: string[] = []
    for (const [i, base64] of images.entries()) {
      const name = `pitter-page-${i + 1}.png`
      paths.push(await deps.uploadAgentImage(hosts.connection(hostId), { sessionId, name, base64 }))
    }
    await agents.send(hostId, sessionId, text, paths)
  }
}

function observeChannels(
  { usage, deps, hosts, teams, watcher, store, sessions }: ServerServices,
  channels: ChannelService,
) {
  const ledger = usage.ledger
  if (ledger) {
    const describe = meterAgents(ledger, deps, hosts, teams, watcher, channels)
    sessions?.meter(ledger, describe)
  }
  store.replica.onChange((kinds) => {
    if (kinds.has('rooms') || kinds.has('messages')) channels.reloadHistory()
  })
}

function episodeRevision(episode: string) {
  return createHash('sha256')
    .update(readFileSync(videoFile(episode, 'episode.json')))
    .digest('hex')
}
