import { localWork } from '../agents/local-work.js'
import type { Options } from './channel-context.js'

export function channelWork({ hosts, deps }: Pick<Options, 'hosts' | 'deps'>, hostId: string) {
  const local = localWork(hosts, hostId)
  if (local) return local
  const conn = hosts.connection(hostId)
  return {
    createEmptyAgentSession: deps.createEmptyAgentSession.bind(deps, conn),
    sendToAgent: deps.sendToAgent.bind(deps, conn),
    waitForAgent: deps.waitForAgent.bind(deps, conn),
    readAgent: deps.readAgent.bind(deps, conn),
    stopAgent: (id: string) => deps.stopAgent(conn, id, 0, { conversationStop: true }),
  }
}

export type ChannelWork = ReturnType<typeof channelWork>

type Turn = Awaited<ReturnType<ChannelWork['waitForAgent']>> & { answer?: string }

export async function waitForTurn(work: ChannelWork, sessionId: string, requestId: string): Promise<Turn> {
  const result = await work.waitForAgent({ requestId, timeoutMs: 10000 })
  if ('sessionId' in result && result.sessionId && result.sessionId !== sessionId)
    throw new Error('The session changed.')
  return result
}
