import { useState } from 'react'
import { formatDateTime, type AgentItem } from '@pitter/protocol'
import { useConnection, useTalk } from '../connection/provider'
import type { SessionRef } from '../state/views'
import { lang, t } from '../i18n'
import { Button, Card } from './parts'
import { Text } from './theme'
import { gate } from '../state/press'

export function UsageLimit({ item, session }: { item: AgentItem; session: SessionRef }) {
  const { live } = useConnection()
  const talk = useTalk(session)
  const [state, setState] = useState<'busy' | 'sent' | 'failed'>()
  const when = item.resetsAt ? formatDateTime(item.resetsAt, lang) : t('limit.unknown')
  return (
    <Card>
      <Text>{t('limit.title', { engine: item.engine ?? '' })}</Text>
      <Text>{t('limit.reset', { when })}</Text>
      <Text>{t(`limit.${state === 'sent' ? 'sent' : (item.recovery ?? 'off')}`)}</Text>
      {item.retryLimit && !item.historical && state !== 'sent' && (
        <Button
          label={t('limit.retry')}
          disabled={talk.phase !== 'live' || talk.working || !!talk.sending || state === 'busy'}
          onPress={() => {
            if (!gate.tap()) return
            setState('busy')
            void live.retryLimit(session, item.id).then(
              () => setState('sent'),
              () => setState('failed'),
            )
          }}
        />
      )}
      {state === 'failed' && <Text accessibilityRole="alert">{t('limit.failed')}</Text>}
    </Card>
  )
}
