import { useNow } from '../src/ui/use-now'
import type { HostSummary } from '@pitter/protocol'
import { router } from 'expo-router'
import { View } from 'react-native'
import { useConnection } from '../src/connection/provider'
import { ago, t, serverText } from '../src/i18n'
import { Icon } from '../src/ui/icons'
import { Card, Note, Row, Screen, SectionTitle, StatusLabel, Waiting } from '../src/ui/parts'
import { Text, useColors, useLargeText } from '../src/ui/theme'
import { SIZES } from '../src/ui/tokens'
import { canWatchScreen } from '../src/state/screen'

const SHAPE = { connected: 'done', connecting: 'work', disconnected: 'need' } as const

function Computer({ host }: { host: HostSummary }) {
  const now = useNow()
  const { lists } = useConnection()
  const colors = useColors()
  const large = useLargeText()
  const sessions = (lists.sessions[host.id] ?? []).filter((s) => !s.hidden)
  const count = (status: string) => sessions.filter((s) => s.status === status).length
  const doing = [
    count('working') > 0 && t('host.work', { n: count('working') }),
    count('attention') > 0 && t('host.need', { n: count('attention') }),
  ]
    .filter(Boolean)
    .join(', ')
  const quiet = host.state !== 'connected' && host.alwaysOn === false
  const about =
    quiet && host.lastConnectedAt !== undefined
      ? t('host.lastSeen', { when: ago(t, host.lastConnectedAt, now) })
      : host.state === 'connected'
        ? doing || t('host.resting')
        : (serverText(host.reason) ?? '')
  const speed = host.state === 'connected' && host.latencyMs !== undefined ? ` · ${Math.round(host.latencyMs)}ms` : ''
  const state = <StatusLabel status={quiet ? 'idle' : SHAPE[host.state]} text={`${t(`host.${host.state}`)}${speed}`} />
  return (
    <Card>
      <Row first label={[host.name, t(`host.${host.state}`), about].filter(Boolean).join(', ')}>
        {!large && <Icon name="computer" color={colors.muted} />}
        <View style={{ flex: 1, gap: 2 }}>
          <Text kind="row-title" color="strong">
            {host.name}
          </Text>
          {about !== '' && (
            <Text kind="caption" color="muted">
              {about}
            </Text>
          )}
          {large && state}
        </View>
        {!large && state}
      </Row>
      {canWatchScreen(host) && (
        <Row
          label={t('screen.open')}
          onPress={() => router.push({ pathname: '/screen/[host]', params: { host: host.id } })}
        >
          <Text color="strong" style={{ flex: 1 }}>
            {t('screen.open')}
          </Text>
        </Row>
      )}
      {host.state === 'connected' && (
        <Row
          label={t('device.open')}
          onPress={() => router.push({ pathname: '/devices/[host]', params: { host: host.id } })}
        >
          <Text color="strong" style={{ flex: 1 }}>
            {t('device.open')}
          </Text>
        </Row>
      )}
    </Card>
  )
}

/** Computers this phone is registered with but is not using now. The app moves to one when the current one is lost. */
function OtherComputers({ addresses }: { addresses: string[] }) {
  const colors = useColors()
  return (
    <View>
      <SectionTitle>{t('computers.others')}</SectionTitle>
      <Text kind="support" color="muted" style={{ marginBottom: SIZES['space.2'] }}>
        {t('computers.othersHelp')}
      </Text>
      <Card>
        {addresses.map((address, i) => (
          <Row key={address} first={i === 0} label={address}>
            <Icon name="computer" color={colors.muted} />
            <Text color="strong" selectable style={{ flex: 1 }}>
              {address}
            </Text>
          </Row>
        ))}
      </Card>
    </View>
  )
}

export default function Computers() {
  const { lists, session, alternates } = useConnection()
  const current = session.kind === 'paired' ? session.credentials.origin : undefined
  const others = [...new Set(alternates)].filter((o) => o !== current).map((o) => o.replace(/^https:\/\//, ''))
  return (
    <Screen back title={t('tab.computers')} linked={!!lists.hosts}>
      {!lists.hosts ? (
        <Waiting />
      ) : (
        <View style={{ gap: SIZES['space.3'] }}>
          {others.length > 0 && <SectionTitle>{t('computers.current')}</SectionTitle>}
          {lists.hosts.length === 0 && <Note>{t('hosts.empty')}</Note>}
          {lists.hosts.map((h) => (
            <Computer key={h.id} host={h} />
          ))}
        </View>
      )}
      {others.length > 0 && <OtherComputers addresses={others} />}
    </Screen>
  )
}
