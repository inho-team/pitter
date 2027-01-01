import { Input } from '../src/ui/controls'
import { useColors } from '../src/ui/theme'
import { GitHubControls } from '../src/ui/github-context'
import { ProjectSettingsCard } from '../src/ui/project-settings'
import { HomeWorktreesCard } from '../src/ui/home-worktrees-card'
import { haptics } from '../src/ui/haptics'
import { HapticsCard } from '../src/ui/haptics-card'
import { MaintenanceCards } from '../src/ui/maintenance'
import { BugReport } from '../src/ui/bug-report'
import { log } from '../src/ui/error-boundary'
import { TemplateCard } from '../src/ui/templates'
import { router } from 'expo-router'
import { useContext, useState } from 'react'
import { Alert, View } from 'react-native'
import { appVersion, useConnection } from '../src/connection/provider'
import { t } from '../src/i18n'
import { AppLockCard } from '../src/ui/app-lock'
import { UsageCards } from '../src/ui/usage'
import { AwakeCard } from '../src/ui/awake'
import { Button, Card, Fact, Screen, Note } from '../src/ui/parts'
import { PushCard } from '../src/ui/push'
import { SkinCard } from '../src/ui/skin'
import { SIZES } from '../src/ui/tokens'
import { UpdateCheck, UpdateFact } from '../src/ui/update'

const ReportButton = ({ title, ...rest }: { title: string; disabled?: boolean; onPress(): void }) => (
  <Button label={title} {...rest} />
)

export default function Settings() {
  const colors = useColors()
  const renderAccount = useContext(GitHubControls)
  const { session, leave, alternates = [], removeComputer } = useConnection()
  const [busy, setBusy] = useState(false)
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
    Alert.alert(t('settings.unpairTitle'), t('settings.unpairHelp'), [
      { text: t('settings.cancel'), style: 'cancel' },
      { text: t('settings.unpair'), style: 'destructive', onPress: () => void disconnect() },
    ])
  return (
    <Screen back title={t('common.settings')}>
      <View style={{ gap: SIZES['space.6'], paddingTop: SIZES['space.4'] }}>
        <Card>
          <Fact first name={t('settings.server')} value={origin.replace(/^https:\/\//, '')} />
          <Fact name={t('settings.device')} value={deviceName} />
          <Fact name={t('settings.version')} value={appVersion} />
          <UpdateFact />
        </Card>
        <Card>
          <Note>{t('settings.failover')}</Note>
          {alternates.map((address) => (
            <View key={address}>
              <Fact name={t('settings.server')} value={address.replace(/^https:\/\//, '')} />
              <Button
                label={t('settings.removeServer')}
                disabled={busy}
                onPress={() =>
                  Alert.alert(t('settings.removeServer'), t('settings.confirmRemoveServer', { address }), [
                    { text: t('settings.cancel'), style: 'cancel' },
                    { text: t('settings.removeServer'), style: 'destructive', onPress: () => remove(address) },
                  ])
                }
              />
            </View>
          ))}
          <Button label={t('settings.addServer')} onPress={() => router.push('/add-computer')} />
        </Card>
        <UsageCards />
        <UpdateCheck />
        <View style={{ gap: SIZES['space.2'] }}>
          <Button label={t('privacy.title')} onPress={() => router.push('/privacy')} />
          {renderAccount?.()}
          <BugReport area="settings" log={log} button={ReportButton} appearance={{ input: Input, colors }} />
        </View>
        <ProjectSettingsCard />
        <HomeWorktreesCard />
        <SkinCard />
        <HapticsCard />
        <AwakeCard />
        <MaintenanceCards settings />
        <TemplateCard />
        <PushCard />
        <AppLockCard />
        <Button label={t('bot.manage')} onPress={() => router.push('/bots')} />
        <Button label={t('admin.open')} onPress={() => router.push('/admin')} />
        <Button label={t('logs.open')} onPress={() => router.push('/logs')} />
        <Button label={t('settings.unpair')} busy={busy} onPress={ask} />
      </View>
    </Screen>
  )
}
