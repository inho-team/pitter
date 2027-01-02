import type { TokenCounts, UsageTotals } from '@pitter/protocol'
import { useI18n, type Translate } from '../i18n/index.js'

export const usd = (n: number | null) => (n === null ? '—' : n > 0 && n < 0.01 ? '< $0.01' : '$' + n.toFixed(2))

export function Metrics({ entries }: { entries: [string, string][] }) {
  return (
    <dl className="history-metrics">
      {entries.map(([title, value]) => (
        <div key={title}>
          <dt>{title}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

export function tokenInfo(t: Translate, row: TokenCounts, lang: string) {
  return [
    t('settings.historyInput') + ' ' + row.input.toLocaleString(lang),
    t('settings.historyOutput') + ' ' + row.output.toLocaleString(lang),
    t('settings.historyRead') + ' ' + row.read.toLocaleString(lang),
    ...(row.write ? [t('settings.historyWrite') + ' ' + row.write.toLocaleString(lang)] : []),
    ...(row.reasoning ? [t('settings.historyReasoning') + ' ' + row.reasoning.toLocaleString(lang)] : []),
  ].join(' · ')
}

export function Breakdown({ row }: { row: UsageTotals & { label: string } }) {
  const { t, lang } = useI18n()
  return (
    <div>
      <span>{row.label}</span>
      <strong>
        {row.total.toLocaleString(lang)} {t('settings.historyUnit')} · {usd(row.cost)}
      </strong>
      <small>
        {t('settings.historySessionCount')} {row.sessions} · {tokenInfo(t, row, lang)}
        {row.inferred && ' · ' + t('settings.historyInferred')}
      </small>
    </div>
  )
}
