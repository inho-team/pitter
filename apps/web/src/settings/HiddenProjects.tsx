import { useState } from 'react'
import { useI18n } from '../i18n/index.js'
import { card, Row, type Props } from './SettingsControls.js'
import { setProjectHidden, useHiddenProjects } from './hidden-projects.js'

export function HiddenProjects({ hosts }: Pick<Props, 'hosts'>) {
  const { t } = useI18n()
  const hidden = useHiddenProjects()
  const [failed, setFailed] = useState(false)
  if (!hidden.length) return null
  return (
    <section aria-label={t('space.hiddenProjects')}>
      <h3 className="settings-caption">{t('space.hiddenProjects')}</h3>
      <div style={{ ...card, overflowWrap: 'anywhere' }}>
        {hidden.map((p, i) => {
          const device = hosts.find((h) => h.id === p.hostId)?.name ?? p.hostName
          return (
            <Row
              key={JSON.stringify([p.hostId, p.repoId])}
              title={p.repoName}
              desc={device}
              last={i === hidden.length - 1}
            >
              <button
                style={{ color: 'var(--accent)', padding: 6 }}
                aria-label={t('space.showProjectOn', { project: p.repoName, device })}
                onClick={() => setFailed(!setProjectHidden(p, false))}
              >
                {t('space.showProject')}
              </button>
            </Row>
          )
        })}
      </div>
      {failed && <p role="alert">{t('space.saveFailed')}</p>}
    </section>
  )
}
