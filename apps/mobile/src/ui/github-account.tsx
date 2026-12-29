import { GitHubScreen } from '@pitter/app-core/github'
import { reportClient, UNLOCK_HEADER } from '@pitter/protocol'
import { creditedReport, type Preview } from '@pitter/recovery'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { Image, Linking, View } from 'react-native'
import { call, type Credentials } from '../connection/api'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import { unlock } from '../state/admin'
import { PinForm } from './knowledge-parts'
import { Button, Card } from './parts'
import { Text } from './theme'

export const renderGitHub = (preview?: Preview) => <GitHubAccount preview={preview} />
function GitHubAccount({ preview }: { preview?: Preview }) {
  const { session } = useConnection()
  if (session.kind !== 'paired') return null
  return <Account key={session.credentials.origin} credentials={session.credentials} preview={preview} />
}
function Account({ credentials, preview }: { credentials: Credentials; preview?: Preview }) {
  const [screen] = useState(
    () =>
      new GitHubScreen(
        reportClient((path, method, body) => {
          const held = unlock.token()
          return call(fetch, credentials.origin, path, {
            method,
            body,
            token: credentials.token,
            headers: held ? { [UNLOCK_HEADER]: held } : {},
            timeoutMs: 45000,
          })
        }),
      ),
  )
  const [action, setAction] = useState<'start' | 'disconnect'>()
  const { profile, receipt, busy, problem } = useSyncExternalStore(screen.subscribe, screen.snapshot)
  useEffect(() => {
    void screen.load()
  }, [screen])
  if (receipt)
    return (
      <Button
        label={t('github.view') + ' #' + receipt.issueNumber}
        onPress={() => void Linking.openURL(receipt.issueUrl)}
      />
    )
  if (!profile?.available && !problem) return null
  const direct =
    profile?.connected && profile.login && preview && profile.canReport
      ? creditedReport(preview, profile.login)
      : undefined
  if (action)
    return (
      <PinForm
        onCancel={() => setAction(undefined)}
        onOpen={() => {
          setAction(undefined)
          void screen[action]()
        }}
      />
    )
  return (
    <Card>
      <View style={{ gap: 10, padding: 12 }}>
        <Text>{t('github.account')}</Text>
        {problem && <Text>{t(`github.${problem}`)}</Text>}
        {profile?.temporary && <Text>{t('github.temporary')}</Text>}
        <Identity screen={screen} preview={preview} setAction={setAction} />
        {direct && (
          <>
            <Text>{t('github.share')}</Text>
            <Text selectable>{direct.body}</Text>
            <Button
              label={t('github.submit')}
              disabled={busy || direct.body.length > 16000 || direct.title.length > 120}
              onPress={() => void screen.submit(direct)}
            />
          </>
        )}
        {problem && <Button label={t('github.refresh')} onPress={() => void screen.load()} disabled={busy} />}
      </View>
    </Card>
  )
}

function Identity({
  screen,
  preview,
  setAction,
}: {
  screen: GitHubScreen
  preview?: Preview
  setAction: (action: 'start' | 'disconnect') => void
}) {
  const external = (label: string, url: string) => <Button label={label} onPress={() => void Linking.openURL(url)} />

  const { profile, code, busy } = useSyncExternalStore(screen.subscribe, screen.snapshot)
  return (
    <>
      {code ? (
        <>
          <Text selectable>{code.userCode}</Text>
          {external(t('github.authorize'), code.verificationUri)}
          <Button label={t('report.cancel')} disabled={busy} onPress={() => void screen.cancel()} />
        </>
      ) : profile?.connected ? (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {profile.avatarUrl && (
              <Image style={{ width: 30, height: 30, borderRadius: 15 }} source={{ uri: profile.avatarUrl }} />
            )}
            <Text>@{profile.login}</Text>
          </View>
          {!preview && (
            <Button label={t('github.disconnect')} disabled={busy} onPress={() => setAction('disconnect')} />
          )}
        </>
      ) : profile?.available ? (
        <>
          <Text>{t('github.help')}</Text>
          <Button
            label={t(profile.needsReauth ? 'github.reconnect' : 'github.connect')}
            disabled={busy}
            onPress={() => setAction('start')}
          />
        </>
      ) : null}
      {profile?.revokeUrl && !preview && external(t('github.revoke'), profile.revokeUrl)}
    </>
  )
}
