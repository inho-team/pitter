import { BugReport } from './BugReport.js'
import type { HostSummary } from '@pitter/protocol'
import { Component, useState, type ReactNode } from 'react'
import { boundaryFor, localLog, type Area } from '@pitter/recovery'
import { useI18n } from '../i18n/index.js'

const key = 'pitter.local-errors.v1'
export const log = localLog(
  {
    read: () => localStorage.getItem(key),
    write: (raw) => localStorage.setItem(key, raw),
    clear: () => localStorage.removeItem(key),
  },
  window.pitter?.appVersion ?? 'development',
)

const Boundary = boundaryFor(Component)

export function ErrorLog({
  area = 'settings',
  hosts,
  version,
}: {
  area?: Area | 'settings'
  hosts?: HostSummary[]
  version?: string
}) {
  const { t } = useI18n()
  const [data, setData] = useState('')
  const [failed, setFailed] = useState(false)
  return (
    <section className="prefs-group">
      <BugReport area={area} hosts={hosts} version={version} log={log} />
      <button
        className="ui-btn small"
        aria-expanded={!!data}
        onClick={() => setData(data ? '' : JSON.stringify(log.read(), null, 2))}
      >
        {t('errors.view')}
      </button>
      {data && (
        <>
          <pre tabIndex={0} className="report-preview" style={{ maxHeight: '35vh', overflow: 'auto' }}>
            {data}
          </pre>
          <div className="prefs-title">
            <button
              className="ui-btn small"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(data)
                  setFailed(false)
                } catch {
                  setFailed(true)
                }
              }}
            >
              {t('errors.copy')}
            </button>
            <a
              className="ui-btn small"
              download="pitter-errors.json"
              href={'data:application/json;charset=utf-8,' + encodeURIComponent(data)}
            >
              {t('errors.download')}
            </a>
            <button
              className="ui-btn small"
              onClick={() => {
                setFailed(!log.clear())
                setData('[]')
              }}
            >
              {t('errors.clear')}
            </button>
          </div>
          {failed && <p role="alert">{t('errors.failed')}</p>}
        </>
      )}
    </section>
  )
}

function Fallback({ area, retry }: { area: Area; retry(): void }) {
  const { t } = useI18n()
  const root = area === 'root'
  return (
    <section role="alert" style={{ padding: 20, overflow: 'auto', maxHeight: '100%', boxSizing: 'border-box' }}>
      {root && <h1>Pitter</h1>}
      <p className="ui-hint">{t(root ? 'errors.root' : 'errors.panel')}</p>
      <button className="ui-btn small" onClick={root ? () => location.reload() : retry}>
        {t(root ? 'errors.reload' : 'errors.retry')}
      </button>
      <ErrorLog area={area} />
    </section>
  )
}

function Render({ draw }: { draw: () => ReactNode }) {
  return draw()
}

export function Recovery({ area, children }: { area: Area; children: ReactNode | (() => ReactNode) }) {
  return (
    <Boundary area={area} log={log} fallback={(retry) => <Fallback area={area} retry={retry} />}>
      {typeof children === 'function' ? <Render draw={children} /> : children}
    </Boundary>
  )
}

export const rootOptions = {
  onCaughtError(
    error: unknown,
    info: { errorBoundary?: Component<unknown, unknown> | null; componentStack?: string | null },
  ) {
    if (!(info.errorBoundary instanceof Boundary)) log.record('caught', error, info)
  },
  onUncaughtError(error: unknown, info: { componentStack?: string | null }) {
    log.record('uncaught', error, info)
  },
  onRecoverableError(error: unknown, info: { componentStack?: string | null }) {
    log.record('recoverable', error, info)
  },
}
