import { useEffect, useState, useSyncExternalStore } from 'react'
import { GitHubScreen } from '@pitter/app-core/github'
import type { ReportClient } from '@pitter/protocol'
import { creditedReport, type Preview } from '@pitter/recovery'
import { useI18n } from '../i18n/index.js'

export function GitHubAccount({ client, preview }: { client: ReportClient; preview?: Preview }) {
  const { t } = useI18n()
  const [screen] = useState(() => new GitHubScreen(client))
  const { profile, busy, receipt, problem } = useSyncExternalStore(screen.subscribe, screen.snapshot)
  useEffect(() => {
    void screen.load()
  }, [screen])
  if (receipt)
    return (
      <a href={receipt.issueUrl} target="_blank" rel="noreferrer">
        {t('github.view')} #{receipt.issueNumber}
      </a>
    )
  if (!profile?.available && !problem) return null
  const direct =
    profile?.connected && profile.login && preview && profile.canReport
      ? creditedReport(preview, profile.login)
      : undefined
  return (
    <section className="prefs-group" style={{ display: 'grid', gap: 8 }}>
      <h3 className="settings-caption">{t('github.account')}</h3>
      {problem && <p role="alert">{t(`github.${problem}`)}</p>}
      {profile?.temporary && <p>{t('github.temporary')}</p>}
      <Identity screen={screen} />
      {direct && (
        <>
          <p>{t('github.share')}</p>
          <pre className="report-preview" style={{ whiteSpace: 'pre-wrap', maxHeight: '30vh', overflow: 'auto' }}>
            {direct.body}
          </pre>
          <button
            disabled={busy || direct.body.length > 16000 || direct.title.length > 120}
            onClick={() => void screen.submit(direct)}
          >
            {t('github.submit')}
          </button>
        </>
      )}
      {problem && (
        <button onClick={screen.load} disabled={busy}>
          {t('github.refresh')}
        </button>
      )}
    </section>
  )
}

function Identity({ screen }: { screen: GitHubScreen }) {
  const { t } = useI18n()
  const { profile, code, busy } = useSyncExternalStore(screen.subscribe, screen.snapshot)
  return (
    <>
      {code ? (
        <>
          <strong>{code.userCode}</strong>
          <a href={code.verificationUri} target="_blank" rel="noreferrer">
            {t('github.authorize')}
          </a>
          <button onClick={screen.cancel} disabled={busy}>
            {t('report.cancel')}
          </button>
        </>
      ) : profile?.connected ? (
        <>
          <div>
            {profile.avatarUrl && (
              <img src={profile.avatarUrl} alt="" width={28} height={28} referrerPolicy="no-referrer" />
            )}{' '}
            @{profile.login}
          </div>
          <button disabled={busy} onClick={screen.disconnect}>
            {t('github.disconnect')}
          </button>
        </>
      ) : profile?.available ? (
        <>
          <p>{t('github.help')}</p>
          <button onClick={screen.start} disabled={busy}>
            {t(profile.needsReauth ? 'github.reconnect' : 'github.connect')}
          </button>
        </>
      ) : null}
      {profile?.revokeUrl && (
        <a href={profile.revokeUrl} target="_blank" rel="noreferrer">
          {t('github.revoke')}
        </a>
      )}
    </>
  )
}
