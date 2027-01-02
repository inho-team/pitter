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
  layout?: 'list' | 'compact' | 'center' | 'stack' | 'panel' | 'boxed' | 'page'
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

export function NoHosts() {
  const { t } = useI18n()
  return (
    <EmptyState layout="stack" title={t('empty.noHosts')}>
      {t('empty.noHostsBody')}
    </EmptyState>
  )
}
