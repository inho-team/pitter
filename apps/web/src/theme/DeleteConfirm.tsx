import { useId } from 'react'
import { useI18n } from '../i18n/index.js'
import { ActionButton } from './ActionButton.js'
import './more-actions.css'

/** The second step of every deletion: a question, Cancel and one red Delete. It replaces the usual footer buttons. */
export function DeleteConfirm(p: {
  question: string
  /** Used when the item is only taken off a list, such as "Remove". */
  action?: string
  busy?: boolean
  size?: 'touch'
  onDelete(): void
  onCancel(): void
}) {
  const { t } = useI18n()
  const id = useId()
  return (
    <>
      <p id={id} className="ui-ask" role="alert" style={p.size && { flexBasis: '100%' }}>
        {p.question}
      </p>
      <ActionButton size={p.size} disabled={p.busy} onClick={p.onCancel}>
        {t('member.cancel')}
      </ActionButton>
      <ActionButton
        autoFocus
        variant="danger"
        className="confirm"
        size={p.size}
        disabled={p.busy}
        aria-describedby={id}
        onClick={p.onDelete}
      >
        {p.action ?? t('member.deleteNow')}
      </ActionButton>
    </>
  )
}
