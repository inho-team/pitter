import { connectionCounts } from '@pitter/recovery'
import { ErrorLog } from '../errors/recovery.js'
import { GitHubAccount } from './GitHubAccount.js'
import { ReportSource } from '../errors/BugReport.js'
import { useContext, useState } from 'react'
import type { HostSummary } from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'
import { InfoTip } from '../theme/InfoTip.js'

// Raw responses contain names, paths, error messages and so on. Diagnostics include only the defined counts.
export function diagnosticSnapshot(hosts: HostSummary[], version: string) {
  return JSON.stringify(
    {
      format: 1,
      pitter: /^v?\d+\.\d+\.\d+$/.test(version) ? version : 'development',
      ...connectionCounts(hosts),
    },
    null,
    2,
  )
}
export function Privacy({ hosts, version }: { hosts: HostSummary[]; version: string }) {
  const { t } = useI18n()
  const client = useContext(ReportSource)?.reports
  const [preview, setPreview] = useState('')
  return (
    <>
      {client && <GitHubAccount client={client} />}
      <ErrorLog hosts={hosts} version={version} />
      <section className="prefs-group">
        <h3 className="settings-caption">{t('settings.telemetry')}</h3>
        <p className="ui-hint">{t('settings.telemetryScope')}</p>
        <details className="ui-more">
          <summary>{t('settings.telemetryMore')}</summary>
          <p className="ui-hint">{t('settings.telemetryDetails')}</p>
        </details>
      </section>
      <section className="prefs-group">
        <div className="prefs-title">
          <h3 className="settings-caption">
            {t('settings.diagnostics')}
            <InfoTip text={t('settings.diagnosticsHint')} />
          </h3>
          <button className="ui-btn small" onClick={() => setPreview(diagnosticSnapshot(hosts, version))}>
            {t('settings.createReport')}
          </button>
        </div>
        {preview && (
          <>
            <pre className="report-preview" tabIndex={0}>
              {preview}
            </pre>
            <div className="prefs-title">
              <button className="ui-btn small" onClick={() => setPreview('')}>
                {t('settings.discardReport')}
              </button>
              <a
                className="ui-btn small"
                download="pitter-diagnostics.json"
                href={'data:application/json;charset=utf-8,' + encodeURIComponent(preview)}
              >
                {t('settings.downloadReport')}
              </a>
            </div>
          </>
        )}
      </section>
    </>
  )
}
