import type { AgentServerMessage, ClientMessage } from '@pitter/protocol'
import type { Viewer } from '../terminals/terminal-relay.js'
import type { LocalViews } from '../agents/local-views.js'
import type { WsOptions } from './ws-options.js'

type AgentWsOptions = Pick<WsOptions, 'agents' | 'watcher' | 'hosts' | 'files'>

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
  prompt: Prompt,
) {
  const { hostId } = a
  if (!opts.hosts.localProjects(hostId)) throw new Error('This agent is not available on this device.')
  const { sessions } = local
  const { send } = viewer
  const requestId = (id: string) => local.requestId(viewer, device, id)
  switch (a.type) {
    case 'agent.create': {
      if (a.handoff) return unsupported()
      const sessionId = await sessions.create(
        { ...a, reqId: requestId(a.reqId) },
        () => opts.files.take(a.files),
        () => prompt.first(a),
      )
      prompt.bind(a, sessionId)
      return send({ v: 1, type: 'agent.created', reqId: a.reqId, hostId, sessionId })
    }
    case 'agent.send':
      await sessions.send(
        a.reqId ? { ...a, reqId: requestId(a.reqId) } : a,
        () => opts.files.take(a.files),
        () => prompt.next(a),
      )
      break
    case 'agent.queue':
      await sessions.changeQueue(a, (text) => prompt.next({ ...a, type: 'agent.send', text }))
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
