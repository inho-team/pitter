import { useState } from 'react'
import { formatDateTime, type AgentItem } from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'

export function UsageLimit({
  item,
  retry,
  disabled,
}: {
  item: AgentItem
  retry?: (id: string) => Promise<void>
  disabled: boolean
}) {
  const { t, lang } = useI18n()
  const [state, setState] = useState<'busy' | 'sent' | 'failed'>()
  const when = item.resetsAt ? formatDateTime(item.resetsAt, lang) : t('limit.unknown')
  return (
    <aside style={{ border: '1px solid var(--line)', padding: 12, borderRadius: 12 }}>
      <strong>{t('limit.title', { engine: item.engine ?? '' })}</strong>
      <div>{t('limit.reset', { when })}</div>
      <div>{t(`limit.${state === 'sent' ? 'sent' : (item.recovery ?? 'off')}`)}</div>
      {item.retryLimit && retry && !item.historical && state !== 'sent' && (
        <button
          type="button"
          className="ui-btn"
          style={{ minHeight: 44, marginTop: 10 }}
          disabled={disabled || state === 'busy'}
          onClick={() => {
            setState('busy')
            void retry(item.id).then(
              () => setState('sent'),
              () => setState('failed'),
            )
          }}
        >
          {t('limit.retry')}
        </button>
      )}
      {state === 'failed' && <div role="alert">{t('limit.failed')}</div>}
    </aside>
  )
}
