import { uiText } from '../../i18n/server-text.js'
import { trackPromptIdle } from '../prompt-cache.js'
import { paneKey } from '../../terminal/pane-layout.js'
import { type ApiError, BROWSER_PREFS, isRetiredAgent, type ServerMessage } from '@pitter/protocol'
import { syncAssistantTabs } from '../assistant-tab.js'
import { ApiFailure } from '../client.js'
import { appendNotice, noticeOf, syncAgentTitles } from './helpers.js'
import type { StoreContext } from './context.js'

export function connectEvents(ctx: StoreContext) {
  reconnect(ctx)
  function updates(m: ServerMessage) {
    switch (m.type) {
      case 'approvals.changed':
        return ctx.set({ approvals: m.requests })
      case 'maintenance.changed':
        return ctx.set({ maintenance: m.state })
      case 'reviews.changed':
        return ctx.set({ reviews: m.reviews })
      case 'notes.changed':
        return ctx.set({ notes: m.notes })
      case 'tickets.changed':
        ctx.pushed.tickets = true
        ctx.set({ tickets: m.tickets })
        break
      case 'workflows.changed':
        ctx.pushed.workflows = true
        ctx.set({ workflows: m.workflows, runs: m.runs })
        break
      case 'video.changed':
        ctx.pushed.video = true
        ctx.set({ videoJobs: m.jobs, videoStatus: m.status })
        break
      case 'mail.changed':
        return ctx.set({ mailNews: ctx.state.mailNews + 1 })
      case 'scenes.changed':
        ctx.syncScenes(m)
        break
      case 'connections.changed':
        void ctx.ssh.loadConnections()
        if (ctx.state.databases.length || ctx.state.tabs.some((t) => t.kind === 'db-query'))
          void ctx.actions().loadDatabases().catch(ctx.notify)
        break
      case 'transfers.changed':
        ctx.remoteFiles.transfersChanged()
        break
      case 'activity.changed':
        return ctx.set({ activity: m.events })
      case 'alert':
        for (const cb of Array.from(ctx.alertSubs)) cb(m.alert)
        break
      case 'live.changed':
        ctx.notify(uiText(`live.${m.kind}`, { name: m.name }), 'info')
        break
      case 'workflow.notice':
        ctx.notify(m.text, 'info')
        break
      case 'teams.changed':
        ctx.pushed.teams = true
        ctx.setTeams(m)
        return
    }
  }
  function hosts(m: Extract<ServerMessage, { type: 'hosts.changed' }>) {
    ctx.pushed.hosts = true
    const before = new Map(ctx.state.hosts.map((h) => [h.id, h]))
    const agents = { ...ctx.state.agents }
    const agentsAvailable = { ...ctx.state.agentsAvailable }
    for (const id of Object.keys(agents)) {
      const host = m.hosts.find((h) => h.id === id)
      if (!host) {
        ctx.sessionsOf.delete(id)
        delete agents[id]
        delete agentsAvailable[id]
      } else if (host.state !== 'connected') {
        agents[id] = ctx.unknownSessions(agents[id] ?? [])
        ctx.sessionsOf.set(id, agents[id]!)
        agentsAvailable[id] = []
      }
    }
    ctx.set({ hosts: m.hosts, agents, agentsAvailable })
    for (const h of m.hosts) {
      const old = before.get(h.id)
      const orcaUp = h.state === 'connected' && old?.state !== 'connected'
      const daemonUp = h.daemon?.state === 'connected' && old?.daemon?.state !== 'connected'
      if (orcaUp || daemonUp) void ctx.refreshTree(h.id)
    }
  }
  function sessions(m: ServerMessage) {
    switch (m.type) {
      case 'tree.changed':
        void ctx.refreshTree(m.hostId)
        break
      case 'terminal.opened':
        ctx.pendingOpens.get(m.reqId)?.resolve(m.terminalId)
        ctx.pendingOpens.delete(m.reqId)
        break
      case 'computer.changed':
        computer(ctx, m)
        break
      case 'agents.changed': {
        const offline = ctx.state.hosts.some((h) => h.id === m.hostId && h.state !== 'connected')
        // orca가 끊겨도 데몬에서 받은 터미널은 계속 갱신한다.
        const sessions = offline
          ? [
              ...(ctx.sessionsOf.get(m.hostId) ?? []).filter((s) => !s.terminalId),
              ...m.sessions.filter((s) => s.terminalId),
            ]
          : m.sessions
        ctx.sessionsOf.set(m.hostId, trackPromptIdle(ctx.sessionsOf.get(m.hostId) ?? [], sessions, Date.now()))
        const agents = { ...ctx.state.agents, [m.hostId]: ctx.marked(m.hostId, ctx.state.computerAsks) }
        const titled = syncAgentTitles(ctx.state.tabs, m.hostId, sessions)
        ctx.set({
          agents,
          agentsAvailable: {
            ...ctx.state.agentsAvailable,
            [m.hostId]: m.available.filter((id) => !isRetiredAgent(id)),
          },
          // 대화가 있는 비서 탭은 그 세션의 에이전트를 따른다.
          tabs: ctx.state.assistant?.hostId === m.hostId ? syncAssistantTabs(titled, { ...ctx.state, agents }) : titled,
        })
        break
      }
    }
  }
  function results(m: ServerMessage) {
    switch (m.type) {
      case 'agent.toolResult':
      case 'agent.skillsResult':
      case 'agent.commandsResult':
      case 'agent.olderPage':
      case 'terminal.resumeResult':
      case 'terminal.quickResult':
      case 'terminal.bufferDone':
      case 'terminal.paneTitle':
      case 'terminal.conversation':
      case 'agent.created':
      case 'agent.optionsResult':
      case 'agent.terminalLaunched':
      case 'agent.terminalOpened':
      case 'agent.done':
        ctx.pendingAgent.get(m.reqId)?.resolve(m)
        ctx.pendingAgent.delete(m.reqId)
        break
    }
  }
  function errors(m: Extract<ServerMessage, { type: 'error' }>) {
    if (m.reqId) {
      ctx.pendingOpens.get(m.reqId)?.reject(new ApiFailure(m as ApiError))
      ctx.pendingOpens.delete(m.reqId)
      const asked = ctx.pendingAgent.get(m.reqId)
      ctx.pendingAgent.delete(m.reqId)
      // 기다리는 쪽이 알린다. 여기서도 알리면 같은 글이 두 번 뜬다.
      if (asked) {
        asked.reject(new ApiFailure(m as ApiError))
        return
      }
    }
    ctx.set({ notices: appendNotice(ctx.state.notices, noticeOf(m)) })
  }
  const onMessage = (m: ServerMessage) => {
    switch (m.type) {
      case 'browser.changed':
        return browser(ctx, m)
      case 'hosts.changed':
        hosts(m)
        break
      case 'terminal.fit':
        fit(ctx, m)
        break
      case 'terminal.foreground':
        return ctx.updateForeground(m)
      case 'error':
        errors(m)
        break
      case 'tree.changed':
      case 'terminal.opened':
      case 'computer.changed':
      case 'agents.changed':
        sessions(m)
        break
      default:
        if (m.type.startsWith('terminal.') || m.type.startsWith('agent.')) results(m)
        else updates(m)
    }
    if (
      m.type === 'error' ||
      m.type.startsWith('terminal.') ||
      m.type.startsWith('agent.') ||
      m.type === 'hosts.changed'
    )
      for (const l of ctx.terminalListeners) l(m)
  }
  return onMessage
}

function computer(ctx: StoreContext, m: Extract<ServerMessage, { type: 'computer.changed' }>) {
  ctx.set({
    computerGuard: m.guard,
    computerControls: m.controls ?? [],
    computerPaused: m.paused === true,
    computerAsks: m.asks,
    computerUses: m.uses,
    agents: Object.fromEntries(Object.keys(ctx.state.agents).map((id) => [id, ctx.marked(id, m.asks)])),
  })
}

function fit(ctx: StoreContext, m: Extract<ServerMessage, { type: 'terminal.fit' }>) {
  const key = paneKey(m)
  const fits = { ...ctx.state.fits }
  if (m.mode === 'phone')
    fits[key] = {
      mode: 'phone',
      ...(m.cols !== undefined ? { cols: m.cols } : {}),
      ...(m.rows !== undefined ? { rows: m.rows } : {}),
      ...(m.restoreAt !== undefined ? { restoreAt: m.restoreAt } : {}),
    }
  else delete fits[key]
  ctx.set({ fits })
}

function reconnect(ctx: StoreContext) {
  ctx.client.onDisconnect?.(() => {
    if (ctx.state.disconnected) return
    ctx.failRequests()
    for (const [id, list] of ctx.sessionsOf) ctx.sessionsOf.set(id, ctx.unknownSessions(list))
    ctx.set({
      disconnected: true,
      agents: Object.fromEntries(Object.entries(ctx.state.agents).map(([h, list]) => [h, ctx.unknownSessions(list)])),
    })
  })
  ctx.client.onReconnect(() => {
    ctx.set({ mailNews: ctx.state.mailNews + 1 })
    ctx.failRequests()
    ctx.set({ disconnected: false })
    void ctx.ssh.loadConnections()
    if (ctx.state.databases.length || ctx.state.tabs.some((t) => t.kind === 'db-query'))
      void ctx.actions().loadDatabases().catch(ctx.notify)
    for (const h of ctx.state.hosts)
      if (h.state === 'connected' || h.daemon?.state === 'connected') void ctx.refreshTree(h.id)
  })
}

function browser(ctx: StoreContext, m: Extract<ServerMessage, { type: 'browser.changed' }>) {
  // 없으면 쓸 수 있다는 뜻이므로 앞의 값을 잇지 않는다.
  if (window.pitter?.browser)
    ctx.set({
      browserLogin: m.login,
      browserDownloads: m.downloads ?? [],
      browserSearch: m.search ?? 'google',
      browserPrefs: m.prefs ?? BROWSER_PREFS,
      browserProfiles: m.profiles ?? [],
    })
  // 내 탭은 페이지를 보여 줄 수 있는 데스크톱 앱에서만 만든다. 공간은 어디서나 본다.
  ctx.syncBrowser(window.pitter?.browser ? m.pages : [], m.spaces)
}
