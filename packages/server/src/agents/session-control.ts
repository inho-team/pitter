import { randomUUID } from 'node:crypto'
import type { StopState } from '@pitter/protocol'

type Interrupt = {
  id: string
  at: number
  turn?: string
  timer?: ReturnType<typeof setTimeout>
  dispatch?: () => void
  finish: () => void
  result: Promise<void>
  force: boolean
}

/** One live subscription owns the interrupt. Neither cancel nor close queues behind a provider call. */
export class SessionControl {
  private pending?: Interrupt
  private sending = new Set<symbol>()
  closing = false
  constructor(
    private readonly publish: () => void,
    private readonly log: (line: string) => void,
  ) {}
  get activeSend() {
    return this.sending.size > 0
  }
  get state(): StopState | undefined {
    const p = this.pending
    return p ? { id: p.id, elapsed: Date.now() - p.at, force: p.force && !this.closing } : undefined
  }
  begin() {
    const token = Symbol()
    this.sending.add(token)
    this.publish()
    return (failed: boolean) => {
      if (!this.sending.has(token)) return
      const release = () => {
        if (!this.sending.delete(token)) return
        if (failed && !this.activeSend) this.reset()
        this.publish()
      }
      // A receipt can precede the stream's first working batch.
      if (failed) release()
      else setTimeout(release, 5000).unref()
    }
  }
  started() {
    if (!this.activeSend) return
    this.sending.clear()
    this.publish()
  }
  reset() {
    const p = this.pending
    if (!p) return
    this.pending = undefined
    clearTimeout(p.timer)
    p.finish()
    this.publish()
  }
  update(turn: string | undefined, ended: boolean) {
    const p = this.pending
    if (!p) return
    if (ended || (turn && p.turn && turn !== p.turn)) return this.reset()
    if (turn) {
      p.turn = turn
      p.dispatch?.()
    }
  }
  stop(turn: string | undefined, conversation: boolean, cancel: (turn?: string) => Promise<void>) {
    if (this.pending) return this.pending.result
    const { promise, resolve, reject } = Promise.withResolvers<void>()
    const p: Interrupt = {
      id: randomUUID(),
      at: Date.now(),
      ...(turn ? { turn } : {}),
      finish: resolve,
      result: promise,
      force: false,
    }
    this.pending = p
    const dispatch = () => {
      if (this.pending !== p || !p.dispatch) return
      delete p.dispatch
      clearTimeout(p.timer)
      p.timer = setTimeout(() => {
        if (this.pending !== p) return
        p.force = true
        this.publish()
      }, 10000)
      void cancel(p.turn).then(
        () => {
          this.log('agent.stop accepted')
          resolve()
        },
        (err: unknown) => {
          this.log('agent.stop failed')
          reject(err)
          if (this.pending === p) this.reset()
        },
      )
    }
    p.dispatch = dispatch
    this.publish()
    if (turn || conversation) dispatch()
    else p.timer = setTimeout(dispatch, 5000)
    return promise
  }
  async force(id: string, close: () => Promise<void>) {
    if (!this.pending?.force || id !== this.pending.id || this.closing)
      throw new Error('Stop is no longer eligible for force stop.')
    this.closing = true
    this.publish()
    try {
      await close()
      this.log('agent.forceStop closed')
    } catch (err) {
      this.closing = false
      this.publish()
      this.log('agent.forceStop failed')
      throw err
    }
  }
}
