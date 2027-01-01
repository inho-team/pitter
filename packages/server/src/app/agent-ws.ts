import { startingAs } from '../hosts/agent-usage.js'
import { agentTerminal, type AgentWsOptions } from './agent-terminal.js'
import { checkRetired } from './agent-resume.js'
import { observeOption } from './model-usage.js'
import { explain } from '../hosts/engine-router.js'
import {
  quickPromptFits,
  memberOf,
  composeFirstMessage,
  profileSection,
  type ClientMessage,
  type AgentServerMessage,
} from '@pitter/protocol'
import type { Viewer } from '../terminals/terminal-relay.js'
import type { Switch } from '../shared/usage-gate.js'
import { withCalls } from './calls.js'

export type { AgentWsOptions } from './agent-terminal.js'
type AgentMessage = Extract<ClientMessage, { type: `agent.${string}` }>

function isAgentMessage(m: ClientMessage): m is AgentMessage {
  return m.type.startsWith('agent.')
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

function handoffSource(opts: AgentWsOptions, viewer: Viewer, a: Extract<AgentMessage, { type: 'agent.create' }>) {
  if (!a.handoff) return
  const source = opts.watcher.find(a.hostId, a.handoff.sessionId)
  if (
    !source ||
    source.worktreeId !== a.worktreeId ||
    source.terminalId !== undefined ||
    source.status !== 'idle' ||
    !opts.agents.local.attached(a.hostId, source.sessionId, viewer) ||
    opts.teams.assistant.owns(a.hostId, source.sessionId) ||
    a.memberId ||
    !quickPromptFits(a.text)
  )
    throw new Error('The source conversation changed. Open it again to hand off.')
}

type Create = Extract<AgentMessage, { type: 'agent.create' }>
function firstPrompt(opts: AgentWsOptions, a: Create) {
  // When starting as a member, put its instructions and personality before the first message. If its main conversation is open, record this one as a task.
  const member = a.memberId ? opts.teams.member(a.memberId) : undefined
  // Quoted mentions in a handoff must not expand into team identities or routing instructions.
  const request = a.handoff ? a.text : calling(opts, a.text, a)
  const resume = member ? opts.teams.turnContext(member.id) : ''

  if (!member) return request
  const guidance = profileSection(
    opts.teams.profiles.resolve({ engine: a.agent, model: a.model, promptProfile: member.promptProfile }),
  )
  const prompt = [guidance, composeFirstMessage(member, resume ? '[Pitter 사용자 요청]\n' + request : request)]
    .filter(Boolean)
    .join('\n\n')
  return resume + prompt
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

function rememberChoice(opts: AgentWsOptions, viewer: Viewer, hostId: string, sessionId: string) {
  const s = opts.watcher.find(hostId, sessionId)
  if (
    s?.agent !== 'codex' ||
    opts.teams.assistant.owns(hostId, sessionId) ||
    memberOf(opts.teams.snapshot().members, s)
  )
    return
  try {
    opts.agents.local.sessions.codexPicks().save(s)
  } catch {
    viewer.send({
      v: 1,
      type: 'error',
      code: 'settings_write_failed',
      message: 'Your choice applies to this chat, but could not be saved for new chats. Choose it again to retry.',
    })
  }
}

async function setOption(opts: AgentWsOptions, viewer: Viewer, a: Extract<AgentMessage, { type: 'agent.setOption' }>) {
  await opts.agents.local.sessions.setOption(a)
  if (a.key === 'model') observeOption(opts, a.hostId, a.sessionId, a.value)
  if (a.key !== 'permissionMode') rememberChoice(opts, viewer, a.hostId, a.sessionId)
}

function approvalCheck(opts: AgentWsOptions, deviceId: string | null, a: AgentMessage) {
  if (!deviceId || a.type !== 'agent.approve') return
  return () => opts.canExecute?.(deviceId, a.unlockToken) === true
}

export async function handleAgent(
  opts: AgentWsOptions,
  viewer: Viewer,
  a: ClientMessage,
  deviceId: string | null,
  connected: () => boolean,
) {
  if (!isAgentMessage(a)) return
  checkRetired(opts.watcher, a)

  const { local } = opts.agents
  const { hostId } = a
  if (!opts.hosts.localProjects(hostId)) throw new Error('This agent is not available on this device.')
  const { sessions } = local
  const { send } = viewer
  const requestId = (id: string) => local.requestId(viewer, deviceId, id)
  switch (a.type) {
    case 'agent.assistant':
      return startAssistant(opts, viewer, a, requestId(a.reqId))
    case 'agent.create':
      return createChat(opts, viewer, a, requestId(a.reqId), connected)
    case 'agent.send': {
      const message = a.reqId ? { ...a, reqId: requestId(a.reqId) } : a
      if (sessions.admitted(message)) break
      sessions.terminal.checkLaunch(a.sessionId)
      await opts.leases.follow(hostId, a.sessionId, connected, () => {
        opts.hosts.router?.check(hostId, a.sessionId)
        return sessions.send(
          message,
          () => opts.files.take(a.files),
          () => userMessage(opts, a),
          true,
        )
      })
      break
    }
    case 'agent.queue': {
      const apply = () => sessions.changeQueue(a, (text) => userMessage(opts, { hostId, sessionId: a.sessionId, text }))
      if (a.action.op === 'send' || a.action.op === 'resume')
        await opts.leases.follow(hostId, a.sessionId, connected, apply)
      else await apply()
      break
    }
    case 'agent.stop':
      if (!local.attached(hostId, a.sessionId, viewer))
        throw new Error('This is not a record of the open conversation.')
      sessions.stop(a)
      break
    case 'agent.answer':
    case 'agent.approve':
      await opts.agents.respond(a, false, approvalCheck(opts, deviceId, a))
      break
    case 'agent.setOption':
      await setOption(opts, viewer, a)
      break
    case 'agent.close':
      if (opts.teams.assistant.matches(hostId, a.sessionId))
        throw new Error('The assistant main session cannot be closed. Close only the tab.')
      return sessions.close(a)
    default:
      return readAgent(opts, viewer, a, connected)
  }
  if (a.reqId) send({ v: 1, type: 'agent.done', reqId: a.reqId })
}

async function options(
  opts: AgentWsOptions,
  a: Extract<AgentMessage, { type: 'agent.options' }>,
): Promise<AgentServerMessage> {
  const { hostId } = a
  const s = a.sessionId && opts.watcher.find(hostId, a.sessionId)
  if (a.sessionId && !s) throw new Error('This is not a record of the open conversation.')
  const agent = s ? s.agent : a.agent
  const models = agent ? await opts.agents.local.sessions.models(agent) : []
  const defaults = !s && agent === 'codex' ? await opts.agents.local.sessions.codexPicks().defaults(models) : {}
  const current = {
    permissionMode: 'ask',
    ...defaults,
    ...(s && s.model ? { model: s.model } : {}),
    ...(s && s.effort ? { effort: s.effort } : {}),
  }
  const menu = defaults.model
    ? models.map((model) =>
        model.id === defaults.model
          ? { ...model, isDefault: true, defaultEffort: defaults.effort ?? model.defaultEffort }
          : { ...model, isDefault: false },
      )
    : models
  return { v: 1, type: 'agent.optionsResult', reqId: a.reqId, current, permissionModes: ['ask'], models: menu }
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

function unsupported(): never {
  throw new Error('This action is unavailable here. Open a project chat instead.')
}

const admissions = new WeakMap<AgentWsOptions['agents'], Map<string, Promise<void>>>()

async function createChat(opts: AgentWsOptions, viewer: Viewer, a: Create, reqId: string, connected: () => boolean) {
  const { hostId } = a
  const { send } = viewer
  const { sessions } = opts.agents.local
  if (a.worktreeId.startsWith('bot::')) return unsupported()
  const message = { ...a, reqId }
  const pending = admissions.get(opts.agents) ?? new Map<string, Promise<void>>()
  admissions.set(opts.agents, pending)
  const key = JSON.stringify([hostId, reqId])
  // The next socket can still be current when the first one expires in the folder queue.
  while (pending.has(key)) await pending.get(key)!.catch(() => undefined)
  let sessionId = sessions.admitted(message)
  let pick: Switch | undefined
  if (!sessionId) {
    const start = opts.leases.dispatch(message, connected, async () => {
      handoffSource(opts, viewer, a)
      pick = opts.hosts.router?.pick(hostId, a.agent, a.model, !!a.handoff || a.pinned)
      const ordinary = !pick && !a.memberId && a.agent === 'codex'
      const defaults = ordinary && !a.model ? await sessions.codexPicks().defaults() : {}
      const target = pick
        ? { ...message, agent: pick.agent, model: pick.model, effort: undefined }
        : { ...message, model: message.model ?? defaults.model, effort: message.effort ?? defaults.effort }
      const id = await startingAs(a.memberId ? opts.teams.member(a.memberId) : undefined, a.worktreeId, () =>
        sessions.create(
          target,
          () => opts.files.take(a.files),
          () => explain(firstPrompt(opts, target), pick),
          message,
          true,
        ),
      )
      sessionId = id
      if (ordinary && (a.model || a.effort)) rememberChoice(opts, viewer, hostId, id)
      opts.hosts.router?.recordStart(hostId, id, a.agent, pick)
      observeOption(opts, hostId, id, opts.watcher.find(hostId, id)?.model, target.agent)
      return { sessionId: id }
    })
    pending.set(key, start)
    try {
      await start
      if (!sessionId) throw new Error('Open the conversation again before sending another message.')
    } finally {
      pending.delete(key)
    }
  }
  bindMember(opts, a, sessionId)
  return send({
    v: 1,
    type: 'agent.created',
    reqId: a.reqId,
    hostId,
    sessionId,
    ...(pick ? { switched: pick } : {}),
  })
}

async function readAgent(opts: AgentWsOptions, viewer: Viewer, a: AgentMessage, connected: () => boolean) {
  const { hostId } = a
  const { local } = opts.agents
  const { send } = viewer
  switch (a.type) {
    case 'agent.startTerminal':
    case 'agent.launchTerminal':
    case 'agent.forkTerminal':
    case 'agent.terminal':
      return agentTerminal(opts, viewer, a, connected)
    case 'agent.forceStop':
      if (!local.attached(hostId, a.sessionId, viewer) || opts.teams.assistant.matches(hostId, a.sessionId))
        return unsupported()
      local.sessions.forceStop(a)
      return send({ v: 1, type: 'agent.done', reqId: a.reqId })
    case 'agent.retryLimit':
      if (!local.attached(hostId, a.sessionId, viewer)) return unsupported()
      await opts.leases.follow(hostId, a.sessionId, connected, () => local.sessions.recovery.retry(a))
      return send({ v: 1, type: 'agent.done', reqId: a.reqId })
    case 'agent.attach':
      return local.attach(viewer, hostId, a.sessionId, a.promptSuggestions)
    case 'agent.detach':
      return local.detach(viewer, hostId, a.sessionId)
    case 'agent.older':
    case 'agent.toolOutput':
      return send(local.read(viewer, a))
    case 'agent.commands':
      return send({ ...a, type: 'agent.commandsResult', catalog: { commands: [], pending: false } })
    case 'agent.skills':
      return send({ ...a, type: 'agent.skillsResult', catalog: { commands: [], pending: false } })
    case 'agent.options':
      return viewer.send(await options(opts, a))
    default:
      return unsupported()
  }
}

async function startAssistant(
  opts: AgentWsOptions,
  viewer: Viewer,
  a: Extract<AgentMessage, { type: 'agent.assistant' }>,
  reqId: string,
) {
  const { hostId } = a
  const { assistant } = opts.teams
  if (a.permissionMode && a.permissionMode !== 'ask') throw new Error('The assistant requires approval mode.')
  const { homes } = opts
  if (!homes) return unsupported()
  const bot = assistant.bot
  const pick = opts.hosts.router?.pick(hostId, bot.engine, bot.model, a.pinned)
  const agent = pick?.agent ?? bot.engine
  const model = pick ? pick.model : bot.model
  const main = await assistant.start(async (id) => {
    const place = await homes.open({ ...bot, id, engine: agent, model })
    if (!place || place.hostId !== hostId || assistant.bot !== bot) return unsupported()
    const { worktreeId } = place
    const request = explain(calling(opts, a.text), pick)
    const first = assistant.first(request, a.text, pick, opts.teams.turnContext('assistant'))
    const sessionId = await startingAs(bot, worktreeId, () =>
      opts.agents.local.sessions.create(
        {
          ...a,
          type: 'agent.create',
          reqId,
          worktreeId,
          agent,
          model,
          effort: pick ? undefined : bot.effort,
          permissionMode: 'ask',
        },
        () => opts.files.take(a.files),
        () => first.text,
        undefined,
        true,
      ),
    )
    return { hostId, worktreeId, sessionId, profileHash: first.profileHash }
  })
  opts.hosts.router?.recordStart(hostId, main.sessionId, bot.engine, pick)
  observeOption(opts, hostId, main.sessionId, model, agent)
  viewer.send({
    v: 1,
    type: 'agent.created',
    reqId: a.reqId,
    hostId,
    sessionId: main.sessionId,
    ...(pick ? { switched: pick } : {}),
  })
}
