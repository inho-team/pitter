import { useState } from 'react'
import { View } from 'react-native'
import type { CheckpointRequest, CheckpointResult } from '@pitter/protocol'
import type { Git } from '../connection/api'
import { useConnection } from '../connection/provider'
import { findSession, type SessionRef } from '../state/views'
import { t } from '../i18n'
import { CoveredModal } from './app-lock'
import { Button, Screen } from './parts'
import { Text } from './theme'
import { useGit } from './use-git'

export function TurnCheckpoint({ session, turnId }: { session: SessionRef; turnId: string }) {
  const { lists } = useConnection()
  const tree = findSession(lists, session)?.worktreeId
  const source = useGit(session.hostId, tree ?? '')
  return tree && source ? <Checkpoints source={source} turn={{ turnId, sessionId: session.sessionId }} /> : null
}

export function Checkpoints({
  source,
  turn,
  refresh,
}: {
  source: Git
  turn?: { sessionId: string; turnId: string }
  refresh?: () => void
}) {
  const [open, setOpen] = useState(false)
  const [result, setResult] = useState<CheckpointResult>()
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const close = () => {
    if (!busy) setOpen(false)
  }
  async function run(request: Omit<CheckpointRequest, 'worktree'>) {
    setOpen(true)
    setBusy(true)
    setDone(false)
    setResult(undefined)
    try {
      const next = await source.checkpoints(request)
      setResult(next)
      if (request.action === 'restore') {
        setDone(!next.error)
        refresh?.()
      }
    } catch {
      setResult({ entries: [], files: [], token: '', commits: 0, error: 'failed' })
    } finally {
      setBusy(false)
    }
  }
  const list = () => void run({ action: 'list' })
  const selected = result?.selected
  return (
    <>
      <Button
        label={t(turn ? 'checkpoint.before' : 'checkpoint.title')}
        disabled={busy}
        onPress={() => (turn ? void run({ action: 'preview', ...turn }) : list())}
      />
      {open && (
        <CoveredModal onRequestClose={close} animationType="slide">
          <Screen
            title={t('checkpoint.title')}
            action={<Button label={t('checkpoint.close')} disabled={busy} onPress={close} />}
          >
            <View style={{ gap: 12 }}>
              {busy && <Text>{t('checkpoint.loading')}</Text>}
              {done && <Text>{t('checkpoint.done')}</Text>}
              {result?.error ? (
                <Text color="need">{t(`checkpoint.${result.error}`)}</Text>
              ) : (
                result && (
                  <>
                    {selected ? (
                      <>
                        <Text>{t('checkpoint.preview')}</Text>
                        <Text>{t('checkpoint.lead', { n: result.commits })}</Text>
                        {!result.files.length && <Text>{t('checkpoint.same')}</Text>}
                        {result.files.map((f) => (
                          <View key={f.path}>
                            <Text>
                              {f.oldPath && f.oldPath + ' → '}
                              {f.path}
                            </Text>
                            <Text color="muted">
                              {t(`checkpoint.${f.kind}`)} ·{' '}
                              {t(f.committed ? 'checkpoint.committed' : 'checkpoint.local')}{' '}
                              {f.added !== null && `+${f.added} −${f.removed}`}
                            </Text>
                          </View>
                        ))}
                        {result.files.length > 0 && (
                          <Button
                            label={t('checkpoint.confirm')}
                            kind="danger"
                            onPress={() => void run({ action: 'restore', id: selected, token: result.token })}
                          />
                        )}
                      </>
                    ) : (
                      <>
                        <Button
                          label={t('checkpoint.create')}
                          kind="primary"
                          onPress={() => void run({ action: 'create' })}
                        />
                        {!result.entries.length && <Text>{t('checkpoint.empty')}</Text>}
                        {result.entries.map((e) => (
                          <Button
                            key={e.id}
                            label={t(`checkpoint.${e.label}`) + ' · ' + new Date(e.at).toLocaleString()}
                            onPress={() => void run({ action: 'preview', id: e.id })}
                          />
                        ))}
                      </>
                    )}
                  </>
                )
              )}
              {(selected || result?.error) && <Button label={t('checkpoint.list')} onPress={list} />}
            </View>
          </Screen>
        </CoveredModal>
      )}
    </>
  )
}
