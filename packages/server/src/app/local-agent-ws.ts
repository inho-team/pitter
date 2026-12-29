import { startingAs } from '../hosts/agent-usage.js'
import type { AgentServerMessage, ClientMessage } from '@pitter/protocol'
import type { Viewer } from '../terminals/terminal-relay.js'
import type { LocalViews } from '../agents/local-views.js'
import type { WsOptions } from './ws-options.js'

type AgentWsOptions = Pick<WsOptions, 'agents' | 'watcher' | 'hosts' | 'files' | 'leases' | 'teams'>

type Message = Extract<ClientMessage, { type: `agent.${string}` }>
type Prompt = {
  first(m: Extract<Message, { type: 'agent.create' }>): string
  bind(m: Extract<Message, { type: 'agent.create' }>, sessionId: string): void
  next(m: Extract<Message, { type: 'agent.send' }>): string
}

function unsupported(): never {
  throw new Error('This action is unavailable here. Open a project chat instead.')
}

export async function localAgent(
  local: LocalViews,
  opts: AgentWsOptions,
  viewer: Viewer,
  a: Message,
  device: string | null,
  connected: () => boolean,
  prompt: Prompt,
) {
  const { hostId } = a
  if (!opts.hosts.localProjects(hostId)) throw new Error('This agent is not available on this device.')
  const { sessions } = local
  const { send } = viewer
  const requestId = (id: string) => local.requestId(viewer, device, id)
  switch (a.type) {
    case 'agent.create': {
      if (privateTarget(a)) return unsupported()
      const message = { ...a, reqId: requestId(a.reqId) }
      const sessionId = await createOnce(local, opts, message, connected, prompt)
      prompt.bind(a, sessionId)
      return send({ v: 1, type: 'agent.created', reqId: a.reqId, hostId, sessionId })
    }
    case 'agent.send':
    case 'agent.queue':
      await follow(local, opts, a, prompt, connected, requestId)
      break
    case 'agent.stop':
      if (!local.attached(hostId, a.sessionId, viewer))
        throw new Error('This is not a record of the open conversation.')
      sessions.stop(a)
      break
    case 'agent.approve':
      await opts.agents.respond(a)
      break
    case 'agent.setOption':
      await sessions.setOption(a)
      break
    case 'agent.close':
      return sessions.close(a)
    case 'agent.attach':
      return local.attach(viewer, hostId, a.sessionId)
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
      return viewer.send(await options(opts, local, a))
    default:
      return unsupported()
  }
  if (a.reqId) send({ v: 1, type: 'agent.done', reqId: a.reqId })
}

async function options(
  opts: AgentWsOptions,
  local: LocalViews,
  a: Extract<Message, { type: 'agent.options' }>,
): Promise<AgentServerMessage> {
  const { hostId } = a
  const s = a.sessionId && opts.watcher.find(hostId, a.sessionId)
  if (a.sessionId && !s) throw new Error('This is not a record of the open conversation.')
  const agent = s ? s.agent : a.agent
  const models = agent ? await local.sessions.models(agent) : []
  const current = {
    permissionMode: 'ask',
    ...(s && s.model ? { model: s.model } : {}),
    ...(s && s.effort ? { effort: s.effort } : {}),
  }
  return { v: 1, type: 'agent.optionsResult', reqId: a.reqId, current, permissionModes: ['ask'], models }
}

// A reconnect can repeat a request while the original is waiting for a folder.
// Wait for that admission, then verify the saved request contents before replying.
const admissions = new WeakMap<LocalViews, Map<string, Promise<void>>>()
async function createOnce(
  local: LocalViews,
  opts: AgentWsOptions,
  message: Extract<Message, { type: 'agent.create' }>,
  connected: () => boolean,
  prompt: Prompt,
) {
  const pending = admissions.get(local) ?? new Map<string, Promise<void>>()
  admissions.set(local, pending)
  const key = JSON.stringify([message.hostId, message.reqId])
  const { sessions } = local
  // An expired socket cannot decide whether a reconnected caller is still current.
  while (pending.has(key)) await pending.get(key)!.catch(() => undefined)
  const prior = sessions.admitted(message)
  if (prior) return prior
  let id: string | undefined
  const start = opts.leases.dispatch(message, connected, async () => {
    const launch = () =>
      sessions.create(
        message,
        () => opts.files.take(message.files),
        () => prompt.first(message),
      )
    id = message.memberId
      ? await startingAs(opts.teams.member(message.memberId), message.worktreeId, launch)
      : await launch()
    return { sessionId: id }
  })
  pending.set(key, start)
  try {
    await start
    if (!id) throw new Error('Open the conversation again before sending another message.')
    return id
  } finally {
    pending.delete(key)
  }
}

function privateTarget(a: Extract<Message, { type: 'agent.create' }>) {
  return !!a.handoff || a.worktreeId.startsWith('bot::')
}

async function follow(
  local: LocalViews,
  opts: AgentWsOptions,
  a: Extract<Message, { type: 'agent.send' | 'agent.queue' }>,
  prompt: Prompt,
  connected: () => boolean,
  requestId: (id: string) => string,
) {
  const { sessions } = local
  const { hostId } = a
  if (a.type === 'agent.send') {
    const message = a.reqId ? { ...a, reqId: requestId(a.reqId) } : a
    if (sessions.admitted(message)) return
    await opts.leases.follow(hostId, a.sessionId, connected, () =>
      sessions.send(
        message,
        () => opts.files.take(a.files),
        () => prompt.next(a),
      ),
    )
  } else {
    const apply = () => sessions.changeQueue(a, (text) => prompt.next({ ...a, type: 'agent.send', text }))
    if (a.action.op === 'send' || a.action.op === 'resume')
      await opts.leases.follow(hostId, a.sessionId, connected, apply)
    else await apply()
  }
}
