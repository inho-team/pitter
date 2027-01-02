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
  const resuming = state === 'sent' ? 'sent' : item.recovery
  return (
    <Card>
      <Text>{t('limit.title', { engine: item.engine ?? '' })}</Text>
      <Text>
        {item.resetsAt ? t('limit.reset', { when: formatDateTime(item.resetsAt, lang) }) : t('limit.unknown')}
      </Text>
      {resuming && resuming !== 'off' && <Text>{t(`limit.${resuming}`)}</Text>}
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
