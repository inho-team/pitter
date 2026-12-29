import type { Notice, NoticeTone } from '../api/store.js'
import { noticeText } from '../i18n/server-text.js'
import { useI18n } from '../i18n/index.js'
import { AlertIcon, BellIcon, CloseIcon } from '../theme/icons.js'
import './notices.css'

const LABEL = {
  success: 'settings.devSuccess',
  info: 'notice.info',
  warn: 'notice.warn',
  error: 'notice.error',
} as const

/** Notices. If an orca response is the cause, shows the method name (design 6.3). bottom is the height that avoids the bottom tabs on phones. */
export function Notices({
  notices,
  onDismiss,
  actions,
  bottom = 42,
}: {
  actions?: React.ReactNode
  notices: (Omit<Notice, 'tone'> & { tone?: NoticeTone | 'success' })[]
  onDismiss(id: string): void
  bottom?: number
}) {
  const { t } = useI18n()
  if (notices.length === 0) return null
  return (
    <div data-rect="notices" className="notices" style={{ bottom }}>
      {notices.slice(-3).map((n) => {
        const tone = n.tone ?? 'error'
        const text = n.orcaFailed
          ? t('error.orcaFailed')
          : n.daemonFailure
            ? t(`daemon.fail.${n.daemonFailure}`)
            : noticeText(n.message, t)
        const Icon = tone === 'info' || tone === 'success' ? BellIcon : AlertIcon
        return (
          <div key={n.id} role={tone === 'error' ? 'alert' : 'status'} className="notice" data-tone={tone}>
            <span className="notice-icon" role="img" aria-label={t(LABEL[tone])}>
              <Icon size={16} />
            </span>
            <div className="notice-body">
              {n.orcaMethod && <strong>{t('error.orca', { method: n.orcaMethod })}</strong>}
              <span title={n.orcaFailed || text === n.message ? undefined : n.message}>{text}</span>
              {actions}
            </div>
            <button aria-label={t('error.dismiss')} onClick={() => onDismiss(n.id)}>
              <CloseIcon size={12} stroke={2.4} />
            </button>
          </div>
        )
      })}
    </div>
  )
}
