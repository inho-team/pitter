import {
  ClusterId,
  ClusterMove,
  ClusterReport,
  ClusterRequest as Request,
  type ClusterSummary,
  type ClusterWaitReason as Reason,
} from '@pitter/protocol'

import { allowed, compareHosts, validLoad, type Candidate, type FleetLoad, type FleetPolicy } from './fleet-policy.js'

function measurement(n?: number, max = Infinity) {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= max ? n : null
}

// Only retain displayable measurements when a host disconnects.
function observation(at: number, report?: ClusterReport, load?: FleetLoad) {
  return {
    at,
    ramGB: report?.ramGB ?? null,
    diskGB: report?.diskGB ?? null,
    cpuPercent: measurement(load?.cpuPercent, 100),
    swapGB: measurement(load?.swapGB),
    waiting: validLoad(load)?.waiting ?? null,
    oldestWaitMs: measurement(load?.oldestWaitMs),
    coordinatorActive: validLoad(load)?.coordinatorActive ?? null,
  }
}
type Observation = ReturnType<typeof observation>
const ttl = 30000
type Host = { load?: FleetLoad; report: ClusterReport | undefined; until: number }
type Owner = { id: string; host: string; fencing_token: number }
type Active = Owner & { state: 'leased' | 'running'; until: number }
type Status = Active | { state: 'waiting'; reason: Reason } | { state: 'done' | 'uncertain' }
type Entry = { queued: number; choice?: Candidate; request: Request; status: Status }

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
  private known = new Map<string, Observation>()
  private jobs = new Map<string, Entry>()
  private token = 0

  constructor(private readonly fleet?: FleetPolicy) {}

  isCoordinator(project: string, session: string) {
    return this.fleet?.coordinator(project, session) === true
  }

  decision(id: string) {
    const choice = this.jobs.get(id)?.choice
    return choice && { ...choice }
  }

  report(id: string, input: unknown, now: number, load?: FleetLoad) {
    this.expire(now)
    const host = ClusterId.parse(id)
    const report = ClusterReport.safeParse(input).data
    const observed = observation(now, report, load)
    this.known.set(host, observed)
    this.hosts.set(host, { report, load: validLoad(load), until: now + (this.fleet ? 45000 : ttl) })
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
    const entry: Entry = this.jobs.get(request.id) ?? {
      request,
      queued: now,
      status: { state: 'waiting', reason: 'offline' },
    }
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
    if (this.fleet && request.kind !== 'ai' && host !== request.host) return 'capability'
    if (this.fleet && request.kind === 'ai') {
      const choice = this.jobs.get(request.id)?.choice
      if (choice && choice.host !== host) return 'capability'
      if (!allowed(this.fleet, request, host)) return 'capability'
      if (this.hosts.has(host) && !this.hosts.get(host)?.load) return 'missing'
    }
    return blocked(request, this.hosts.get(host), this.reserved(pool(request), host, exclude))
  }

  // A dashboard read must not expire a lease, schedule waiting work or reserve a slot.
  aiCapacity(id: string, now: number) {
    const host = this.hosts.get(id)
    const observed = this.known.get(id)
    if (!host?.report || !host.load || !observed || !Number.isFinite(now)) return
    if (!Number.isFinite(host.until) || now < observed.at || now >= host.until) return
    const { ai, sleeping, ramGB } = host.report
    if (sleeping || ramGB < 3) return
    let free = ai.limit - ai.used
    for (const { request, status } of this.jobs.values()) {
      if (request.kind !== 'ai' || !('host' in status) || status.host !== id) continue
      if (status.until <= now) {
        if (status.state === 'running') return
        continue
      }
      free--
    }
    return Math.max(0, free)
  }

  private observedJobs(id: string, now: number, online: boolean) {
    const reserved = { ai: 0, build: 0, device: 0 }
    const uncertain = new Set<ReturnType<typeof pool>>()
    let coordinator = false
    let queuedHere = 0
    let oldest: number | undefined
    for (const entry of this.jobs.values()) {
      const { request, status } = entry
      const kind = pool(request)
      if ('host' in status) {
        if (status.host !== id) continue
        if (online && status.until > now) {
          reserved[kind]++
          if (kind === 'ai' && this.coordinator(entry)) coordinator = true
          continue
        }
        // An expired lease can wait again, but a running owner may still be working.
        if (status.state === 'running') {
          uncertain.add(kind)
          continue
        }
      } else if (status.state !== 'waiting' || (entry.choice?.host ?? request.host) !== id) continue
      if (kind === 'ai') {
        queuedHere++
        oldest ??= entry.queued
      }
    }
    return { reserved, uncertain, coordinator, queuedHere, oldest }
  }

  observations(now: number) {
    return Array.from(this.known, ([id, last]) => {
      const current = this.hosts.get(id)
      const host = current && now >= last.at && now < current.until ? current : undefined
      const data = host?.report
      const { reserved, uncertain, coordinator, queuedHere, oldest } = this.observedJobs(id, now, !!host)
      const active = coordinator || last.coordinatorActive
      const slots = (kind: ReturnType<typeof pool>) =>
        data && !uncertain.has(kind) ? { used: data[kind].used + reserved[kind], limit: data[kind].limit } : null
      return {
        id,
        ...last,
        state: !host ? 'offline' : !data || !host.load ? 'missing' : 'online',
        ai: slots('ai'),
        build: slots('build'),
        device: slots('device'),
        coordinatorActive: !active && uncertain.has('ai') ? null : active,
        queuedHere,
        oldestHereMs: oldest === undefined ? null : now - oldest,
      }
    })
  }

  summary(now: number): ClusterSummary {
    this.expire(now)
    this.schedule(now)
    const hosts = Array.from(this.known.keys(), (id) => {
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

  private coordinator(entry: Entry) {
    const item = this.fleet?.work(entry.request.id)
    return item && this.fleet?.coordinator(item.project, item.session)
  }

  private select(entry: Entry) {
    const candidates: Candidate[] = []
    for (const [host, data] of this.hosts) {
      if (!data.report || !data.load || this.reason(entry.request, host)) continue
      const { used, limit } = data.report.ai
      const free = limit - used - this.reserved('ai', host)
      candidates.push({ host, free, waiting: data.load.waiting, local: host === entry.request.host })
    }
    return candidates.sort(compareHosts)[0]
  }

  private prioritize(head: Entry, candidate: Candidate, now: number) {
    const { host, free } = candidate
    if (
      free !== 1 ||
      now - head.queued >= 90000 ||
      this.coordinator(head) ||
      this.hosts.get(host)?.load?.coordinatorActive
    )
      return head
    let next: Entry | undefined
    for (const entry of this.jobs.values()) {
      if (entry.request.kind !== 'ai' || !this.coordinator(entry)) continue
      if ('host' in entry.status && entry.status.host === host) return head
      if (!next && entry.status.state === 'waiting' && this.select(entry)?.host === host) next = entry
    }
    return next ?? head
  }

  private scheduleFleet(head: Entry, now: number) {
    while (head.status.state === 'waiting') {
      const candidate = this.select(head)
      if (!candidate) {
        head.status.reason = this.reason(head.request, head.choice?.host ?? head.request.host) ?? 'full'
        return
      }
      const selected = this.prioritize(head, candidate, now)
      selected.choice ??= { ...candidate, local: candidate.host === selected.request.host }
      this.assign(selected, candidate.host, now)
    }
  }

  private schedule(now: number) {
    for (const entry of this.jobs.values()) {
      if (entry.status.state !== 'waiting') continue
      if (this.fleet && entry.request.kind === 'ai') {
        this.scheduleFleet(entry, now)
        continue
      }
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
    if (this.fleet && request.kind === 'ai') return false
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
    if (this.fleet && entry.request.kind === 'ai' && this.reason(entry.request, owner.host, entry)) return false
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
