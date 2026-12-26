import type { AgentSummary, Alert, ClientMessage, ServerMessage } from '@pitter/protocol'
import type { Accept } from '../remote/attention.js'
import type { WsIdentity, WsOptions } from './ws-options.js'

export function screenAttention(
  { alerts, watcher, teams }: WsOptions,
  who: WsIdentity,
  send: (m: ServerMessage) => void,
) {
  const device = who.kind === 'device' ? who.id : undefined
  const socket = {}
  function onAgents(hostId: string, sessions: AgentSummary[], available: string[]) {
    send({
      v: 1,
      type: 'agents.changed',
      hostId,
      available,
      sessions: sessions.map((s) => {
        const summary = alerts?.summary(s) ?? s
        return teams.assistant.matches(hostId, s.sessionId) ? { ...summary, title: teams.assistant.bot.name } : summary
      }),
    })
  }
  const refresh = (hostId: string) => onAgents(hostId, watcher.list(hostId), watcher.available(hostId))
  const onAlert = (alert: Alert, accept: Accept) => {
    if (!accept(device)) return
    send({ v: 1, type: 'alert', alert })
  }
  alerts?.on('alert', onAlert)
  alerts?.on('attention', refresh)
  return {
    onAgents,
    handle(m: ClientMessage, next: () => Promise<void>) {
      if (m.type === 'screen.viewing') {
        alerts?.attention.view(socket, device, m, m.on)
        if (m.on) alerts?.seen(m.hostId, m.sessionId)
        return
      }
      if (m.type !== 'attention.mute') return next()
      alerts?.attention.mute(m.hostId, m.scope, m.id, m.duration)
      return
    },
    close() {
      alerts?.off('alert', onAlert)
      alerts?.off('attention', refresh)
      alerts?.attention.close(socket)
    },
  }
}
