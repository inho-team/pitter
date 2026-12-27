import type { AgentSummary } from '@pitter/protocol'
import type { HostsService } from '../hosts/hosts-service.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import type { Store } from '../storage/store.js'
import type { AgentRelay } from './agent-relay.js'
import type { AgentStatusWatcher } from './agent-status.js'
import type { SendReceipts } from './send-receipts.js'
import { UsageRecovery } from './usage-recovery.js'

const messages = {
  en: {
    resuming: 'Sending a continuation request.',
    sent: 'Continuation sent.',
    stopped: 'Automatic continuation stopped. Check the conversation.',
  },
  ko: {
    resuming: '이어서 작업하도록 요청합니다.',
    sent: '작업을 이어서 진행하도록 요청했습니다.',
    stopped: '자동 재개를 중단했습니다. 대화를 확인하세요.',
  },
}

export function startUsageWorker(o: {
  store: Store
  hosts: HostsService
  watcher: AgentStatusWatcher
  agents: AgentRelay
  deps: OrcaDeps
  receipts: SendReceipts
  enabled(): boolean
  lang(): 'en' | 'ko'
  notice(text: string): void
  log(line: string): void
}) {
  const { hosts, watcher, agents, deps } = o
  const worker = new UsageRecovery({
    store: o.store,
    receipts: o.receipts,
    enabled: o.enabled,
    now: Date.now,
    summary: (h, s) => watcher.find(h, s),
    exhausted: (h, engine) => hosts.router?.exhausted(h, engine) ?? [],
    supported: (h) => hosts.capabilities(h).includes('agent-session.send-usage-limit-continuation.v1'),
    native: async (h) => {
      const setting = (await deps.hostPreferences.get(hosts.connection(h))).values.autoContinue
      // A host with native ownership but no readable preference is not safe to wake.
      return (
        setting === true ||
        (setting === undefined && hosts.capabilities(h).includes('agent-session.usage-limit-auto-continue.v1'))
      )
    },
    refresh: async (h) => {
      const { usage, conn } = hosts.usageFor(h)
      const engines = await usage.get(conn, { refresh: true })
      hosts.router?.set(h, engines)
      return engines
    },
    load: async ({ hostId: h, sessionId: s }) => {
      agents.handoffs.writable(h, s)
      if (agents.state(h, s).working || !watcher.ready(h)) throw new Error('Session is not idle')
      hosts.router?.check(h, s)
      return deps.agentLoad(hosts.connection(h), s)
    },
    send: async ({ hostId: h, sessionId: s, itemId }, fence, check) => {
      const result = await deps.sendAgentMessage(
        hosts.connection(h),
        s,
        fence,
        o.lang() === 'ko' ? '계속 진행하세요.' : 'Continue.',
        [],
        { recovery: { itemId, check } },
      )
      agents.setFence(h, s, result.fence)
    },
    notify: (event, engine) => {
      o.log('usage recovery ' + event)
      o.notice(engine + ' · ' + messages[o.lang()][event])
    },
    update: (host, session) => agents.updateUsage(host, session),
  })
  agents.recovery = worker
  const status = (_host: string, list: AgentSummary[]) => {
    for (const s of list) worker.status(s)
  }
  watcher.on('agents', status)
  const timer = setInterval(() => void worker.tick().catch(() => o.log('Usage recovery check failed.')), 15000)
  timer.unref()
  return () => {
    clearInterval(timer)
    watcher.off('agents', status)
    worker.close()
  }
}
