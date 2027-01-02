import type { ClientMessage, TerminalLaunch } from '@pitter/protocol'
import type { Viewer } from '../terminals/terminal-relay.js'
import { explain, type EngineRouter } from '../hosts/engine-router.js'
import type { WsOptions } from './ws-options.js'
export type AgentWsOptions = Pick<WsOptions, 'canExecute' | 'leases' | 'teams' | 'watcher' | 'agents' | 'files'> & {
  terminals?: import('../agents/local-terminal-access.js').AgentTerminals
  homes?: Pick<import('../channels/bot-home.js').BotHomes, 'open'>
  hosts: { localProjects(hostId: string): unknown; router?: Pick<EngineRouter, 'pick' | 'check' | 'recordStart'> }
}

type Command = Extract<
  ClientMessage,
  { type: 'agent.terminal' | 'agent.forkTerminal' | 'agent.launchTerminal' | 'agent.startTerminal' }
>
export async function agentTerminal(opts: AgentWsOptions, viewer: Viewer, m: Command, connected: () => boolean) {
  if (!('sessionId' in m)) return opts.leases.dispatch(m, connected, () => launch(opts, viewer, m))
  opts.agents.local.sessions.terminal.checkLaunch(m.sessionId)
  const place = opts.watcher.find(m.hostId, m.sessionId)
  if (!place?.worktreeId) throw new Error('Open the conversation again before continuing in a terminal.')
  const current = () => connected() && opts.watcher.find(m.hostId, m.sessionId)?.worktreeId === place.worktreeId
  await opts.leases.dispatch(place, current, () => launch(opts, viewer, m))
}

function launchArgs(profile?: import('../hosts/local-profile-files.js').ProfileRef) {
  return profile ? [profile] : []
}

/** A message that was submitted may still start, so the project stays reserved for it. */
function reservation({ terminalId, delivered, reason }: TerminalLaunch) {
  if (delivered || reason === 'agent_prompt_stalled') return { terminal: true as const, sessionId: terminalId }
}

async function launch(opts: AgentWsOptions, viewer: Viewer, m: Command) {
  const { hostId, reqId } = m
  const {
    terminals,
    agents: { local },
    hosts: { router },
  } = opts
  if (!terminals) throw new Error('Open a project with terminal access.')
  const access = local.sessions.terminal
  const result = { v: 1, reqId, hostId } as const
  if ('sessionId' in m) {
    const check = () => {
      const current = opts.watcher.list(hostId).find((s) => s.sessionId === m.sessionId)
      if (
        !current ||
        current.hidden ||
        current.terminalId ||
        !local.attached(hostId, m.sessionId, viewer) ||
        opts.teams.assistant.owns(hostId, m.sessionId)
      )
        throw new Error('Open an idle project chat to continue in a terminal.')
      router?.check(hostId, m.sessionId)
    }
    check()
    const terminalId = await access.resume(m, terminals, check)
    viewer.send({ ...result, type: 'agent.terminalOpened', terminalId })
    return
  }
  if (m.worktreeId.startsWith('bot::')) throw new Error('Choose a project folder.')
  const model = 'model' in m ? m.model : undefined
  const pick = router?.pick(hostId, m.agent, model, false, true)
  const agent = pick?.agent ?? m.agent
  const input = { agent, model: pick ? pick.model : model, effort: !pick && 'effort' in m ? m.effort : undefined }
  const profile = await access.validate(input)
  const program = agent === 'antigravity' ? 'agy' : agent
  if (program !== 'claude' && program !== 'codex' && program !== 'agy')
    throw new Error('This agent is not available on this device.')
  if (m.type === 'agent.launchTerminal') {
    const launched = await terminals.launchAgent(
      hostId,
      m.worktreeId,
      { ...input, text: explain(m.text, pick) },
      ...launchArgs(profile),
    )
    const warning = [pick?.notice, launched.warning].filter(Boolean).join(' · ')
    viewer.send({ ...result, type: 'agent.terminalLaunched', ...launched, ...(warning ? { warning } : {}) })
    return reservation(launched)
  } else {
    const terminalId = await terminals.launch(hostId, m.worktreeId, [program], ...launchArgs(profile))
    viewer.send({ ...result, type: 'agent.terminalOpened', terminalId, ...(pick ? { warning: pick.notice } : {}) })
  }
}
