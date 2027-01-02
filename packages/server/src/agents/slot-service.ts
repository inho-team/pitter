import { randomUUID } from 'node:crypto'
import type { SlotAction, SlotStatus, SlotWait } from '@pitter/protocol'
import type { Store } from '../storage/store.js'
import type { Session } from './local-session-history.js'
import type { ActiveTurn } from './local-turn.js'
import { AiSlots } from './ai-slots.js'
import { monitorSlots } from './slot-pressure.js'

type Role = (host: string, tree: string, session: string) => boolean
export class SlotService {
  private pools = new Map<string, AiSlots>()
  private readonly stop?: () => void
  private level: SlotStatus['pressure'] = 'normal'
  constructor(
    private store: Store,
    private sessions: ReadonlyMap<string, Session>,
    private role?: Role,
    dir?: string,
    private resources?: (host: string) => SlotStatus['resources'],
  ) {
    if (dir) {
      this.level = 'critical'
      this.stop = monitorSlots(dir, (level) => {
        this.level = level
        for (const pool of this.pools.values()) pool.sample(level)
      })
    }
  }

  dispose() {
    this.stop?.()
  }

  private pool(host: string) {
    let pool = this.pools.get(host)
    if (!pool) {
      pool = new AiSlots()
      pool.configure(this.store.getSetting('ai.limit.' + host, 6))
      pool.sample(this.level)
      this.pools.set(host, pool)
    }
    return pool
  }

  private external(host: string) {
    return this.store.getSetting<string[]>('ai.external.' + host, [])
  }

  status(hostId: string): SlotStatus {
    const review = [...this.sessions.values()]
      .filter((s) => s.summary.hostId === hostId && s.phase === 'uncertain')
      .map((s) => s.summary.sessionId)
    return {
      hostId,
      resources: this.resources?.(hostId) ?? { build: null, device: null },
      ...this.pool(hostId).snapshot(),
      review,
      externalAgents: this.external(hostId),
    }
  }

  change(host: string, action: SlotAction) {
    const pool = this.pool(host)
    switch (action.op) {
      case 'urgent':
        return pool.urgent(action.id)
      case 'cancel':
        return pool.cancel(action.id)
      case 'configure':
        this.store.setSetting('ai.limit.' + host, action.limit)
        pool.configure(action.limit)
        return true
      case 'external': {
        const agents = new Set(this.external(host))
        if (action.enabled) agents.add(action.agent)
        else agents.delete(action.agent)
        this.store.setSetting('ai.external.' + host, [...agents])
        return true
      }
    }
  }

  private waits = new Map<string, (reason: SlotWait, result: Promise<void>) => Promise<void>>()

  wait(key: string, reason: SlotWait, result: Promise<void>) {
    return this.waits.get(key)?.(reason, result) ?? result
  }

  enter(s: Session, active: ActiveTurn, hook: boolean) {
    const { hostId, sessionId, worktreeId, agent } = s.summary
    const pool = this.pool(hostId)
    const lease = pool.enter(
      {
        id: s.userId,
        sessionId,
        worktreeId,
        direct: s.directTurn === true,
        coordinator: this.role?.(hostId, worktreeId, sessionId) === true,
      },
      active.controller.signal,
      () => active.interrupt(() => {}),
      hook || this.external(hostId).includes(agent),
    )
    const key = randomUUID()
    const tools = () => [...active.items.values()].filter((i) => i.tool?.state === 'running')
    const approvals = new Set<string>()
    const wait = <T>(reason: SlotWait, result: Promise<T>, toolId?: string) => {
      const id = toolId ? s.userId + ':' + toolId : undefined
      if (id) approvals.add(id)
      const pending = lease.wait(reason, result, () => {
        const running = tools()
        if (reason === 'answer' || reason === 'approval')
          return running.some((i) => i.tool?.name !== 'AskUserQuestion' && !approvals.has(i.id))
        return running.length !== 1
      })
      return id ? pending.finally(() => approvals.delete(id)) : pending
    }
    this.waits.set(key, wait)
    return {
      ready: lease.ready,
      key,
      wait,
      finish: () => {
        this.waits.delete(key)
        lease.finish()
      },
    }
  }
}
