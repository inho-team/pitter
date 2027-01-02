import { Icon, type IconName } from '../src/ui/icons'
import { Input } from '../src/ui/controls'
import { Text, useColors } from '../src/ui/theme'
import { GitHubControls } from '../src/ui/github-context'
import { HomeWorktreesCard } from '../src/ui/home-worktrees-card'
import { haptics } from '../src/ui/haptics'
import { HapticsCard } from '../src/ui/haptics-card'
import { BugReport } from '../src/ui/bug-report'
import { log } from '../src/ui/error-boundary'
import { router, useLocalSearchParams } from 'expo-router'
import { useContext, useState } from 'react'
import { Alert, View } from 'react-native'
import { appVersion, useConnection } from '../src/connection/provider'
import { t } from '../src/i18n'
import { SlotCard } from '../src/ui/slot-card'
import { AppLockCard } from '../src/ui/app-lock'
import { useAskDanger } from '../src/ui/ask-danger'
import { Button, Card, Fact, Screen, Row } from '../src/ui/parts'
import { PushCard } from '../src/ui/push'
import { SkinCard } from '../src/ui/skin'
import { SIZES } from '../src/ui/tokens'
import { UpdateCheck, UpdateFact } from '../src/ui/update'

const ReportButton = ({ title, ...rest }: { title: string; disabled?: boolean; onPress(): void }) => (
  <Button label={title} {...rest} />
)

const pages = {
  notifications: 'settings.notifications',
  display: 'settings.display',
  connection: 'settings.connection',
  about: 'settings.about',
} as const

function Link({ page, icon, first }: { page: keyof typeof pages; icon: IconName; first?: boolean }) {
  const colors = useColors()
  const label = t(pages[page])
  return (
    <Row first={!!first} label={label} onPress={() => router.push({ pathname: '/settings', params: { page } })}>
      <Icon name={icon} color={colors.muted} />
      <Text kind="row-title" color="strong" style={{ flex: 1 }}>
        {label}
      </Text>
    </Row>
  )
}

export default function Settings() {
  const { page } = useLocalSearchParams<{ page?: string }>()
  const { session } = useConnection()
  if (session.kind !== 'paired') return null
  const style = { gap: SIZES['space.4'], paddingVertical: SIZES['space.4'] }
  if (page === 'connection') return <ConnectionSettings />
  if (page === 'notifications')
    return (
      <Screen back linked title={t(pages.notifications)}>
        <View style={style}>
          <PushCard />
        </View>
      </Screen>
    )
  if (page === 'display')
    return (
      <Screen back title={t(pages.display)}>
        <View style={style}>
          <SkinCard />
          <HomeWorktreesCard />
        </View>
      </Screen>
    )
  if (page === 'about') return <About />
  return (
    <Screen back title={t('common.settings')}>
      <View style={style}>
        <Card>
          <Link first page="notifications" icon="bell" />
          <Link page="display" icon="settings" />
        </Card>
        <HapticsCard />
        <AppLockCard />
        <Card>
          <Link first page="connection" icon="computer" />
          <Link page="about" icon="info" />
        </Card>
      </View>
    </Screen>
  )
}

function About() {
  const colors = useColors()
  const renderAccount = useContext(GitHubControls)
  return (
    <Screen back title={t(pages.about)}>
      <View style={{ gap: SIZES['space.4'], paddingTop: SIZES['space.4'] }}>
        <Card>
          <Fact first name={t('settings.version')} value={appVersion} />
          <UpdateFact />
        </Card>
        <UpdateCheck />
        <Button label={t('privacy.title')} onPress={() => router.push('/privacy')} />
        {renderAccount?.()}
        <BugReport area="settings" log={log} button={ReportButton} appearance={{ input: Input, colors }} />
      </View>
    </Screen>
  )
}

function ConnectionSettings() {
  const { session, leave, alternates = [], removeComputer } = useConnection()
  const [busy, setBusy] = useState(false)
  const danger = useAskDanger()
  if (session.kind !== 'paired') return null
  const { origin, deviceName } = session.credentials
  const disconnect = async () => {
    haptics.warning()
    setBusy(true)
    const told = await leave()
    if (!told) Alert.alert(t('settings.unpair'), t('settings.unpairOffline'), [{ text: t('settings.ok') }])
  }
  const remove = (address: string) => {
    haptics.warning()
    setBusy(true)
    void removeComputer(address)
      .then((ok) => {
        if (!ok) Alert.alert(t('settings.unpair'), t('settings.unpairOffline'))
      })
      .catch(() => Alert.alert(t('fail.unreachable')))
      .finally(() => setBusy(false))
  }
  const ask = () =>
    danger.ask({
      title: t('settings.unpairTitle'),
      body: t('settings.unpairHelp'),
      cancel: t('settings.cancel'),
      confirm: t('settings.unpair'),
      run: () => void disconnect(),
    })
  return (
    <Screen back linked title={t(pages.connection)}>
      <View style={{ gap: SIZES['space.6'], paddingTop: SIZES['space.4'] }}>
        <Card>
          <Fact first name={t('settings.server')} value={origin.replace(/^https:\/\//, '')} />
          <Fact name={t('settings.device')} value={deviceName} />
        </Card>
        <SlotCard />
        <View style={{ gap: SIZES['space.3'] }}>
          <Text kind="support" color="muted">
            {t('settings.failover')}
          </Text>
          {alternates.map((address) => (
            <View key={address}>
              <Fact name={t('settings.server')} value={address.replace(/^https:\/\//, '')} />
              <Button
                label={t('settings.removeServer')}
                disabled={busy}
                onPress={() =>
                  danger.ask({
                    title: t('settings.removeServer'),
                    body: t('settings.confirmRemoveServer', { address }),
                    cancel: t('settings.cancel'),
                    confirm: t('settings.removeServer'),
                    run: () => remove(address),
                  })
                }
              />
            </View>
          ))}
          <Button label={t('settings.addServer')} onPress={() => router.push('/add-computer')} />
        </View>
        <Button label={t('admin.open')} onPress={() => router.push('/admin')} />
        <Button kind="danger" label={t('settings.unpair')} busy={busy} onPress={ask} />
        {danger.sheet}
      </View>
    </Screen>
  )
}
