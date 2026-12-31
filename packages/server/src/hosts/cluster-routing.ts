import {
  ClusterId,
  ClusterMove,
  ClusterReport,
  ClusterRequest as Request,
  type ClusterSummary,
  type ClusterWaitReason as Reason,
} from '@pitter/protocol'

const ttl = 30000
type Host = { report: ClusterReport | undefined; until: number }
type Owner = { id: string; host: string; fencing_token: number }
type Active = Owner & { state: 'leased' | 'running'; until: number }
type Status = Active | { state: 'waiting'; reason: Reason } | { state: 'done' | 'uncertain' }
type Entry = { request: Request; status: Status }

function pool(request: Request) {
  return request.kind === 'render' ? 'build' : request.kind
}

function blocked(request: Request, host: Host | undefined, reserved: number): Reason | undefined {
  if (!host) return 'offline'
  const data = host.report
  if (!data) return 'missing'
  if (!request.requires.every((tag) => data.tags.includes(tag))) return 'capability'
  if (data.sleeping || (request.placement === 'portable' && data.battery !== null && data.battery <= 20)) return 'power'
  if (data.ramGB < 3) return 'memory'
  const kind = pool(request)
  if (kind === 'build' && data.diskGB < (request.kind === 'render' ? 100 : 70)) return 'disk'
  const { used, limit } = data[kind]
  if (used + reserved >= limit) return 'full'
}

// Single coordinator, synchronous transitions. Only its clock sets deadlines.
// A lease authorizes a start attempt, never the execution itself.
export class ClusterRouter {
  private hosts = new Map<string, Host>()
  private known = new Set<string>()
  private jobs = new Map<string, Entry>()
  private token = 0

  report(id: string, input: unknown, now: number) {
    this.expire(now)
    const host = ClusterId.parse(id)
    this.known.add(host)
    this.hosts.set(host, { report: ClusterReport.safeParse(input).data, until: now + ttl })
    for (const entry of this.jobs.values()) {
      if (entry.status.state !== 'leased' || entry.status.host !== host) continue
      const reason = this.reason(entry.request, host, entry)
      if (reason) entry.status = { state: 'waiting', reason }
    }
    this.schedule(now)
  }

  disconnect(id: string, now: number) {
    this.hosts.delete(id)
    this.expire(now)
    this.schedule(now)
  }

  submit(input: Request, now: number): Status {
    const request = Request.parse(input)
    this.expire(now)
    const entry: Entry = this.jobs.get(request.id) ?? { request, status: { state: 'waiting', reason: 'offline' } }
    this.jobs.set(request.id, entry)
    this.schedule(now)
    return { ...entry.status }
  }

  private expire(now: number) {
    for (const [id, host] of this.hosts) if (host.until <= now) this.hosts.delete(id)
    for (const entry of this.jobs.values()) {
      const s = entry.status
      if (!('until' in s) || (s.until > now && this.hosts.has(s.host))) continue
      // A lost completion acknowledgement cannot safely trigger another start.
      entry.status = s.state === 'running' ? { state: 'uncertain' } : { state: 'waiting', reason: 'offline' }
    }
  }

  private reserved(kind: ReturnType<typeof pool>, host: string, exclude?: Entry) {
    let reserved = 0
    for (const entry of this.jobs.values()) {
      const s = entry.status
      if (entry !== exclude && 'host' in s && s.host === host && pool(entry.request) === kind) reserved++
    }
    return reserved
  }

  private reason(request: Request, host: string, exclude?: Entry) {
    return blocked(request, this.hosts.get(host), this.reserved(pool(request), host, exclude))
  }

  summary(now: number): ClusterSummary {
    this.expire(now)
    this.schedule(now)
    const hosts = Array.from(this.known, (id) => {
      const host = this.hosts.get(id)
      if (!host) return { id, state: 'offline' as const }
      const report = host.report
      if (!report) return { id, state: 'missing' as const }
      const count = (kind: ReturnType<typeof pool>) => ({
        used: report[kind].used + this.reserved(kind, id),
        limit: report[kind].limit,
      })
      return { id, state: 'online' as const, ai: count('ai'), build: count('build'), device: count('device') }
    })
    const waiting = Array.from(this.jobs.values()).flatMap(({ status, request }) =>
      status.state === 'waiting'
        ? [
            {
              ...request,
              requires: [...request.requires],
              reason: status.reason,
              destinations: [...this.hosts.keys()].filter((id) => this.canMove(request, id)),
            },
          ]
        : [],
    )
    return { hosts, waiting }
  }

  private assign(entry: Entry, host: string, now: number) {
    entry.status = { id: entry.request.id, host, state: 'leased', fencing_token: ++this.token, until: now + ttl }
  }

  private schedule(now: number) {
    for (const entry of this.jobs.values()) {
      if (entry.status.state !== 'waiting') continue
      const r = entry.request
      const reason = this.reason(r, r.host)
      if (!reason) this.assign(entry, r.host, now)
      else {
        entry.status = { state: 'waiting', reason }
        if (r.placement === 'pinned') continue
        for (const id of this.hosts.keys()) {
          if (this.reason(r, id)) continue
          this.assign(entry, id, now)
          break
        }
      }
    }
  }

  private canMove(request: Request, target: string) {
    if (request.placement === 'pinned' || request.host === target) return false
    const reason = this.reason(request, target)
    return !reason || reason === 'full'
  }

  move(input: ClusterMove, now: number) {
    const { id, to: target } = ClusterMove.parse(input)
    this.expire(now)
    const entry = this.jobs.get(id)
    if (!entry || entry.status.state !== 'waiting' || !this.canMove(entry.request, target)) return false
    entry.request.host = target
    this.schedule(now)
    return true
  }

  private owned(owner: Owner, now: number) {
    this.expire(now)
    const entry = this.jobs.get(owner.id)
    const s = entry?.status
    if (!s || !('host' in s) || s.host !== owner.host || s.fencing_token !== owner.fencing_token) return
    return entry
  }

  start(owner: Owner, now: number) {
    const entry = this.owned(owner, now)
    if (entry?.status.state !== 'leased') return false
    entry.status = { ...entry.status, state: 'running' }
    return true
  }

  renew(owner: Owner, now: number) {
    const entry = this.owned(owner, now)
    if (entry?.status.state !== 'running' || !this.hosts.get(owner.host)?.report) return false
    entry.status.until = now + ttl
    return true
  }

  finish(owner: Owner, now: number) {
    const entry = this.owned(owner, now)
    if (entry?.status.state !== 'running') return false
    entry.status = { state: 'done' }
    this.schedule(now)
    return true
  }
}
