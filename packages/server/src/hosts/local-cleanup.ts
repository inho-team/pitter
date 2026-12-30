import { execFile } from 'node:child_process'
import { isDeepStrictEqual, promisify } from 'node:util'
import { CleanupRules, ProjectCleanup, type CleanupDraft, type CleanupReport } from '@pitter/protocol'
import { projectGit, type LocalProjects } from '../projects/local-projects.js'
import type { Store } from '../storage/store.js'
import { isolatedKey, reserveRemoval } from '../storage/team-worktrees.js'
import { invalid } from './settings-error.js'
import { inspectCleanup, stillIdle, type CleanupContext } from './local-cleanup-policy.js'

const key = 'localCleanup'
const scheduleKey = key + '.scheduled'
const historyKey = key + '.history'
const defaults: CleanupRules = {
  merged: { enabled: false },
  unchanged: { enabled: false, afterDays: 14 },
  inactive: { enabled: false, afterDays: 30, action: 'archive' },
  automationRuns: { enabled: false },
  orchestrationWorkers: { enabled: false },
  botWorkspaces: { enabled: false },
  keepWhen: 'any-local-files',
}
type Run = CleanupReport['runs'][number]
type Tree = Awaited<ReturnType<LocalProjects['checkout']>>
type Review = NonNullable<Awaited<ReturnType<typeof inspectCleanup>>>
type Target = { project: string; workspace: string }
export async function diskUsage(path: string) {
  const result = await promisify(execFile)('du', ['-sk', path], { timeout: 10000 }).catch(() => undefined)
  const blocks = Number(result?.stdout.split(/\s+/, 1)[0])
  return Number.isSafeInteger(blocks) && blocks >= 0 ? blocks * 1024 : undefined
}
export function override(store: Store, id: string) {
  return ProjectCleanup.parse(store.getSetting(key + '.' + id, null))
}
function custom({ project, rules }: CleanupDraft): ProjectCleanup {
  if (!project || project.mode === 'inherit') return null
  return project.mode === 'off' ? { mode: 'off' } : { mode: 'custom', rules }
}

export class LocalCleanup {
  private controller = new AbortController()
  private timer?: ReturnType<typeof setTimeout>
  private nextRunAt: number | null = null
  private pending: Promise<void> | undefined
  private revision = 0
  constructor(
    private store: Store,
    private projects: LocalProjects,
    private context: CleanupContext,
  ) {}
  get() {
    return CleanupRules.parse(this.store.getSetting(key, defaults))
  }
  report(): CleanupReport {
    return { running: !!this.pending, nextRunAt: this.nextRunAt, runs: this.store.getSetting<Run[]>(historyKey, []) }
  }
  private check({ before, project }: CleanupDraft) {
    if (
      this.controller.signal.aborted ||
      !isDeepStrictEqual(this.get(), before) ||
      (project && !isDeepStrictEqual(override(this.store, project.id), project.before))
    )
      invalid()
  }
  private async inventory(input: CleanupDraft) {
    const list = await this.projects.list()
    this.check(input)
    const id = input.project?.id
    if (id && !list.repos.some((r) => r.id === id)) invalid()
    if (id) list.worktrees = list.worktrees.filter((w) => w.repoId === id)
    return list
  }
  private scopes() {
    return new Set(this.store.getSetting<string[]>(scheduleKey, []))
  }
  private rules(id: string, input?: CleanupDraft) {
    const project = input?.project ? custom(input) : override(this.store, id)
    if (project?.mode === 'off') return
    const draftApplies = input && (input.project ? input.project.mode === 'custom' : !project)
    if (!draftApplies && !this.scopes().has(project ? id : 'global')) return
    return project?.rules ?? (input && !input.project ? input.rules : this.get())
  }
  async preview(input: CleanupDraft) {
    const revision = this.revision
    const list = await this.inventory(input)
    const remove: Target[] = []
    const archive: Target[] = []
    for (const w of list.worktrees) {
      const rules = this.rules(w.repoId, input)
      if (!rules) continue
      const review = await inspectCleanup(this.store, this.projects, this.context, list, w, rules)
      if (!review) continue
      const project = list.repos.find((r) => r.id === w.repoId)!.name
      const targets = review.action === 'delete' ? remove : archive
      targets.push({ project, workspace: w.displayName })
    }
    this.check(input)
    if (!this.current(revision)) invalid()
    return {
      kept: list.worktrees.length - remove.length - archive.length,
      remove,
      ...(archive.length ? { archive } : {}),
    }
  }
  async save(input: CleanupDraft) {
    await this.inventory(input)
    this.check(input)
    const { project, rules } = input
    const scope = project?.id ?? 'global'
    const scopes = this.scopes()
    const enabled = Object.values(rules).some((rule) => typeof rule === 'object' && rule.enabled)
    if (enabled && (!project || project.mode === 'custom')) scopes.add(scope)
    else scopes.delete(scope)
    this.store.transaction(() => {
      if (project) this.store.setSetting(key + '.' + project.id, custom(input))
      else this.store.setSetting(key, rules)
      this.store.setSetting(scheduleKey, [...scopes])
    })
    this.revision++
    this.schedule('settings')
    return rules
  }
  start() {
    this.schedule('startup')
  }
  stop() {
    this.controller.abort()
    clearTimeout(this.timer)
    this.nextRunAt = null
    return this.pending
  }
  private schedule(trigger: 'startup' | 'settings' | 'hourly') {
    clearTimeout(this.timer)
    this.nextRunAt = null
    if (this.controller.signal.aborted || !this.scopes().size || this.pending) return
    const delay = trigger === 'hourly' ? 3600000 : 60000
    this.nextRunAt = Date.now() + delay
    this.timer = setTimeout(() => {
      void this.run(trigger).catch(() => this.context.failed?.())
    }, delay)
    this.timer.unref?.()
  }
  run(trigger: Run['trigger'] = 'run-now'): Promise<void> {
    if (this.pending) return this.pending
    if (this.controller.signal.aborted || !this.scopes().size) return Promise.resolve()
    clearTimeout(this.timer)
    this.nextRunAt = null
    const revision = this.revision
    this.pending = this.execute(trigger, revision).finally(() => {
      this.pending = undefined
      this.schedule(revision === this.revision ? 'hourly' : 'settings')
    })
    return this.pending
  }
  private current(revision: number) {
    return !this.controller.signal.aborted && revision === this.revision
  }
  private async execute(trigger: Run['trigger'], revision: number) {
    const run: Run = {
      trigger,
      startedAt: Date.now(),
      finishedAt: 0,
      counts: { removed: 0, kept: 0, failed: 0, archived: 0 },
      freedBytes: 0,
      rows: [],
      error: false,
    }
    try {
      const list = await this.projects.list()
      for (const w of list.worktrees) {
        if (!this.current(revision)) break
        let outcome: Run['rows'][number]['outcome'] = 'kept'
        try {
          const rules = this.rules(w.repoId)
          const review = rules && (await inspectCleanup(this.store, this.projects, this.context, list, w, rules))
          if (review && this.current(revision)) {
            const bytes = review.action === 'delete' ? ((await diskUsage(w.path)) ?? 0) : 0
            if (this.current(revision)) outcome = await this.apply(w, review, revision)
            if (outcome === 'removed') run.freedBytes += bytes
          }
        } catch {
          outcome = 'failed'
        }
        run.counts[outcome]++
        run.rows.push({
          repoName: list.repos.find((r) => r.id === w.repoId)!.name,
          displayName: w.displayName,
          outcome,
        })
      }
    } catch {
      run.error = true
    }
    if (this.controller.signal.aborted) return
    run.finishedAt = Date.now()
    this.store.setSetting(historyKey, [run, ...this.report().runs.slice(0, 19)])
  }
  private async apply(w: Tree, review: Review, revision: number): Promise<Run['rows'][number]['outcome']> {
    const { host } = this.context
    const release = reserveRemoval(this.store, host, w.id)
    if (!release) return 'kept'
    const unlock = this.projects.reserveCleanup(w.id)
    try {
      if (!unlock) return 'kept'
      const rules = this.rules(w.repoId)
      const list = await this.projects.list()
      const tree = list.worktrees.find((t) => t.id === w.id)
      if (!tree || !rules || !this.current(revision)) return 'kept'
      const latest = await inspectCleanup(this.store, this.projects, this.context, list, tree, rules)
      if (
        !isDeepStrictEqual(latest, review) ||
        !(await stillIdle(this.store, this.projects, this.context, w, review.last)) ||
        !this.current(revision)
      )
        return 'kept'
      if (review.action === 'delete') {
        await projectGit(review.main, 'worktree', 'remove', '--', w.path)
        this.store.setSetting(isolatedKey(host, w.id), false)
        this.context.removed(w.id)
      }
      this.projects.forget(w.id)
      return review.action === 'delete' ? 'removed' : 'archived'
    } finally {
      unlock?.()
      release()
    }
  }
}
