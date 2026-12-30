import type { HistorySnapshot, UsageCost, UsageSpend, UsageTotals } from '@pitter/protocol'
import type { HostsService } from '../hosts/hosts-service.js'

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
  labels?: (index: number) => string | undefined,
): UsageSpend {
  return {
    provider,
    week: amount(week?.summary),
    month: amount(month?.summary),
    today: estimate(week?.summary, week?.daily.find((d) => d.day === day)?.total),
    recent:
      week?.recent.map((r, i) => ({
        label: labels?.(i) ?? r.model ?? provider,
        at: r.at,
        tokens: r.total,
        cost: estimate(
          week.models.find((m) => m.label === r.model),
          r.total,
        ),
      })) ?? [],
  }
}

export function usageSpend(hosts: HostsService) {
  return async (host: string) => {
    const { usage } = hosts.usageFor(host)
    const day = new Intl.DateTimeFormat('sv-SE').format(new Date())
    return Promise.all(
      (['claude', 'codex', 'opencode'] as const).map(async (provider) => {
        async function read(range: '7d' | '30d') {
          try {
            const r = await usage.history({ op: 'read', provider, scope: 'all', range })
            if ('report' in r && !r.report.failed) return r.report.snapshot
          } catch {
            /* Missing history is not a zero cost. */
          }
        }
        const week = await read('7d')
        const month = await read('30d')
        return spending(provider, week, month, day)
      }),
    )
  }
}
