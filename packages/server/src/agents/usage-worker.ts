import type { HostsService } from '../hosts/hosts-service.js'
import type { Store } from '../storage/store.js'
import type { AgentRelay } from './agent-relay.js'
import type { AgentStatusWatcher } from './agent-status.js'
import { localQuotas } from '../hosts/local-quota.js'

const messages = {
  en: {
    sent: 'Continuation sent.',
    stopped: 'Automatic continuation stopped. Check the conversation.',
  },
  ko: {
    sent: '작업을 이어서 진행하도록 요청했습니다.',
    stopped: '자동 재개를 중단했습니다. 대화를 확인하세요.',
  },
}

export function startUsageWorker(o: {
  store: Store
  hosts: Pick<HostsService, 'router'> & { localProjects(hostId: string): unknown }
  watcher: AgentStatusWatcher
  agents: AgentRelay
  enabled(): boolean
  lang(): 'en' | 'ko'
  notice(text: string): void
  log(line: string): void
}) {
  const { hosts, watcher, agents } = o
  const worker = agents.local.sessions.recovery
  const stop = worker.start({
    enabled: o.enabled,
    lang: o.lang,
    check({ hostId, sessionId, agent, worktreeId }) {
      const current = watcher.list(hostId).find((s) => s.sessionId === sessionId)
      if (
        !hosts.localProjects(hostId) ||
        !watcher.ready(hostId) ||
        !current ||
        current.hidden ||
        current.terminalId !== undefined ||
        current.status !== 'idle' ||
        current.agent !== agent ||
        current.worktreeId !== worktreeId
      )
        throw new Error('Open the conversation to continue.')
      hosts.router?.set(hostId, localQuotas(o.store))
      hosts.router?.check(hostId, sessionId)
    },
    notify(event) {
      o.log('usage recovery ' + event)
      o.notice(messages[o.lang()][event])
    },
  })
  const timer = setInterval(() => void worker.tick().catch(() => o.log('Usage recovery check failed.')), 15000)
  timer.unref()
  return () => {
    clearInterval(timer)
    stop()
  }
}
