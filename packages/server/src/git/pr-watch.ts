import { reviewKey as checkTarget } from '../shared/review-key.js'
import type { HostsService } from '../hosts/hosts-service.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import { EventEmitter } from 'node:events'
import type { TreeRepo, WatchedReview } from '@pitter/protocol'
import { ReviewService } from './reviews.js'
type Notify = (
  ref: Pick<WatchedReview, 'hostId' | 'worktreeId'>,
  url: string,
  head: string,
  name: string,
  failed: boolean,
) => void

export function watchReviews(hosts: HostsService, deps: OrcaDeps, notify: Notify) {
  const watch = new PrWatchService(new ReviewService(hosts, deps), notify)
  const observe = watch.observe.bind(watch)
  const keep = () => watch.keep(new Set(hosts.summaries().map((h) => h.id)))
  hosts.on('observed', observe)
  hosts.on('hosts', keep)
  watch.once('stop', () => {
    hosts.off('observed', observe)
    hosts.off('hosts', keep)
  })
  return watch
}

type Job = {
  hostId: string
  worktreeId: string
  repoId: string
  branch: string
  retryUntil?: number
  link: string
  due: number
  errors: number
  snapshot?: WatchedReview
}
const idle = 300000
const running = 45000

/** Uses existing tree scans for discovery. Bound concurrent RPCs across all devices. */
export class PrWatchService extends EventEmitter {
  private jobs = new Map<string, Job>()
  private active = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  constructor(
    private reviews: Pick<ReviewService, 'status' | 'checks'>,
    private notify: Notify,
  ) {
    super()
  }

  snapshot() {
    return [...this.jobs.values()].flatMap((j) => (j.snapshot ? [j.snapshot] : []))
  }
  private stopped = false
  stop() {
    this.stopped = true
    this.emit('stop')
    clearTimeout(this.timer)
    this.jobs.clear()
  }
  keep(ids: Set<string>) {
    for (const j of this.jobs.values()) if (!ids.has(j.hostId)) this.observe(j.hostId, [])
  }

  observe(hostId: string, repos: TreeRepo[]) {
    if (this.stopped) return
    const seen = new Set<string>()
    for (const repo of repos) {
      if (repo.kind === 'krill' || repo.folderOnly) continue
      for (const w of repo.worktrees) {
        if (!w.branch) continue
        const key = checkTarget(hostId, w.id)
        seen.add(key)
        const old = this.jobs.get(key)
        const link = w.links?.find((l) => l.kind === 'pr')?.url ?? ''
        if (old?.branch === w.branch && old.link === link && old.repoId === repo.id) continue
        this.jobs.set(key, {
          hostId,
          worktreeId: w.id,
          repoId: repo.id,
          branch: w.branch,
          link,
          due: Date.now(),
          errors: 0,
        })
        if (old?.snapshot) this.emit('change')
      }
    }
    for (const [key, j] of this.jobs)
      if (j.hostId === hostId && !seen.has(key)) {
        this.jobs.delete(key)
        if (j.snapshot) this.emit('change')
      }
    this.schedule()
  }

  // A manual lookup may discover a PR opened outside Pitter on an already known branch.
  found(host: string, id: string, status: WatchedReview['status']) {
    const job = this.jobs.get(checkTarget(host, id))
    if (
      job &&
      status.pr &&
      isOpen(status.pr.state) &&
      (!job.snapshot ||
        job.snapshot.status.pr?.head !== status.pr.head ||
        job.snapshot.status.pr?.url !== status.pr.url)
    )
      this.refresh(host, id)
  }

  refresh(host: string, id: string) {
    const j = this.jobs.get(checkTarget(host, id))
    if (j) {
      // A queued read may still be returning results from before the rerun.
      this.jobs.set(checkTarget(host, id), { ...j, due: Date.now(), retryUntil: Date.now() + idle })
      this.schedule()
    }
  }

  private schedule() {
    clearTimeout(this.timer)
    if (this.active >= 3) return
    let due = Infinity
    for (const j of this.jobs.values()) due = Math.min(j.due, due)
    if (Number.isFinite(due)) this.timer = setTimeout(() => this.tick(), Math.max(0, due - Date.now()))
    this.timer?.unref?.()
  }

  private tick() {
    for (const [key, j] of this.jobs) {
      if (this.active >= 3) break
      if (j.due > Date.now()) continue
      this.active++
      j.due = Infinity
      void this.read(key, j).finally(() => {
        this.active--
        this.schedule()
      })
    }
    this.schedule()
  }

  private async read(target: string, j: Job) {
    const { hostId, worktreeId } = j
    try {
      const status = await this.reviews.status(hostId, worktreeId, true, j.repoId)
      if (this.jobs.get(target) !== j) return
      const pr = status.pr
      if (lookupFailed(status)) throw new Error('PR lookup unavailable')
      const open = pr && isOpen(pr.state)
      const checks = open
        ? await this.reviews.checks(
            hostId,
            {
              worktree: worktreeId,
              number: pr.number,
              ...(pr.repo ? { repo: pr.repo } : {}),
              ...(pr.head ? { head: pr.head } : {}),
            },
            true,
            j.repoId,
          )
        : []
      if (this.jobs.get(target) !== j) return
      const current = checks.filter((c) => !c.stale)
      const pending = checksPending(current)
      j.errors = 0
      j.due = nextRead(j, status, pending)
      const next = { hostId, worktreeId, target, status, checks }
      if (!pr && !j.snapshot) return
      if (JSON.stringify(next) === JSON.stringify(j.snapshot)) return
      j.snapshot = next
      this.emit('change')
      if (!open) return
      // Older providers omit head. Coalesce those alerts per PR until a SHA becomes available.
      const failed = outcome(current, pending)
      if (failed !== undefined)
        this.notify({ hostId, worktreeId }, pr.url, pr.head ?? 'unknown', `${status.branch} #${pr.number}`, failed)
    } catch {
      j.due = Date.now() + Math.min(900000, running * 2 ** Math.min(j.errors++, 5))
    }
  }
}

function checksPending(current: WatchedReview['checks']) {
  return !current.length || current.some((c) => c.status !== 'completed' || c.conclusion === 'pending')
}

function outcome(current: WatchedReview['checks'], pending: boolean) {
  const failed = current.some(
    (c) => c.status === 'completed' && (c.conclusion === 'failure' || c.conclusion === 'timed_out'),
  )
  if (
    failed ||
    (!pending &&
      current.every((c) => c.conclusion === 'success' || c.conclusion === 'skipped') &&
      current.some((c) => c.conclusion === 'success'))
  )
    return failed
  return undefined
}

function nextRead(job: Job, status: WatchedReview['status'], pending: boolean) {
  const now = Date.now()
  if (now < (job.retryUntil ?? 0)) return now + running
  // Check for an externally opened PR only on supported, non-default branches.
  if (!status.pr) return status.repo && status.block !== 'default_branch' ? now + idle : Infinity
  if (!isOpen(status.pr.state)) return Infinity
  return now + (pending || status.pr.checks === 'pending' ? running : idle)
}

function lookupFailed(status: WatchedReview['status']) {
  return !status.pr && (status.message || status.link || status.block === 'auth_required')
}

function isOpen(state: string) {
  return state === 'open' || state === 'draft'
}
