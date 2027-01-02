import { clientFrame } from '../shared/phone-frame.js'
import { TerminalChat } from './terminal-chat.js'
import { watchDevices } from '../remote/remote.js'
import { screenAttention } from './attention-ws.js'
import type { WsOptions, WsIdentity } from './ws-options.js'
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import {
  ClientMessage,
  type BrowserSnapshot,
  type ComputerSnapshot,
  type HostSummary,
  type KnowledgeServerMessage,
  type NotesSnapshot,
  type ServerMessage,
  type TeamsSnapshot,
  type TerminalForegroundEvent,
  type TicketsSnapshot,
  type SceneSnapshot,
  type VideoSnapshot,
  type WorkflowsSnapshot,
} from '@pitter/protocol'
import { WebSocketServer, type WebSocket } from 'ws'
import { handleAgent } from './agent-ws.js'
export { resumeCommand } from './agent-resume.js'
import { deviceSocket } from '../devices/device-ws.js'
import { browserSocket } from '../browser/browser-ws.js'
import { toApiError } from '../shared/http.js'
import { Leaders, ViewerControl } from './viewer-control.js'
import { type FitEvent } from '../terminals/phone-fit.js'
import type { Viewer } from '../terminals/terminal-relay.js'
import { ProjectAccessDenied } from '../shared/errors.js'
import { isSshTerminal, TERMINAL_PREFIX } from '../shared/terminal-id.js'
import { screenSocket } from '../computer/screen-ws.js'
export type { WsOptions, WsIdentity } from './ws-options.js'

const observerAllowed = new Set(['terminal.attach', 'terminal.detach', 'terminal.watchChat', 'terminal.unwatchChat'])

function checkTerminalAccess(opts: WsOptions, who: WsIdentity, m: ClientMessage, control: ViewerControl) {
  // Phone-size notices carry the terminal id, so knowing the id must not be enough to attach to a production server.
  if (who.kind === 'device' && 'terminalId' in m && m.terminalId && isSshTerminal(m.terminalId))
    if (!opts.connections?.allows(m.terminalId, who.id))
      throw new Error('This terminal opens only after the admin lock is opened.')
  return !(
    'terminalId' in m &&
    m.terminalId &&
    'hostId' in m &&
    m.hostId &&
    control.observer({ hostId: m.hostId, terminalId: m.terminalId }) &&
    !observerAllowed.has(m.type)
  )
}

function subscribeConnections(opts: WsOptions, device: boolean, send: (m: ServerMessage) => void) {
  const stopDevices = opts.remote && watchDevices(opts.remote, device, send)
  const onConnections = () => send({ v: 1, type: 'connections.changed' })
  opts.connections?.on('changed', onConnections)
  const onTransfers = () => send({ v: 1, type: 'transfers.changed' })
  opts.transfers?.on('changed', onTransfers)
  return () => {
    stopDevices?.()
    opts.connections?.off('changed', onConnections)
    opts.transfers?.off('changed', onTransfers)
  }
}

function subscribeTeams(teams: WsOptions['teams'], send: (m: ServerMessage) => void) {
  const onTeams = (snap: TeamsSnapshot) => send({ v: 1, type: 'teams.changed', ...snap })
  const onLive = (change: import('@pitter/protocol').LiveChange) => send({ v: 1, type: 'live.changed', ...change })
  teams.on('live.changed', onLive)
  teams.on('teams', onTeams)
  onTeams(teams.snapshot())
  const unsubscribeMaintenance = teams.maintenance?.subscribe(send)
  return () => {
    teams.off('live.changed', onLive)
    teams.off('teams', onTeams)
    unsubscribeMaintenance?.()
  }
}

function heartbeatFor(ws: WebSocket) {
  // Also clean up connections whose close event never arrives because the network was cut.
  let alive = true
  ws.on('pong', () => {
    alive = true
  })
  const heartbeat = setInterval(() => {
    if (ws.readyState !== ws.OPEN) return
    if (!alive) return ws.terminate()
    alive = false
    ws.ping()
  }, 20000)
  heartbeat.unref()
  ws.once('close', () => clearInterval(heartbeat))
}

/**
 * Accepts upgrades on /api/v1/ws, /api/v1/device-ws, /api/v1/browser-ws and /api/v1/screen-ws. All four routes
 * check authentication (one-use ticket) and Origin (when a browser sends it) the same way, and all are closed with 4401 when the device is revoked.
 */
export function createWsHandler(opts: WsOptions) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 })
  // Revoking a device disconnects its open screens.
  const deviceSockets = new Map<string, Set<WebSocket>>()

  // Daemon connections made for each screen. On revoke, cut them without waiting for the web side to answer the close.
  const daemonScreens = new WeakMap<WebSocket, WebSocket>()

  const reject = (socket: Duplex, status: number, text: string) => {
    socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
    socket.destroy()
  }

  const handleUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const devicePath = url.pathname === '/api/v1/device-ws' && opts.devices !== undefined
    const browserPath = url.pathname === '/api/v1/browser-ws' && opts.screens !== undefined
    const screenPath = url.pathname === '/api/v1/screen-ws'
    if (url.pathname !== '/api/v1/ws' && !devicePath && !browserPath && !screenPath)
      return reject(socket, 404, 'Not Found')
    const who = req.headers.authorization ? undefined : opts.authorize(req, url)
    if (!who) return reject(socket, 401, 'Unauthorized')
    const origin = req.headers.origin
    if (origin !== undefined && !opts.allowedOrigins().includes(origin)) {
      opts.log('WebSocket refused: other origin')
      return reject(socket, 403, 'Forbidden')
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      // An oversized message or broken frame closes only this connection (ws closes it). Without a listener it would raise an exception for the whole server.
      ws.on('error', () => undefined)
      if (who.kind === 'device') trackDevice(deviceSockets, who.id, ws)
      const q = url.searchParams
      const gone = () => revoked.has(ws)
      const check = (token?: string) => who.kind === 'local' || opts.canExecute?.(who.id, token) === true
      if (devicePath)
        deviceSocket(ws, opts.devices!, q.get('session'), gone, who.kind === 'device', q.get('h264') === '1', check)
      else if (browserPath) {
        const device = who.kind === 'device' ? who.id : undefined
        const files = q.get('files') === '1'
        browserSocket(ws, opts.screens!, q.get('page'), gone, q.get('cursor') === '1', device, files, check)
      } else if (screenPath) {
        const host = q.get('host') ?? ''
        const open = () => {
          const daemon = protectedScreen(opts, ws, host)
          if (daemon) daemonScreens.set(ws, daemon)
          return daemon
        }
        screenSocket(ws, open, gone, undefined, opts.computer, host, check)
      } else session(ws, who)
    })
  }

  // Socket of a revoked device. Messages that arrive before the close completes are not accepted either.
  const revoked = new WeakSet<WebSocket>()

  const leaders = new Leaders()
  const session = (ws: WebSocket, who: WsIdentity) => {
    // A registered device always attaches as a phone regardless of screen width (so it does not move the desktop viewport).
    const deviceId = who.kind === 'device' ? who.id : null
    const device = deviceId !== null
    let closed = false
    const connected = () => !closed && !revoked.has(ws) && ws.readyState === ws.OPEN
    const viewer = socketViewer(ws, connected)
    const { send } = viewer

    let stopAsks: (() => void) | undefined
    let stopWork: (() => void) | undefined
    const onHosts = (hosts: HostSummary[]) => send({ v: 1, type: 'hosts.changed', hosts })
    const onTree = (hostId: string) => send({ v: 1, type: 'tree.changed', hostId })
    const onForeground = (event: TerminalForegroundEvent) => send(event)
    const attention = screenAttention(opts, who, send)
    const { onAgents } = attention
    const onTickets = (snap: TicketsSnapshot) => send({ v: 1, type: 'tickets.changed', ...snap })
    opts.tickets.on('tickets', onTickets)
    const onNotes = (snap: NotesSnapshot) => send({ v: 1, type: 'notes.changed', ...snap })
    opts.notes.on('notes', onNotes)
    const onWorkflows = (snap: WorkflowsSnapshot) => send({ v: 1, type: 'workflows.changed', ...snap })
    opts.workflows.on('workflows', onWorkflows)
    const onNotice = (text: string) => send({ v: 1, type: 'workflow.notice', text })
    opts.workflows.on('notice', onNotice)

    const stopAlerts = opts.approvals?.watch((requests) => send({ v: 1, type: 'approvals.changed', requests }), !device)
    const { browser, computer, video, knowledge } = opts
    const onPages = (snap: BrowserSnapshot) =>
      send({
        v: 1,
        type: 'browser.changed',
        ...(device ? { available: snap.available, pages: [], spaces: snap.spaces } : snap),
      })
    browser?.on('pages', onPages)
    const onComputer = (snap: ComputerSnapshot) => send({ v: 1, type: 'computer.changed', ...snap })
    computer?.on('computer', onComputer)
    const onVideo = (snap: VideoSnapshot) => send({ v: 1, type: 'video.changed', ...snap })
    video?.on('video', onVideo)
    const scenes = opts.scenes
    const onScenes = (snap: SceneSnapshot) => send({ v: 1, type: 'scenes.changed', ...snap })
    scenes?.on('scenes', onScenes)
    const onKnowledge = (m: KnowledgeServerMessage) => send(m)
    knowledge?.on('knowledge', onKnowledge)
    const stopConnections = subscribeConnections(opts, device, send)
    const mail = device ? undefined : opts.mail
    const onMail = () => send({ v: 1, type: 'mail.changed' })
    mail?.on('changed', onMail)
    // Send the device's connection state before the empty session list caused by unsubscribing.
    opts.hosts.prependListener('hosts', onHosts)
    opts.hosts.on('tree', onTree)
    opts.hosts.on('terminal.foreground', onForeground)
    const stopScreen = opts.watcher.watchScreen(onAgents)
    onHosts(opts.hosts.summaries())
    // A reattached screen also gets the teams and members that changed while it was disconnected.
    const unsubscribeTeams = subscribeTeams(opts.teams, send)
    onTickets(opts.tickets.snapshot())
    onNotes(opts.notes.snapshot())
    const onReviews = () => send({ v: 1, type: 'reviews.changed', reviews: opts.prWatch?.snapshot() ?? [] })
    if (opts.prWatch) {
      opts.prWatch.on('change', onReviews)
      onReviews()
    }
    onWorkflows(opts.workflows.snapshot())
    if (browser) onPages(browser.snapshot())
    if (computer) onComputer(computer.snapshot())
    if (video) onVideo(video.snapshot())
    if (scenes) scenes.sendInitial(onScenes)
    if (knowledge) onKnowledge(knowledge.message())
    for (const h of opts.watcher.hosts()) {
      onAgents(h, opts.watcher.list(h), opts.watcher.available(h))
      void opts.watcher.reconcile(h)
    }

    const terminal = terminalHandler(opts, viewer, who, leaders, connected)
    heartbeatFor(ws)
    ws.on('message', (raw) => {
      if (revoked.has(ws) || ws.readyState !== ws.OPEN) return
      let frame: ReturnType<typeof clientFrame>
      try {
        frame = clientFrame(raw, (token) => deviceId === null || opts.canExecute?.(deviceId, token) === true)
      } catch (e) {
        send({ v: 1, type: 'error', code: 'bad_request', message: `Unknown message: ${(e as Error).message}` })
        return
      }
      const { message: parsed, guard } = frame
      if (parsed.type === 'connection.probe') return send({ v: 1, type: 'connection.alive' })
      void handle(parsed, guard).catch((e) => terminal.fail(e, 'reqId' in parsed ? parsed.reqId : undefined))
    })

    const handle = async (m: ClientMessage, guard: () => void) => {
      if (!terminal.allows(m)) return
      guard()
      if (m.type.startsWith('terminal.')) return terminal.handle(m, guard)
      switch (m.type) {
        case 'maintenance.action':
          opts.teams.maintenance.act(m)
          return send({ v: 1, type: 'agent.done', reqId: m.reqId })
        case 'asks.watch':
          stopAsks?.()
          stopAsks = m.on && !closed ? opts.asks.watch((asks) => send({ v: 1, type: 'asks.changed', asks })) : undefined
          return
        case 'work.watch':
          stopWork?.()
          stopWork =
            m.on && !closed ? opts.work.watch((cards) => send({ v: 1, type: 'work.changed', cards })) : undefined
          return
        default:
          await attention.handle(m, () =>
            handleAgent(opts, viewer, m, deviceId, () => {
              guard()
              return connected()
            }),
          )
      }
    }

    ws.on('close', () => {
      closed = true
      unsubscribeTeams()
      opts.tickets.off('tickets', onTickets)
      opts.prWatch?.off('change', onReviews)
      opts.notes.off('notes', onNotes)
      opts.workflows.off('workflows', onWorkflows)
      opts.workflows.off('notice', onNotice)
      attention.close()
      stopAlerts?.()
      browser?.off('pages', onPages)
      video?.off('video', onVideo)
      scenes?.off('scenes', onScenes)
      knowledge?.off('knowledge', onKnowledge)
      stopConnections()
      mail?.off('changed', onMail)
      computer?.off('computer', onComputer)
      opts.hosts.off('hosts', onHosts)
      opts.hosts.off('tree', onTree)
      opts.hosts.off('terminal.foreground', onForeground)
      stopScreen()
      terminal.close()
      opts.agents.detachAll(viewer)
      stopAsks?.()
      stopWork?.()
    })
  }

  return {
    handleUpgrade,
    closeDevice: (id: string) => {
      for (const ws of deviceSockets.get(id) ?? []) {
        revoked.add(ws)
        ws.close(4401, 'device revoked')
        daemonScreens.get(ws)?.terminate()
        // Soon disconnect clients that do not answer the close (do not wait for the ws default of 30 seconds).
        setTimeout(() => ws.terminate(), 1000).unref()
      }
      deviceSockets.delete(id)
    },
    // Disconnect open screen sockets too (closing the ws server does not close connected clients).
    close: () => {
      for (const c of wss.clients) c.terminate()
      wss.close()
    },
  }
}

async function quick(
  opts: WsOptions,
  m: Extract<ClientMessage, { type: 'terminal.quick' }>,
  send: (m: ServerMessage) => void,
) {
  const { hostId, reqId, add, change } = m
  if (add && change) throw new Error('Only one command can be changed at a time.')
  const library = opts.hosts.preferencesFor(hostId).quick
  const convert = (
    id: string,
    { repoId, ...item }: import('@pitter/protocol').TerminalQuickCommand,
  ): import('@pitter/protocol').QuickCommand => {
    const projectId = repoId ?? null
    return item.kind === 'shell' ? { ...item, id, projectId, kind: 'terminal' } : { ...item, id, projectId }
  }
  const result = add
    ? await library.change({ before: null, next: convert(crypto.randomUUID(), add) })
    : change
      ? await library.change({
          before: convert(change.id, change.before),
          next: change.after ? convert(change.id, change.after) : null,
        })
      : await library.get()
  const commands = result.items.map(({ projectId, ...item }): import('@pitter/protocol').SavedQuickCommand => {
    const project = projectId ? { repoId: projectId } : {}
    return item.kind === 'terminal' ? { ...item, ...project, kind: 'shell' } : { ...item, ...project }
  })
  send({ v: 1, type: 'terminal.quickResult', hostId, reqId, commands })
}

function localPreference(
  opts: WsOptions,
  m: Extract<ClientMessage, { type: 'terminal.preference' | 'terminal.parent' }>,
  remote: boolean,
) {
  if (remote) return
  if (m.type === 'terminal.parent') return opts.terminals.setParent(m.hostId, m.terminalId, m.parentId)
  return opts.terminals.preference(m.hostId, m.terminalId, m.setting, m.enabled)
}

function socketViewer(ws: WebSocket, connected: () => boolean): Viewer {
  return {
    send: (message) => {
      if (connected()) ws.send(JSON.stringify(message))
    },
    bufferedAmount: () => ws.bufferedAmount,
  }
}

async function checkPhoneRoot(opts: WsOptions, hostId: string, worktreeId: string, cwd: string) {
  const projects = opts.hosts.localProjects(hostId)
  const root = projects
    ? await projects.root(worktreeId)
    : (await opts.terminals.sessions(hostId)).find((s) => TERMINAL_PREFIX + s.cwd === worktreeId)?.cwd
  if (root !== cwd) throw new ProjectAccessDenied('Choose the project folder again.')
}

function terminalHandler(opts: WsOptions, viewer: Viewer, who: WsIdentity, leaders: Leaders, connected: () => boolean) {
  const device = who.kind === 'device'
  const { send } = viewer
  const fail = (e: unknown, reqId?: string) => {
    const { body } = toApiError(e)
    send({ v: 1, type: 'error', ...(reqId ? { reqId } : {}), ...body })
  }

  const control = new ViewerControl(opts, viewer, leaders, fail)
  const inputGuard = ({ hostId, terminalId }: { hostId: string; terminalId: string }) => {
    if (who.kind !== 'device') return
    return (token?: string) =>
      connected() &&
      !control.observer({ hostId, terminalId }) &&
      opts.canExecute?.(who.id, token) === true &&
      (!isSshTerminal(terminalId) || opts.connections?.allows(terminalId, who.id) === true)
  }
  const onFit = (e: FitEvent) => send({ v: 1, type: 'terminal.fit', ...e })
  opts.phoneFit.on('fit', onFit)
  const conversations = new TerminalChat(opts, viewer, who.kind === 'device' ? who.id : null, connected)
  // Attach generation per terminal. If a detach or disconnect arrives while an attach is waiting, the late attach is dropped.
  const attachGen = new Map<string, number>()

  const unavailable = (reqId: string) =>
    send({
      v: 1,
      type: 'error',
      reqId,
      code: 'bad_request',
      message: 'This action is unavailable for this terminal.',
    })
  const handle = async (m: ClientMessage, guard: () => void) => {
    switch (m.type) {
      case 'terminal.resume':
        return send(await opts.terminals.resume.handle(m, guard))
      case 'terminal.quick':
        return quick(opts, m, send)
      case 'terminal.chat':
        return conversations.handle(m, guard)
      case 'terminal.watchChat':
        return conversations.watch(m)
      case 'terminal.unwatchChat':
        return conversations.detach(m, m.watchId)
      case 'terminal.setPaneTitle': {
        const { hostId, terminalId, reqId } = m
        if (!opts.hosts.localProjects(hostId)) return unavailable(reqId)
        const title = await opts.hosts.terminalTitles.edit(hostId, terminalId, 'paneTitle', m.title, connected)
        return send({ v: 1, type: 'terminal.paneTitle', hostId, terminalId, reqId, title })
      }
      case 'terminal.buffer':
        // History and input modes belong to each viewer.
        return unavailable(m.reqId)
      default:
        return stream(m, guard)
    }
  }
  const stream = async (m: ClientMessage, guard: () => void) => {
    switch (m.type) {
      case 'terminal.open': {
        if (device && m.cwd !== undefined) {
          await checkPhoneRoot(opts, m.hostId, m.worktreeId, m.cwd)
          if (!connected()) return
        }
        guard()
        const terminalId = await opts.terminals.open(m.hostId, m.worktreeId)
        send({ v: 1, type: 'terminal.opened', reqId: m.reqId, hostId: m.hostId, terminalId })
        return
      }
      case 'terminal.attach': {
        const k = m.hostId + '\0' + m.terminalId
        const gen = (attachGen.get(k) ?? 0) + 1
        attachGen.set(k, gen)
        return control.attach(m, device, () => connected() && attachGen.get(k) === gen)
      }
      case 'terminal.preference':
      case 'terminal.parent':
        return localPreference(opts, m, !!device)
      case 'terminal.restore':
        return opts.phoneFit.restore(m.hostId, m.terminalId)
      case 'terminal.input':
        return control.input(m, inputGuard(m))
      case 'terminal.focus':
        return control.activate(m)
      case 'terminal.resize':
        return control.activate(m, m)
      case 'terminal.detach': {
        const k = `${m.hostId}\u0000${m.terminalId}`
        attachGen.set(k, (attachGen.get(k) ?? 0) + 1)
        conversations.detach(m)
        control.detach(m)
        return
      }
      case 'terminal.bell':
        opts.onBell?.(m.hostId, m.terminalId)
        return
      case 'terminal.close': {
        const k = m.hostId + '\u0000' + m.terminalId
        attachGen.set(k, (attachGen.get(k) ?? 0) + 1)
        conversations.detach(m)
        control.detach(m)
        await opts.terminals.close(m.hostId, m.terminalId)
        if (m.reqId !== undefined) send({ v: 1, type: 'terminal.closed', reqId: m.reqId })
        return
      }
    }
  }
  return {
    handle,
    fail,
    allows: (m: ClientMessage) => checkTerminalAccess(opts, who, m, control),
    close: () => {
      conversations.close()
      control.close()
      opts.phoneFit.off('fit', onFit)
    },
  }
}

function protectedScreen(opts: WsOptions, ws: WebSocket, host: string) {
  if (opts.computer?.hidesScreen(host)) return undefined
  const daemon = opts.daemons.openScreen(host, opts.computer?.masks(host))
  const refresh = (id: string) => {
    if (host === id) daemon?.terminate()
  }
  opts.computer?.on('mask', refresh)
  ws.once('close', () => opts.computer?.off('mask', refresh))
  return daemon
}

function trackDevice(deviceSockets: Map<string, Set<WebSocket>>, id: string, ws: WebSocket) {
  const set = deviceSockets.get(id) ?? new Set()
  set.add(ws)
  deviceSockets.set(id, set)
  ws.once('close', () => {
    set.delete(ws)
    if (set.size === 0 && deviceSockets.get(id) === set) deviceSockets.delete(id)
  })
}
