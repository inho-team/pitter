import { Component, useState, type ReactNode } from 'react'
import { Button, ScrollView, Text, View } from 'react-native'
import { router } from 'expo-router'
import Constants from 'expo-constants'
import { File, Paths } from 'expo-file-system'
import { boundaryFor, localLog } from '@pitter/recovery'
import { t } from '../i18n'

const file = () => new File(Paths.document, 'render-errors.json')
const log = localLog(
  {
    read: () => file().textSync(),
    write: (raw) => file().writeSync(raw),
    clear: () => {
      const f = file()
      if (f.exists) f.delete()
    },
  },
  Constants.expoConfig?.version ?? 'development',
)
const Boundary = boundaryFor(Component)

type Handler = (error: Error, fatal?: boolean) => void
const utils = (
  globalThis as typeof globalThis & {
    ErrorUtils?: { getGlobalHandler(): Handler; setGlobalHandler(fn: Handler): void }
  }
).ErrorUtils
if (utils) {
  const previous = utils.getGlobalHandler()
  utils.setGlobalHandler((error, fatal) => {
    log.record('global', error)
    previous(error, fatal)
  })
}

function ErrorScreen({ root, retry }: { root: boolean; retry(): void }) {
  const [open, setOpen] = useState(false)
  const [failed, setFailed] = useState(false)
  return (
    <ScrollView contentContainerStyle={{ padding: 24, paddingTop: 64, gap: 12, backgroundColor: '#fff', flexGrow: 1 }}>
      <Text accessibilityRole="header" style={{ color: '#111', fontSize: 20 }}>
        Pitter
      </Text>
      <Text style={{ color: '#111' }}>{t(root ? 'errors.root' : 'errors.panel')}</Text>
      <View>
        <Button title={t(root ? 'errors.reload' : 'errors.retry')} onPress={retry} />
        {!root && (
          <Button title={t('common.back')} onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
        )}
      </View>
      <Button title={t('errors.view')} onPress={() => setOpen(!open)} />
      {open && (
        <>
          <Button
            title={t('errors.clear')}
            onPress={() => {
              setFailed(!log.clear())
              setOpen(false)
            }}
          />
          <Text selectable style={{ color: '#111' }}>
            {JSON.stringify(log.read(), null, 2)}
          </Text>
        </>
      )}
      {failed && <Text style={{ color: '#111' }}>{t('errors.failed')}</Text>}
    </ScrollView>
  )
}

export function NativeRecovery({ root = false, children }: { root?: boolean; children: ReactNode }) {
  return (
    <Boundary area={root ? 'root' : 'screen'} log={log} fallback={(retry) => <ErrorScreen root={root} retry={retry} />}>
      {children}
    </Boundary>
  )
}
