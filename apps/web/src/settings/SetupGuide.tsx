import { useEffect, useState } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import type { SettingsSection } from './SettingsNav.js'
import { usePitterSettings } from './SettingsProvider.js'

type Progress = { noAgent: boolean; launch: boolean; projects: boolean; integrations: boolean }
export function SetupGuide({
  id,
  client,
  open,
}: {
  id: string
  client: PitterClient['settings']
  open: (section: SettingsSection) => void
}) {
  const { t } = useI18n()
  const {
    settings: { notify },
  } = usePitterSettings()
  const [progress, set] = useState<Partial<Progress>>({})
  const [loading, load] = useState(true)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let live = true
    Promise.allSettled([client.launch(id), client.projects(id), client.tools(id, 'integrations')]).then(
      ([launch, projects, services]) => {
        if (!live) return
        const p: Partial<Progress> = {}
        if (launch.status === 'fulfilled') {
          p.launch = launch.value.agents.some((a) => a.enabled && a.id === launch.value.defaultAgent)
          p.noAgent = !launch.value.agents.some((a) => a.enabled)
        }
        if (projects.status === 'fulfilled') p.projects = projects.value.length >= 1
        if (services.status === 'fulfilled' && services.value.page === 'integrations') {
          const list = services.value.items
          if (list.some((i) => i.state === 'configured')) p.integrations = true
          else if (list.length && list.every((i) => i.state === 'unconfigured')) p.integrations = false
        }
        set(p)
        load(false)
      },
    )
    return () => {
      live = false
    }
  }, [id, client, attempt])
  const steps = [
    ['launch', !loading && progress.noAgent ? 'guideNoAgent' : 'guideAgent', progress.launch],
    ['projects', 'guideProjects', progress.projects],
    ['notifications', 'guideNotifications', !notify.dnd && (notify.needsYou || notify.workDone)],
    ['integrations', 'guideServices', progress.integrations],
  ] as const
  const required = steps.slice(0, 2)
  const completed = required.filter((s) => s[2]).length
  return (
    <section className="quick-editor">
      <div className="cleanup-actions">
        <GuideProgress loading={loading} completed={completed} total={required.length} />
        <button
          disabled={loading}
          onClick={() => {
            load(true)
            retry(attempt + 1)
          }}
        >
          {t('settings.quickLoad')}
        </button>
      </div>
      <div className="prefs-list">
        {steps.map(([section, step, ok]) => (
          <div key={step} className="quick-row">
            <div>
              <strong>{t(`settings.${step}`)}</strong>
              <small>
                {loading
                  ? t('settings.toolWait')
                  : ok === undefined
                    ? t('settings.check.unavailable')
                    : ok
                      ? t('settings.check.ready')
                      : t('settings.guideIncomplete')}
              </small>
            </div>
            <button aria-label={t(`settings.${section}`)} onClick={() => open(section)}>
              {t('settings.guideOpen')} ›
            </button>
          </div>
        ))}
      </div>
    </section>
  )
}

export function GuideProgress({ loading, completed, total }: { loading: boolean; completed: number; total: number }) {
  const { t } = useI18n()
  return (
    <>
      <strong>{t('settings.guideProgress')}</strong>
      {loading ? (
        t('settings.toolWait')
      ) : (
        <>
          <progress value={completed} max={total} aria-label={t('settings.guideProgress')} />
          {completed} / {total}
        </>
      )}
    </>
  )
}
