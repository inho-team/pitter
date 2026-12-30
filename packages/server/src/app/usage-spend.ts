import type { HistorySnapshot, UsageCost, UsageSpend, UsageTotals } from '@pitter/protocol'
import type { HostsService } from '../hosts/hosts-service.js'
import type { AgentStatusWatcher } from '../agents/agent-status.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import type { TaskStore } from '../tasks/task-store.js'
import type { TeamsService } from '../teams/teams.js'
import type { WorkflowsService } from '../workflows/workflows.js'

const missing: UsageCost = { usd: null, partial: true, inferred: false }
function amount(s?: UsageTotals): UsageCost {
  return s ? { usd: s.cost, partial: s.partial || s.cost === null, inferred: s.inferred } : missing
}
function estimate(s: UsageTotals | undefined, tokens: number | undefined): UsageCost {
  if (!s || !s.total || s.cost === null || tokens === undefined || tokens > s.total) return missing
  return { usd: (s.cost * tokens) / s.total, partial: s.partial, inferred: true }
}

export function spending(
  provider: string,
  week: HistorySnapshot | undefined,
  month: HistorySnapshot | undefined,
  day: string,
  labels: (index: number) => string | undefined,
): UsageSpend {
  return {
    provider,
    week: amount(week?.summary),
    month: amount(month?.summary),
    today: estimate(week?.summary, week?.daily.find((d) => d.day === day)?.total),
    recent:
      week?.recent.map((r, i) => ({
        label: labels(i) ?? r.model ?? provider,
        at: r.at,
        tokens: r.total,
        cost: estimate(
          week.models.find((m) => m.label === r.model),
          r.total,
        ),
      })) ?? [],
  }
}

export function usageSpend(
  hosts: HostsService,
  watcher: AgentStatusWatcher,
  deps: OrcaDeps,
  tasks: TaskStore,
  teams: TeamsService,
  flows: WorkflowsService,
) {
  return async (host: string) => {
    const { conn, usage } = hosts.usageFor(host)
    const labels = new Map<string, string>()
    const day = new Intl.DateTimeFormat('sv-SE').format(new Date())
    const runs = flows.snapshot().runs
    const work = tasks.all()
    const sessions = watcher
      .list(host)
      .filter((s) => !s.hidden && !s.terminalId && ['claude', 'codex'].includes(s.agent))
      .slice(0, 10)
    // Match only exact provider IDs. Never return IDs, file paths or prompts to the dashboard.
    const match = async () => {
      if (!conn) return
      for (const s of sessions) {
        const task = work.find((t) => t.hostId === host && t.sessionId === s.sessionId)
        const run = runs.find((r) => r.sessions?.some((b) => b.hostId === host && b.sessionId === s.sessionId))
        const label = teams.assistant.matches(host, s.sessionId)
          ? teams.assistant.bot.name
          : task
            ? 'CLI · ' + task.title
            : run
              ? '#' + run.number + ' · ' + s.title
              : s.title
        const id = await deps.agentProviderSession(conn, s.sessionId).catch(() => undefined)
        if (id?.id)
          labels.set(s.agent + '/' + id.id, label.replace(/[^\s@]+@[^\s@]+\.[a-z]+/gi, '<email>').slice(0, 120))
      }
    }
    let matching: Promise<void> | undefined
    return Promise.all(
      (['claude', 'codex', 'opencode'] as const).map(async (provider) => {
        const ids: string[] = []
        async function read(range: '7d' | '30d') {
          try {
            const r = await usage.history(
              conn,
              { op: 'read', provider, scope: 'orca', range },
              range === '7d' ? (id) => ids.push(id) : undefined,
            )
            if ('report' in r && !r.report.failed) return r.report.snapshot
          } catch {
            /* Missing history is not a zero cost. */
          }
        }
        const week = await read('7d')
        const month = await read('30d')
        if (ids.length) await (matching ??= match())
        return spending(provider, week, month, day, (i) => labels.get(provider + '/' + ids[i]))
      }),
    )
  }
}
