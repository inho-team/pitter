import type { ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import './start-examples.css'

const examples = ['explain', 'review', 'test'] as const

/** An empty conversation. Each example goes into the message box, so that it can be edited before sending. */
export function StartExamples({
  icon,
  text,
  onPick,
}: {
  icon?: ReactNode
  text?: ReactNode
  onPick(text: string): void
}) {
  const { t } = useI18n()
  return (
    <div className="start-examples">
      {icon}
      <h2>{t('start.title')}</h2>
      {text}
      <div>
        {examples.map((key) => (
          <button key={key} type="button" className="ui-btn" onClick={() => onPick(t(`start.${key}`))}>
            {t(`start.${key}`)}
          </button>
        ))}
      </div>
    </div>
  )
}
