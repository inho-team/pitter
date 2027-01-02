import { useRef, useState } from 'react'
import { useI18n } from '../i18n/index.js'
import { DotsIcon } from './icons.js'
import { useMenuDismiss } from './menu-dismiss.js'
import './more-actions.css'

export type MoreAction = { label: string; run(): void; danger?: boolean; disabled?: boolean }

/** The "More" button of a dialog footer. Keeps rare and destructive actions away from Cancel and Save. */
export function MoreActions({ items }: { items: MoreAction[] }) {
  const { t } = useI18n()
  const root = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  useMenuDismiss(root, '[role=menu]', open, setOpen)
  if (!items.length) return null
  return (
    <div className="ui-overflow" ref={root}>
      <button
        type="button"
        className="ui-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('mobile.more')}
        title={t('mobile.more')}
        onClick={() => setOpen(!open)}
      >
        <DotsIcon size={16} />
      </button>
      {open && (
        <div
          role="menu"
          aria-label={t('mobile.more')}
          onKeyDown={(e) => {
            const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
            if (!step) return
            e.preventDefault()
            const all = [...e.currentTarget.querySelectorAll<HTMLElement>('button:enabled')]
            all.at((all.indexOf(document.activeElement as HTMLElement) + step) % all.length)?.focus()
          }}
        >
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              className={item.danger ? 'danger' : undefined}
              disabled={item.disabled}
              onClick={() => {
                setOpen(false)
                item.run()
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
