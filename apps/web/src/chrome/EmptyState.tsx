import type { ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import './empty-state.css'

/** Decorative only. Keep the localized status text next to it. */
export function Spinner({ size = 'sm' }: { size?: 'sm' | 'md' }) {
  return <span className="ui-spinner" data-size={size} aria-hidden="true" />
}

export function EmptyState({
  layout = 'list',
  className = '',
  icon,
  title,
  children,
  actions,
  loading,
  status,
}: {
  layout?: 'list' | 'compact' | 'center' | 'stack' | 'panel' | 'boxed'
  className?: string
  icon?: ReactNode
  title?: ReactNode
  children?: ReactNode
  actions?: ReactNode
  loading?: boolean
  status?: boolean
}) {
  return (
    <div className={`empty-state ${className}`} data-layout={layout} role={loading || status ? 'status' : undefined}>
      {icon}
      {title && <strong>{title}</strong>}
      {loading && <Spinner size={layout === 'panel' ? 'md' : 'sm'} />}
      {children}
      {actions}
    </div>
  )
}

/** Empty state with 0 devices (not in the mockup; uses the mockup's tokens). */
export function NoHosts({ onConnectLocal, onAdd }: { onConnectLocal(): void; onAdd(): void }) {
  const { t } = useI18n()
  return (
    <EmptyState
      layout="stack"
      title={t('empty.noHosts')}
      actions={
        <>
          <button
            onClick={onConnectLocal}
            style={{
              height: 30,
              borderRadius: 8,
              background: 'var(--accent-fill)',
              color: 'var(--accent-on)',
              fontWeight: 600,
            }}
          >
            {t('empty.connectThisMac')}
          </button>
          <button
            onClick={onAdd}
            style={{ height: 30, borderRadius: 8, border: '1px dashed var(--line2)', color: 'var(--text)' }}
          >
            + {t('empty.addDevice')}
          </button>
        </>
      }
    >
      {t('empty.noHostsBody')}
    </EmptyState>
  )
}
