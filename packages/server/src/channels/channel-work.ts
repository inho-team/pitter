import { requireLocalWork } from '../agents/local-work.js'
import type { Options } from './channel-context.js'

export function channelWork({ hosts }: Pick<Options, 'hosts'>, hostId: string) {
  return requireLocalWork(hosts, hostId)
}

export type ChannelWork = ReturnType<typeof channelWork>

export async function waitForTurn(work: ChannelWork, sessionId: string, requestId: string) {
  const result = await work.waitForAgent({ requestId, timeoutMs: 10000 })
  if ('sessionId' in result && result.sessionId && result.sessionId !== sessionId)
    throw new Error('The session changed.')
  return result
}
