import { useRef, useState } from 'react'
import { View } from 'react-native'
import { useConnection } from '../connection/provider'
import { reviewApi } from '../connection/review'
import { t } from '../i18n'
import { DiffLines, type ShownLine } from './diff-lines'
import { Field } from './field'
import { Button, EDGE } from './parts'
import { Text } from './theme'
import { SIZES } from './tokens'

type Props = { host: string; id: string; path: string; rows: ShownLine[]; fontSize: number; wrap: boolean }
export function AnnotatedDiff({ host, id, path, ...lines }: Props) {
  const { session, phase } = useConnection()
  const [line, setLine] = useState<Extract<ShownLine, { kind: 'line' }>>()
  const [text, setText] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const save = async () => {
    if (!line?.n || session.kind !== 'paired' || phase.kind !== 'connected' || lock.current) return
    lock.current = true
    setBusy(true)
    try {
      await reviewApi(fetch, session.credentials, host, id).note({
        hostId: host,
        worktreeId: id,
        path,
        side: line.tone === 'del' ? 'old' : 'new',
        startLine: line.n,
        endLine: line.n,
        excerpt: line.text,
        text,
      })
      setMessage(t('review.saved'))
      setText('')
      setLine(undefined)
    } catch {
      setMessage(t('changes.unknown'))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return (
    <>
      <View style={{ padding: EDGE, gap: SIZES['space.2'] }}>
        {line ? (
          <>
            <Field
              label={t('review.line', { n: line.n! })}
              value={text}
              onChangeText={setText}
              editable={!busy}
              maxLength={8000}
            />
            <View style={{ flexDirection: 'row', gap: SIZES['space.2'] }}>
              <Button
                label={t('review.cancel')}
                disabled={busy}
                onPress={() => {
                  setLine(undefined)
                  setText('')
                  setMessage('')
                }}
              />
              <Button
                label={t('review.save')}
                disabled={busy || !text.trim() || phase.kind !== 'connected'}
                onPress={() => void save()}
              />
            </View>
          </>
        ) : (
          <Text kind="support">{t('review.hint')}</Text>
        )}
        {message !== '' && <Text accessibilityLiveRegion="polite">{message}</Text>}
      </View>
      <DiffLines
        {...lines}
        onLine={(row) => {
          if (!line && row.n) {
            setMessage('')
            setLine(row)
          }
        }}
      />
    </>
  )
}
