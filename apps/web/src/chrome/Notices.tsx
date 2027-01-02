import { dismissAfterExit } from '../theme/exit.js'
import type { Notice, NoticeTone } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { AlertIcon, BellIcon, CloseIcon } from '../theme/icons.js'
import './notices.css'

const LABEL = {
  success: 'settings.devSuccess',
  info: 'notice.info',
  warn: 'notice.warn',
  error: 'notice.error',
} as const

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
        const text = n.requestFailed
          ? t('error.requestFailed')
          : n.daemonFailure
            ? t(`daemon.fail.${n.daemonFailure}`)
            : n.message
        const Icon = tone === 'info' || tone === 'success' ? BellIcon : AlertIcon
        return (
          <div key={n.id} role={tone === 'error' ? 'alert' : 'status'} className="notice" data-tone={tone}>
            <span className="notice-icon" role="img" aria-label={t(LABEL[tone])}>
              <Icon size={16} />
            </span>
            <div className="notice-body">
              <span title={n.requestFailed || text === n.message ? undefined : n.message}>{text}</span>
              {actions}
            </div>
            <button
              aria-label={t('error.dismiss')}
              onClick={(event) =>
                dismissAfterExit(event.currentTarget.closest<HTMLElement>('.notice'), () => onDismiss(n.id))
              }
            >
              <CloseIcon size={12} stroke={2.4} />
            </button>
          </div>
        )
      })}
    </div>
  )
}
