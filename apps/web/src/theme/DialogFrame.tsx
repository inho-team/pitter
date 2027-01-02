import { dismissAfterExit } from './exit.js'
import type { Layer } from './layers.js'
import { useRef, type ReactNode } from 'react'
import { trapTab, useReturnFocus } from '../knowledge/use-focus.js'
import { useI18n } from '../i18n/index.js'
import { CloseIcon } from './icons.js'
import { useEscape } from './useEscape.js'
import './form.css'

export function DialogFrame(p: {
  title: string
  maxWidth: number
  zIndex: Layer
  onClose(): void
  /** Without it there is no footer row. */
  footer?: ReactNode
  children: ReactNode
  /** Header content instead of the title text. `title` stays the accessible name. */
  head?: ReactNode
  /** Tab row pinned between the header and the body. */
  tabs?: ReactNode
  /** Error pinned right above the footer. */
  alert?: string
  /** Fixed height so the dialog does not jump when tabs change. */
  height?: number
}) {
  const { t } = useI18n()
  const root = useRef<HTMLDivElement>(null)
  useReturnFocus(root)
  const onClose = () => dismissAfterExit(root.current, p.onClose)
  useEscape(onClose)
  return (
    <div
      ref={root}
      onKeyDown={(event) => {
        if (event.currentTarget.contains(event.target as Node)) trapTab(event)
      }}
      role="presentation"
      // After a double click on what opens the dialog, the second press lands here.
      onMouseDown={(e) => e.target === e.currentTarget && e.detail < 2 && onClose()}
      className="ui-backdrop"
      style={{ zIndex: p.zIndex }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={p.title}
        className="ui-dialog ui-frame"
        style={{ maxWidth: p.maxWidth, height: p.height }}
      >
        <div className="ui-dialog-head" data-tabs={!!p.tabs || undefined}>
          {p.head ?? <h2 className="ui-dialog-title">{p.title}</h2>}
          <button type="button" className="ui-close" aria-label={t('add.close')} onClick={onClose}>
            <CloseIcon size={14} stroke={2.4} />
          </button>
        </div>
        {p.tabs}
        <div className="ui-dialog-body">{p.children}</div>
        {p.alert && (
          <div role="alert" className="ui-alert">
            {p.alert}
          </div>
        )}
        {p.footer && <div className="ui-dialog-actions">{p.footer}</div>}
      </div>
    </div>
  )
}
