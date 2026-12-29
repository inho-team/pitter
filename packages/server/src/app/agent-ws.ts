import { localAgent } from './local-agent-ws.js'
import { observeStart, observeOption } from './model-usage.js'
import { readAgent } from './agent-read.js'
import { explain } from '../hosts/engine-router.js'
import type { WsOptions } from './ws-options.js'
import { quickPromptFits, memberOf, composeFirstMessage, profileSection, type ClientMessage } from '@pitter/protocol'
import type { Viewer } from '../terminals/terminal-relay.js'
import { agentPermissionModes } from '@pitter/core-runtime/agent-permissions'
import { withCalls } from './calls.js'
import { sendWithFiles, routedStart } from '../agents/agent-files.js'

type ChoiceSettings = Pick<WsOptions, 'pickWrites' | 'rememberCodex'>
export type AgentWsOptions = ChoiceSettings &
  Pick<WsOptions, 'leases' | 'receipts' | 'hosts' | 'agents' | 'watcher' | 'teams' | 'deps' | 'files' | 'terminals'>

type AgentMessage = Extract<ClientMessage, { type: `agent.${string}` }>
type AgentTarget = ReturnType<typeof agentTarget>
function agentTarget(opts: AgentWsOptions, hostId: string) {
  return { hostId, conn: opts.hosts.connection(hostId), capabilities: opts.hosts.capabilities(hostId) }
}

function rememberChoice(
  opts: AgentWsOptions,
  viewer: Viewer,
  target: AgentTarget,
  sessionId: string,
  model?: string,
  effort?: string,
) {
  const { send } = viewer
  const { conn } = target
  if ((!model && !effort) || !opts.rememberCodex()) return
  const host = target.hostId
  const previous = opts.pickWrites.get(host) ?? Promise.resolve()
  const write = previous
    .then(async () => {
      if (
        !opts.rememberCodex() ||
        opts.teams.assistant.matches(host, sessionId) ||
        opts.teams.snapshot().members.some((m) => m.session?.hostId === host && m.session.sessionId === sessionId)
      )
        return
      if (!model) {
        const { current } = await opts.deps.agentOptions(conn, sessionId)
        if (current.effort !== effort || !current.model) return
        model = current.model
      }
      await opts.deps.rememberCodexPicks(conn, sessionId, model, effort)
    })
    .catch(() =>
      send({
        v: 1,
        type: 'error',
        code: 'settings_write_failed',
        message:
          'Applied to the current conversation, but the choice for the next Codex chat could not be saved on the device.',
      }),
    )
    .finally(() => {
      if (opts.pickWrites.get(host) === write) opts.pickWrites.delete(host)
    })
  opts.pickWrites.set(host, write)
}
async function startTerminal(
  opts: AgentWsOptions,
  viewer: Viewer,
  target: AgentTarget,
  a: Extract<AgentMessage, { type: 'agent.startTerminal' }>,
) {
  const { conn, capabilities } = target
  const { send } = viewer

  if (!capabilities.includes('agent.launch.v2') || !capabilities.includes('agent.launch.surface.v1'))
    throw new Error('This device cannot set where an agent runs. Choose a chat, or update Orca.')
  if (!(await opts.deps.listAgents(conn)).includes(a.agent))
    throw new Error('This agent is not available on this device.')
  const pick = opts.hosts.router?.pick(a.hostId, a.agent, undefined, false, true)
  const { handle, warning } = await opts.deps.startTerminalAgent(conn, a.worktreeId, pick?.agent ?? a.agent)
  opts.hosts.router?.announce(a.hostId, pick)
  send({
    v: 1,
    type: 'agent.terminalOpened',
    reqId: a.reqId,
    hostId: a.hostId,
    terminalId: handle,
    ...(pick || warning ? { warning: [pick?.notice, warning].filter(Boolean).join(' · ') } : {}),
  })
}
async function resumeTerminal(
  opts: AgentWsOptions,
  viewer: Viewer,
  target: AgentTarget,
  a: Extract<AgentMessage, { type: 'agent.forkTerminal' | 'agent.terminal' }>,
) {
  const { conn } = target
  const { send } = viewer

  const summary = opts.watcher.find(a.hostId, a.sessionId)
  if (!summary?.worktreeId) throw new Error(`agent.terminal: the worktree of the session is unknown: ${a.sessionId}`)
  opts.hosts.router?.check(a.hostId, a.sessionId, summary.agent)
  const provider = await opts.deps.agentProviderSession(conn, a.sessionId)
  if (!provider) throw new Error('agent.terminal: orca did not give the provider session id of this session')
  const command = resumeCommand(summary.agent, provider.id, a.type === 'agent.forkTerminal')
  if (!command) throw new Error(`agent.terminal: ${summary.agent} cannot be continued in a terminal`)
  const { handle } = await opts.deps.createTerminal(conn, summary.worktreeId, summary.agent, command)
  if (a.type === 'agent.terminal')
    opts.terminals?.resume.remember(a.hostId, handle, summary.worktreeId, summary.agent, provider.id)
  send({ v: 1, type: 'agent.terminalOpened', reqId: a.reqId, hostId: a.hostId, terminalId: handle })
}

/** Adds information about the teams and members the user called with @ to the text. */
function calling(
  opts: AgentWsOptions,
  text: string,
  place?: { hostId: string; worktreeId: string },
  self?: { hostId: string; sessionId: string },
) {
  return withCalls(text, {
    people: opts.teams.snapshot(),
    place,
    ...(self ? { self } : {}),
    open: (hostId, sessionId) => !!opts.watcher.find(hostId, sessionId),
  })
}

function requireAssistantApproval(mode: string | undefined) {
  if (mode && mode !== 'ask') throw new Error('The assistant requires approval mode.')
}

function handoffSource(opts: AgentWsOptions, viewer: Viewer, a: Extract<AgentMessage, { type: 'agent.create' }>) {
  const source = a.handoff && opts.watcher.find(a.hostId, a.handoff.sessionId)
  if (a.handoff) {
    if (
      !source ||
      source.worktreeId !== a.worktreeId ||
      source.terminalId !== undefined ||
      source.status !== 'idle' ||
      a.memberId ||
      !quickPromptFits(a.text)
    )
      throw new Error('The source conversation changed. Open it again to hand off.')
    opts.agents.checkHandoff(viewer, a.hostId, a.handoff.sessionId)
  }
  return source
}

type Create = Extract<AgentMessage, { type: 'agent.create' }>
function firstPrompt(opts: AgentWsOptions, a: Create) {
  // When starting as a member, put its instructions and personality before the first message. If its main conversation is open, record this one as a task.
  const member = a.memberId ? opts.teams.member(a.memberId) : undefined
  // Quoted mentions in a handoff must not expand into team identities or routing instructions.
  const request = a.handoff ? a.text : calling(opts, a.text, a)
  const resume = member ? opts.teams.turnContext(member.id) : ''
  const memberText = (target: { agent: string; model?: string | undefined }) => {
    if (!member) return request
    const guidance = profileSection(
      opts.teams.profiles.resolve({ engine: target.agent, model: target.model, promptProfile: member.promptProfile }),
    )
    const prompt = [guidance, composeFirstMessage(member, resume ? '[Pitter 사용자 요청]\n' + request : request)]
      .filter(Boolean)
      .join('\n\n')
    return resume + prompt
  }
  return { member, memberText }
}

function bindMember(opts: AgentWsOptions, a: Create, sessionId: string) {
  if (!a.memberId) return
  const member = opts.teams.member(a.memberId)
  const made = { hostId: a.hostId, worktreeId: a.worktreeId, sessionId }
  const main = member.session
  if ([main, ...(member.works ?? [])].some((s) => s?.hostId === a.hostId && s.sessionId === sessionId)) return
  if (main && opts.watcher.find(main.hostId, main.sessionId)) opts.teams.addWork(member.id, made)
  else opts.teams.bindSession(member.id, made)
}

async function createChat(
  opts: AgentWsOptions,
  viewer: Viewer,
  target: AgentTarget,
  a: Extract<AgentMessage, { type: 'agent.create' }>,
) {
  const { send } = viewer
  const source = handoffSource(opts, viewer, a)
  const { member, memberText } = firstPrompt(opts, a)
  const first = {
    worktreeId: a.worktreeId,
    agent: a.agent,
    text: memberText(a),
    ...(a.model ? { model: a.model } : {}),
    ...(a.effort ? { effort: a.effort } : {}),
    ...(a.permissionMode ? { permissionMode: a.permissionMode } : {}),
  }
  const release = opts.agents.handoffs.reserve(a.hostId, source?.sessionId)
  const { sessionId, fence, pick } = await routedStart(
    opts,
    target,
    first,
    () => opts.files.take(a.files),
    Boolean(source) || a.pinned,
    (route) => explain(memberText(route), route),
  ).finally(release)
  if (source && a.handoff) {
    const { sessionId: original, ...counts } = a.handoff
    opts.agents.handoffs.record(a.hostId, {
      ...counts,
      at: Date.now(),
      from: { sessionId: original, agent: source.agent, model: source.model },
      to: { sessionId, agent: a.agent, model: a.model },
    })
  }
  send({
    v: 1,
    type: 'agent.created',
    reqId: a.reqId,
    hostId: a.hostId,
    sessionId,
    ...(pick ? { switched: pick } : {}),
  })
  opts.agents.setFence(a.hostId, sessionId, fence)
  observeStart(opts, target, sessionId, first, pick, member?.model)
  if (!pick && !member && a.agent === 'codex') rememberChoice(opts, viewer, target, sessionId, a.model, a.effort)
  bindMember(opts, a, sessionId)
  return { sessionId }
}

async function startAgent(
  opts: AgentWsOptions,
  viewer: Viewer,
  target: AgentTarget,
  a: Extract<
    AgentMessage,
    {
      type:
        | 'agent.assistant'
        | 'agent.create'
        | 'agent.launchTerminal'
        | 'agent.startTerminal'
        | 'agent.forkTerminal'
        | 'agent.terminal'
    }
  >,
) {
  const { send } = viewer
  const { conn, capabilities } = target
  switch (a.type) {
    case 'agent.assistant': {
      if (!opts.hosts.summaries().some((h) => h.id === a.hostId && h.isLocal && h.state === 'connected'))
        throw new Error('The assistant can only be started on the connected local device.')
      requireAssistantApproval(a.permissionMode)
      let switched: import('../shared/usage-gate.js').Switch | undefined
      const main = await opts.teams.assistant.start(async (name) => {
        const worktreeId = await opts.deps.assistantWorktree(conn, name)
        const request = calling(opts, a.text)
        const resume = opts.teams.turnContext('assistant')
        const memory = opts.teams.assistant.personal.context(a.text)
        const { profileHash, ...message } = opts.teams.assistant.first(request, a.text, undefined, resume, memory)
        let applied = profileHash
        const first = {
          worktreeId,
          ...message,
          permissionMode: 'ask' as const,
        }
        const { sessionId, fence, pick } = await routedStart(
          opts,
          target,
          first,
          () => opts.files.take(a.files),
          a.pinned,
          (route) => {
            const next = opts.teams.assistant.first(explain(request, route), a.text, route, resume, memory)
            applied = next.profileHash
            return next.text
          },
        )
        switched = pick
        observeStart(opts, target, sessionId, first, pick)
        opts.agents.setFence(a.hostId, sessionId, fence)
        return { hostId: a.hostId, worktreeId, sessionId, profileHash: applied }
      })
      send({
        v: 1,
        type: 'agent.created',
        reqId: a.reqId,
        hostId: a.hostId,
        sessionId: main.sessionId,
        ...(switched ? { switched } : {}),
      })
      return
    }
    case 'agent.create':
      return createChat(opts, viewer, target, a)
    case 'agent.launchTerminal': {
      if (!opts.watcher.available(a.hostId).includes(a.agent))
        throw new Error('This agent is not available on this device.')
      const pick = opts.hosts.router?.pick(a.hostId, a.agent, a.model, a.agent === 'claude', true)
      if (pick?.agent === 'antigravity') throw new Error('Select a supported terminal agent.')
      const result = await opts.deps.launchTerminalAgent(
        conn,
        capabilities,
        pick ? { worktreeId: a.worktreeId, agent: pick.agent, model: pick.model, text: explain(a.text, pick) } : a,
      )
      if (pick) {
        opts.hosts.router?.announce(a.hostId, pick)
        result.warning = [pick.notice, result.warning].filter(Boolean).join(' · ')
      }
      send({ v: 1, type: 'agent.terminalLaunched', reqId: a.reqId, hostId: a.hostId, ...result })
      // Claude receives a draft. Other engines submit the prompt even when delivery cannot be confirmed.
      if ((pick?.agent ?? a.agent) !== 'claude') return { sessionId: result.terminalId, terminal: true as const }
      return
    }
    case 'agent.startTerminal':
      return startTerminal(opts, viewer, target, a)
    case 'agent.forkTerminal':
    case 'agent.terminal':
      return resumeTerminal(opts, viewer, target, a)
  }
}

async function configureAgent(
  opts: AgentWsOptions,
  viewer: Viewer,
  target: AgentTarget,
  a: Extract<AgentMessage, { type: 'agent.options' | 'agent.setOption' }>,
) {
  const { send } = viewer
  const { conn, capabilities } = target
  switch (a.type) {
    case 'agent.options': {
      if (a.sessionId) {
        const { models, current } = await opts.deps.agentOptions(conn, a.sessionId)
        observeOption(opts, a.hostId, a.sessionId, current.model, a.agent)
        // A chat that does not report its current permissions cannot choose them either.
        const permissionModes = current.permissionMode && a.agent ? agentPermissionModes(a.agent, capabilities) : []
        send({ v: 1, type: 'agent.optionsResult', reqId: a.reqId, models, current, permissionModes })
      } else {
        if (!a.agent) throw new Error('agent.options: sessionId or agent is required')
        const permissionModes = agentPermissionModes(a.agent, capabilities)
        // The assistant's worktree is created when the first message is sent, so there is no model list before that.
        const models = a.worktreeId ? await opts.deps.agentModelCatalog(conn, a.agent, a.worktreeId) : []
        send({ v: 1, type: 'agent.optionsResult', reqId: a.reqId, models, current: {}, permissionModes })
      }
      return
    }
    case 'agent.setOption':
      if (a.key === 'permissionMode' && opts.teams.assistant.owns(a.hostId, a.sessionId))
        requireAssistantApproval(a.value)
      opts.agents.handoffs.writable(a.hostId, a.sessionId)
      await opts.deps.setAgentOption(conn, a.sessionId, opts.agents.state(a.hostId, a.sessionId).fence, a.key, a.value)
      if (a.key === 'model') observeOption(opts, a.hostId, a.sessionId, a.value)
      if (a.key !== 'permissionMode' && opts.watcher.find(a.hostId, a.sessionId)?.agent === 'codex')
        rememberChoice(
          opts,
          viewer,
          target,
          a.sessionId,
          a.key === 'model' ? a.value : undefined,
          a.key === 'effort' ? a.value : undefined,
        )
      if (a.reqId) send({ v: 1, type: 'agent.done', reqId: a.reqId })
      return
  }
}

export async function handleAgent(
  opts: AgentWsOptions,
  viewer: Viewer,
  m: ClientMessage,
  who: import('./ws-options.js').WsIdentity,
  connected: () => boolean,
) {
  if (!m.type.startsWith('agent.')) return
  const a = m as AgentMessage
  if (opts.agents.local)
    return localAgent(opts.agents.local, opts, viewer, a, deviceId, {
      first: (m) => firstPrompt(opts, m).memberText(m),
      bind: (m, id) => bindMember(opts, m, id),
      next: (m) => userMessage(opts, m),
    })
  const target = agentTarget(opts, a.hostId)
  const current = () => connected() && opts.hosts.connection(a.hostId) === target.conn
  switch (a.type) {
    case 'agent.assistant':
      // The private assistant folder has its own singleton and is never a project launch target.
      await startAgent(opts, viewer, target, a)
      return
    case 'agent.create':
      // Reject exhausted routes before queueing. routedStart checks policy again at dispatch.
      opts.hosts.router?.pick(a.hostId, a.agent, a.model, Boolean(a.handoff) || a.pinned)
      return opts.leases.dispatch(a, current, () => startAgent(opts, viewer, target, a))
    case 'agent.launchTerminal':
    case 'agent.startTerminal':
      return opts.leases.dispatch(a, current, () => startAgent(opts, viewer, target, a))
    case 'agent.forkTerminal':
    case 'agent.terminal': {
      const place = opts.watcher.find(a.hostId, a.sessionId)
      if (!place?.worktreeId) throw new Error('Open the conversation again before continuing in a terminal.')
      return opts.leases.dispatch(
        place,
        () => current() && opts.watcher.find(a.hostId, a.sessionId)?.worktreeId === place.worktreeId,
        () => startAgent(opts, viewer, target, a),
      )
    }
    case 'agent.toolOutput':
    case 'agent.skills':
    case 'agent.commands':
    case 'agent.older':
      return readAgent(opts.agents, viewer, target, a)
    case 'agent.options':
    case 'agent.setOption':
      return configureAgent(opts, viewer, target, a)
    default:
      return controlAgent(opts, viewer, target, a, who.kind === 'device' ? who.id : null, current)
  }
}

function userMessage(opts: AgentWsOptions, a: { hostId: string; sessionId: string; text: string }) {
  const text = calling(opts, a.text, opts.watcher.find(a.hostId, a.sessionId), a)
  if (a.text.trimStart().startsWith('/')) return text
  const assistant = opts.teams.assistant.matches(a.hostId, a.sessionId)
  const owner = assistant ? 'assistant' : memberOf(opts.teams.snapshot().members, a)?.id
  if (!owner) return text
  const context =
    opts.teams.turnContext(owner, a.hostId + '/' + a.sessionId) +
    (assistant ? opts.teams.assistant.personal.context(a.text) : '')
  return context ? context + '[Pitter 사용자 요청]\n' + text : text
}

async function controlAgent(
  opts: AgentWsOptions,
  viewer: Viewer,
  target: AgentTarget,
  a: Extract<
    AgentMessage,
    {
      type:
        | 'agent.retryLimit'
        | 'agent.attach'
        | 'agent.detach'
        | 'agent.send'
        | 'agent.stop'
        | 'agent.forceStop'
        | 'agent.approve'
        | 'agent.answer'
        | 'agent.queue'
        | 'agent.close'
    }
  >,
  deviceId: string | null,
  current: () => boolean,
) {
  const { send } = viewer
  switch (a.type) {
    case 'agent.attach':
      await opts.agents.attach(viewer, a.hostId, a.sessionId, a.promptSuggestions)
      return
    case 'agent.detach':
      opts.agents.detach(viewer, a.hostId, a.sessionId)
      return
    case 'agent.send':
      await opts.receipts.run(deviceId, a, () => {
        opts.agents.handoffs.writable(a.hostId, a.sessionId)
        const deliver = () => {
          opts.agents.handoffs.writable(a.hostId, a.sessionId)
          opts.hosts.router?.check(a.hostId, a.sessionId)
          return sendWithFiles(
            opts.deps,
            opts.agents,
            target,
            a.sessionId,
            userMessage(opts, a),
            opts.files.take(a.files),
            !a.immediate,
          )
        }
        if (opts.teams.assistant.matches(a.hostId, a.sessionId)) return deliver()
        return opts.leases.follow(a.hostId, a.sessionId, current, deliver)
      })
      if (a.reqId) send({ v: 1, type: 'agent.done', reqId: a.reqId })
      return
    case 'agent.retryLimit':
      await opts.leases.follow(a.hostId, a.sessionId, current, () =>
        opts.agents.retryLimit(viewer, a.hostId, a.sessionId, a.itemId),
      )
      send({ v: 1, type: 'agent.done', reqId: a.reqId })
      return
    case 'agent.stop':
      await opts.agents.stop(viewer, a.hostId, a.sessionId, a.turnId)
      if (a.reqId) send({ v: 1, type: 'agent.done', reqId: a.reqId })
      return
    case 'agent.forceStop':
      if (opts.teams.assistant.matches(a.hostId, a.sessionId))
        throw new Error('The assistant main session cannot be closed.')
      await opts.agents.forceStop(viewer, a.hostId, a.sessionId, a.stopId)
      send({ v: 1, type: 'agent.done', reqId: a.reqId })
      return
    case 'agent.approve':
    case 'agent.answer':
      await opts.agents.respond(a)
      if (a.reqId) send({ v: 1, type: 'agent.done', reqId: a.reqId })
      return
    case 'agent.queue':
      await opts.agents.changeQueue(
        a.hostId,
        a.sessionId,
        a.action.op === 'edit'
          ? { ...a.action, text: userMessage(opts, { hostId: a.hostId, sessionId: a.sessionId, text: a.action.text }) }
          : a.action,
      )
      send({ v: 1, type: 'agent.done', reqId: a.reqId })
      return
    case 'agent.close':
      if (opts.teams.assistant.matches(a.hostId, a.sessionId))
        throw new Error('The assistant main session cannot be closed. Close only the tab.')
      opts.agents.detach(viewer, a.hostId, a.sessionId)
      await opts.deps.closeAgentSession(target.conn, a.sessionId)
      return
  }
}

/** Builds the CLI resume command from the provider session id (the same way orca's view in terminal does). */
export function resumeCommand(agent: string, providerId: string, fork = false): string | undefined {
  if (!/^[A-Za-z0-9._:][A-Za-z0-9._:-]{0,199}$/.test(providerId)) return undefined
  if (fork) {
    if (agent === 'codex') return `codex fork ${providerId}`
    if (agent === 'claude' || agent === 'grok') return `${agent} --resume ${providerId} --fork-session`
    return undefined
  }
  if (agent === 'claude') return `claude --resume ${providerId}`
  if (agent === 'codex') return `codex resume ${providerId}`
  return undefined
}
