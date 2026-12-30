import { ATTACH_MAX_TOTAL_BYTES, textBudget, utf8Bytes } from '@pitter/protocol'
import { addPicked, type Picked } from './attach'
import { LiveError, refKey, type Live } from './live'
import { newId } from './rooms'
import type { SessionRef } from './views'

export type SavedFile = { key: string; name: string; size: number }
export type Letter = SessionRef & {
  clientId: string
  createdAt: number
  text: string
  files: SavedFile[]
  state: 'waiting' | 'sending' | 'failed' | 'unknown' | 'closed' | 'upload'
}
export type OutboxStore = {
  read(): Letter[]
  write(list: Letter[]): void
  size(file: Picked): number
  save(key: string, file: Picked, size: number): void
  remove(key: string): void
  upload(file: SavedFile, signal: AbortSignal, progress: (sent: number) => void): Promise<string>
  clear(): void
}
export class TemporaryUploadError extends Error {}
const retryDelays = [1000, 2000, 4000]
type Retry = { attempts: number; timer?: ReturnType<typeof setTimeout>; offline: boolean }

export class Full extends Error {}
const bytes = (m: Letter) => utf8Bytes(m.text) + m.files.reduce((sum, f) => sum + f.size, 0)
const closed = (reason = '') =>
  /^(end|request_gone|not_found)$|session.*(not found|closed|does not exist)/i.test(reason)

/** Keeps subscriptions even when the user leaves the chat. Only the first
 * pending message in each chat may advance. A failed head needs a decision. */
export class Outbox {
  list: Letter[] = []
  progress?: { id: string; ratio: number }
  problem = false
  generation = 0
  private listeners = new Set<() => void>()
  private watches = new Map<string, () => void>()
  private active?: AbortController
  private store?: OutboxStore
  private unsubscribe?: () => void
  private editing?: string
  private retries = new Map<string, Retry>()

  constructor(private readonly live: Live) {}

  readonly subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  start(store: OutboxStore) {
    this.stop()
    try {
      this.list = store.read().map((m) => (m.state === 'sending' ? { ...m, state: 'unknown' } : m))
      this.store = store
      this.unsubscribe = this.live.subscribe(this.pump)
      this.refresh()
    } catch {
      this.problem = true
      this.show()
    }
  }

  stop(clear = false) {
    this.generation++
    for (const id of this.retries.keys()) this.cancelRetry(id)
    this.unsubscribe?.()
    this.active?.abort()
    this.active = undefined
    this.progress = undefined
    this.editing = undefined
    this.list = []
    this.problem = false
    for (const release of this.watches.values()) release()
    this.watches.clear()
    const store = this.store
    this.store = undefined
    this.show()
    if (clear) store?.clear()
  }

  add(ref: SessionRef, text: string, picked: Picked[], clientId = newId()) {
    const store = this.store
    if (!store || this.problem) throw new Error('storage_unavailable')
    const files = picked.map((p) => ({ key: newId(), name: p.name, size: store.size(p) }))
    const m: Letter = {
      hostId: ref.hostId,
      sessionId: ref.sessionId,
      clientId,
      text,
      files,
      createdAt: Date.now(),
      state: 'waiting',
    }
    const mine = this.list.filter((x) => refKey(x) === refKey(ref))
    if (
      this.list.length >= 100 ||
      mine.length >= 20 ||
      addPicked(
        [],
        picked.map((p, i) => ({ ...p, size: files[i]!.size })),
      ).refused
    )
      throw new Full()
    this.check(m)
    try {
      files.forEach((f, i) => store.save(f.key, picked[i]!, f.size))
      this.commit([...this.list, m])
    } catch (e) {
      for (const f of files) store.remove(f.key)
      throw e
    }
  }

  private check(m: Letter) {
    if (
      (!m.text && !m.files.length) ||
      textBudget(m.text).over ||
      m.files.some((f) => !Number.isSafeInteger(f.size) || f.size < 0)
    )
      throw new Full()
    const total = this.list.reduce((n, x) => n + (x.clientId === m.clientId ? 0 : bytes(x)), bytes(m))
    if (total > ATTACH_MAX_TOTAL_BYTES + 1024 * 1024) throw new Full()
  }

  hold(id?: string) {
    this.editing = id
    this.pump()
  }

  change(id: string, action: 'retry' | 'delete' | 'edit', text = '') {
    const m = this.list.find((x) => x.clientId === id)
    if (!m || this.progress?.id === id || m.state === 'sending') return
    if (action === 'retry') this.cancelRetry(id)
    if (action === 'delete') this.drop(m)
    else {
      const next: Letter = action === 'retry' ? { ...m, state: 'waiting' } : { ...m, text: text.trim() }
      if (action === 'edit') this.check(next)
      this.replace(m, next)
    }
    if (this.editing === id) this.hold()
  }

  private drop(m: Letter) {
    this.commit(this.list.filter((x) => x.clientId !== m.clientId))
    for (const f of m.files) this.store?.remove(f.key)
  }

  private replace(m: Letter, next: Letter) {
    this.commit(this.list.map((x) => (x.clientId === m.clientId ? next : x)))
  }

  private commit(next: Letter[]) {
    if (!this.store) throw new Error('storage_unavailable')
    this.store.write(next)
    this.list = next
    for (const id of this.retries.keys())
      if (!next.some((m) => m.clientId === id && (m.state === 'waiting' || m.state === 'sending'))) this.cancelRetry(id)
    this.refresh()
  }

  private refresh() {
    const wanted = new Map(
      this.list.filter((m) => m.state === 'waiting' || m.state === 'sending').map((m) => [refKey(m), m]),
    )
    for (const [key, release] of this.watches)
      if (!wanted.has(key)) {
        release()
        this.watches.delete(key)
      }
    for (const [key, m] of wanted) if (!this.watches.has(key)) this.watches.set(key, this.live.open(m))
    this.show()
    this.pump()
  }

  private show() {
    this.list = [...this.list]
    for (const fn of this.listeners) fn()
  }

  private cancelRetry(id: string) {
    clearTimeout(this.retries.get(id)?.timer)
    this.retries.delete(id)
  }

  private defer(id: string, offline: boolean) {
    const attempts = this.retries.get(id)?.attempts ?? 0
    const delay = retryDelays[attempts]
    // A persistent offline refusal waits for the next connection instead of spinning.
    if (!delay && !offline) return false
    const retry: Retry = { attempts: attempts + 1, offline }
    this.retries.set(id, retry)
    if (delay)
      retry.timer = setTimeout(() => {
        delete retry.timer
        this.pump()
      }, delay)
    return true
  }

  private readonly pump = () => {
    if (!this.live.online) {
      for (const [id, retry] of this.retries) if (retry.offline) this.cancelRetry(id)
      return
    }
    if (!this.store || this.active || this.problem) return
    const seen = new Set<string>()
    for (const m of this.list) {
      const key = refKey(m)
      if (seen.has(key)) continue
      seen.add(key)
      if (m.state !== 'waiting' || m.clientId === this.editing) continue
      const talk = this.live.talk(m)
      if (talk.phase === 'ended' && closed(talk.reason)) {
        try {
          this.commit(
            this.list.map((x) => (refKey(x) === key && x.state === 'waiting' ? { ...x, state: 'closed' } : x)),
          )
        } catch {
          this.problem = true
          this.show()
        }
        return
      }
      if (talk.phase !== 'live') continue
      const retry = this.retries.get(m.clientId)
      if (retry?.timer !== undefined || (retry && retry.attempts > retryDelays.length)) continue
      this.active = new AbortController()
      void this.deliver(m, this.store, this.active.signal)
      return
    }
  }

  private failure(id: string, posted: boolean, code: string, error: unknown): Letter['state'] {
    if (!posted) {
      if (error instanceof TemporaryUploadError && this.defer(id, false)) return 'waiting'
      return 'upload'
    }
    if (code === 'offline') {
      if (this.live.online) this.defer(id, true)
      return 'waiting'
    }
    if (code === 'outcome_unknown') return 'unknown'
    return ['not_found', 'request_gone', 'host_not_found'].includes(code) ? 'closed' : 'failed'
  }

  private async deliver(m: Letter, store: OutboxStore, signal: AbortSignal) {
    let posted = false
    try {
      this.progress = { id: m.clientId, ratio: 0 }
      this.show()
      const ids: string[] = []
      const total = m.files.reduce((n, f) => n + f.size, 0)
      let done = 0
      for (const file of m.files) {
        ids.push(
          await store.upload(file, signal, (sent) => {
            if (signal.aborted) return
            this.progress = { id: m.clientId, ratio: Math.min(1, (done + sent) / Math.max(total, 1)) }
            this.show()
          }),
        )
        if (signal.aborted) return
        done += file.size
      }
      if (this.live.talk(m).phase !== 'live') return
      // Uploads are replaceable. From this durable boundary onwards a crash
      // must leave a question for the user, never an automatic resend.
      this.replace(m, { ...m, state: 'sending' })
      posted = true
      await this.live.say(m, m.text, ids, m.clientId)
      if (!signal.aborted) this.drop(m)
    } catch (e) {
      if (signal.aborted) return
      const code = e instanceof LiveError ? e.code : 'outcome_unknown'
      const state = this.failure(m.clientId, posted, code, e)
      try {
        this.replace(m, { ...m, state })
      } catch {
        this.list = this.list.map((x) => (x.clientId === m.clientId ? { ...x, state } : x))
        this.problem = true
      }
    } finally {
      if (!signal.aborted) {
        this.active = undefined
        this.progress = undefined
        this.show()
        this.pump()
      }
    }
  }
}
