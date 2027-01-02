import { useState } from 'react'
import { ENGINES, formatDateTime, type AgentItem } from '@pitter/protocol'
import { TriangleAlert } from 'lucide-react'
import { useI18n } from '../i18n/index.js'
import './limit-card.css'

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
  const engine = ENGINES.find((id) => id === item.engine)
  const resuming = state === 'sent' ? 'sent' : item.recovery
  return (
    <aside className="limit-card">
      <strong>
        <TriangleAlert size={16} aria-hidden="true" />
        {t('limit.title', { engine: engine ? t(`engine.${engine}`) : (item.engine ?? '') })}
      </strong>
      <div>{item.resetsAt ? t('limit.reset', { when: formatDateTime(item.resetsAt, lang) }) : t('limit.unknown')}</div>
      {resuming && resuming !== 'off' && <div>{t(`limit.${resuming}`)}</div>}
      {item.retryLimit && retry && !item.historical && state !== 'sent' && (
        <button
          type="button"
          className="ui-btn primary"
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
