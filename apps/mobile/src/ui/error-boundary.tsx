import { FIXED } from './tokens'
import { BugReport } from './bug-report'
import * as Clipboard from 'expo-clipboard'
import { Component, useState, type ReactNode } from 'react'
import { Button, Share, ScrollView, Text, View } from 'react-native'
import { router } from 'expo-router'
import Constants from 'expo-constants'
import { File, Paths } from 'expo-file-system'
import { boundaryFor, localLog } from '@pitter/recovery'
import { t } from '../i18n'

const file = () => new File(Paths.document, 'render-errors.json')
export const log = localLog(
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
    <ScrollView
      contentContainerStyle={{ padding: 24, paddingTop: 64, gap: 12, backgroundColor: FIXED.recovery, flexGrow: 1 }}
    >
      <Text accessibilityRole="header" style={{ color: FIXED.recoveryInk, fontSize: 20 }}>
        Pitter
      </Text>
      <Text style={{ color: FIXED.recoveryInk }}>{t(root ? 'errors.root' : 'errors.panel')}</Text>
      <View>
        <Button title={t(root ? 'errors.reload' : 'errors.retry')} onPress={retry} />
        {!root && (
          <Button title={t('common.back')} onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
        )}
      </View>
      <BugReport area={root ? 'root' : 'screen'} log={log} />
      <Button title={t('errors.view')} onPress={() => setOpen(!open)} />
      {open && (
        <>
          <Button
            title={t('errors.copy')}
            onPress={async () => {
              try {
                setFailed(!(await Clipboard.setStringAsync(JSON.stringify(log.read(), null, 2))))
              } catch {
                setFailed(true)
              }
            }}
          />
          <Button
            title={t('report.share')}
            onPress={async () => {
              try {
                await Share.share({ message: JSON.stringify(log.read(), null, 2) })
              } catch {
                setFailed(true)
              }
            }}
          />
          <Button
            title={t('errors.clear')}
            onPress={() => {
              setFailed(!log.clear())
              setOpen(false)
            }}
          />
          <Text selectable style={{ color: FIXED.recoveryInk }}>
            {JSON.stringify(log.read(), null, 2)}
          </Text>
        </>
      )}
      {failed && <Text style={{ color: FIXED.recoveryInk }}>{t('errors.failed')}</Text>}
    </ScrollView>
  )
}

/** A rail, banner or notice keeps its slot instead of taking over the screen. */
function QuietError({ retry }: { retry(): void }) {
  return (
    <View accessibilityRole="alert" style={{ padding: 12, gap: 8, borderRadius: 10, backgroundColor: FIXED.recovery }}>
      <Text style={{ color: FIXED.recoveryInk }}>{t('errors.panel')}</Text>
      <Button title={t('errors.retry')} onPress={retry} />
    </View>
  )
}

export function NativeRecovery({
  root = false,
  quiet = false,
  children,
}: {
  root?: boolean
  /** App chrome around the screens. Its failure shows a notice in place, not the recovery screen. */
  quiet?: boolean
  children: ReactNode
}) {
  return (
    <Boundary
      area={root ? 'root' : quiet ? 'chrome' : 'screen'}
      log={log}
      fallback={(retry) => (quiet ? <QuietError retry={retry} /> : <ErrorScreen root={root} retry={retry} />)}
    >
      {children}
    </Boundary>
  )
}
