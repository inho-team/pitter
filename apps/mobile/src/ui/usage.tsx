import { formatDateTime, dashboardEngines, totalUsageCost, type HostUsage, type UsageCost } from '@pitter/protocol'
import { useFocusEffect } from 'expo-router'
import { useCallback, useState } from 'react'
import { View } from 'react-native'
import { usageOverview } from '../connection/api'
import { useConnection } from '../connection/provider'
import { lang, t } from '../i18n'
import { Card, EDGE, Fact, SectionTitle } from './parts'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

const PERIODS = ['today', 'week', 'month'] as const

function money(c: UsageCost) {
  return c.usd === null
    ? '—'
    : '$' +
        c.usd.toFixed(2) +
        (c.inferred ? ' ' + t('usage.estimated') : '') +
        (c.partial ? ' ' + t('usage.incomplete') : '')
}
type Spend = NonNullable<HostUsage['spend']>[number]
const spent = (s: Spend) => s.recent.length > 0 || PERIODS.some((k) => s[k].usd !== null)

function DeviceUsage({ usage, now }: { usage: HostUsage; now: number }) {
  const colors = useColors()
  return (
    <>
      {dashboardEngines(usage.engines).map((e) => {
        const stale = e.status !== 'ok' || !e.updatedAt || e.updatedAt > now || now - e.updatedAt > 900000
        return (
          <Card key={e.engine}>
            <Fact first name={e.engine} value={[e.plan, t(`usage.${e.status}`)].filter(Boolean).join(' · ')} />
            <Text>
              {e.updatedAt ? t('usage.updatedAt', { time: formatDateTime(e.updatedAt, lang) }) : '—'}{' '}
              {stale && t('usage.stale')}
            </Text>
            {e.windows.map((w) => (
              <View key={w.kind} style={{ paddingVertical: 6 }}>
                <Text>
                  {t(`usage.${w.kind}`)} · {Math.round(w.usedPercent)}%
                </Text>
                <View style={{ height: 5, backgroundColor: colors.lineSubtle }}>
                  <View
                    style={{
                      height: 5,
                      width: `${Math.max(0, Math.min(100, w.usedPercent))}%`,
                      backgroundColor: w.usedPercent >= 85 ? colors.need : colors.done,
                    }}
                  />
                </View>
                <Text>
                  {t('usage.reset')} · {w.resetsAt ? formatDateTime(w.resetsAt, lang) : (w.resetText ?? '—')}
                </Text>
                <Text>
                  {!stale && w.forecastAt && w.forecastAt > now
                    ? t('usage.forecast') + ' · ' + formatDateTime(w.forecastAt, lang)
                    : t('usage.samples')}
                </Text>
              </View>
            ))}
          </Card>
        )
      })}
      {usage.spend?.filter(spent).map((s) => (
        <Card key={s.provider}>
          <Text kind="section" color="strong" style={{ paddingHorizontal: EDGE, paddingTop: SIZES['space.3'] }}>
            {s.provider}
          </Text>
          {PERIODS.map((k) => (
            <Fact key={k} name={t(`usage.${k}`)} value={money(s[k])} />
          ))}
          {s.recent.map((r, i) => (
            <Text key={i} style={{ paddingHorizontal: EDGE, paddingBottom: SIZES['space.2'] }}>
              {r.label} · {r.tokens.toLocaleString()} {t('usage.countTokens')} · {money(r.cost)}
            </Text>
          ))}
        </Card>
      ))}
    </>
  )
}

export function UsageCards() {
  const { session, lists, phase } = useConnection()
  const credentials = session.kind === 'paired' ? session.credentials : undefined
  const hosts = lists.hosts?.filter((h) => h.state === 'connected') ?? []
  const list = lists.hosts
  const [data, set] = useState<Record<string, HostUsage | null>>({})
  const [now, tick] = useState(Date.now)
  const connected = phase.kind === 'connected'
  useFocusEffect(
    useCallback(() => {
      if (!credentials || !connected || !list?.length) return
      let active = true
      set({})
      const load = () => {
        for (const { id } of list.filter((h) => h.state === 'connected'))
          void usageOverview(fetch, credentials, id)
            .catch(() => null)
            .then((u) => {
              if (active) set((old) => ({ ...old, [id]: u }))
            })
      }
      load()
      const timer = setInterval(load, 300000)
      const clock = setInterval(() => tick(Date.now()), 30000)
      return () => {
        active = false
        clearInterval(timer)
        clearInterval(clock)
      }
    }, [credentials, connected, list]),
  )
  if (!connected || !hosts.length) return null
  // Every computer answered and none has a cost yet. A failed read is not the same as no cost.
  const none = hosts.every((h) => data[h.id] && !data[h.id]!.spend?.some(spent))
  return (
    <View style={{ gap: SIZES['space.3'] }}>
      <SectionTitle>{t('usage.dashboard')}</SectionTitle>
      {none && <Text color="muted">{t('usage.none')}</Text>}
      {(none ? [] : PERIODS).map((k) => (
        <Fact
          key={k}
          name={t(`usage.${k}`)}
          value={money(
            totalUsageCost(
              hosts.flatMap(
                (h) => data[h.id]?.spend?.map((s) => s[k]) ?? [{ usd: null, partial: true, inferred: false }],
              ),
            ),
          )}
        />
      ))}
      {!none && <Text>{t('usage.costHint')}</Text>}
      {hosts.map((h) => {
        const u = data[h.id]
        return (
          <View key={h.id} style={{ gap: SIZES['space.3'] }}>
            <Text>{h.name}</Text>
            {u ? <DeviceUsage usage={u} now={now} /> : <Text>{u === null ? t('usage.readError') : '…'}</Text>}
          </View>
        )
      })}
    </View>
  )
}
