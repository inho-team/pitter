import { DeleteConfirm } from '../theme/DeleteConfirm.js'
import { editProjectDefault, projectChoices, projectTextFields } from '@pitter/app-core/project-form'
import { ProjectDefaults, type ProjectCatalog } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import './styles/project-hub.css'

type Props = { client: PitterClient['settings']; id: string }
type Selection = { project?: string | undefined; refresh(id: string): void; busy: boolean; save(value: boolean): void }

export function RemoteProjects(props: Props) {
  const [selected, select] = useState('')
  const [busy, save] = useState(false)
  return <ProjectDefaultsPanel {...props} project={selected} refresh={select} busy={busy} save={save} remote />
}

export function ProjectDefaultsPanel({
  client,
  id,
  project,
  refresh,
  busy,
  save,
  remote,
}: Props & Selection & { remote?: boolean }) {
  const { t } = useI18n()
  const [catalog, set] = useState<ProjectCatalog>()
  const [attempt, reload] = useState(0)
  const [path, folder] = useState('')
  const [error, fail] = useState('')
  const [adding, add] = useState(false)
  useEffect(() => {
    let live = true
    client.projectCatalog(id).then(
      (result) => {
        if (live) set(result)
      },
      () => {
        if (live) fail(t('projectHub.load'))
      },
    )
    return () => {
      live = false
    }
  }, [id, client, attempt, t])
  const selected = remote ? (catalog?.projects.find((p) => p.id === project)?.id ?? catalog?.projects[0]?.id) : project
  async function update(remove?: string) {
    if (busy) return
    save(true)
    fail('')
    add(!remove)
    try {
      const result = remove ? await client.removeProject(id, remove) : await client.registerProject(id, path)
      folder('')
      set(undefined)
      reload((n) => n + 1)
      refresh(remove ? '' : result.id)
    } catch {
      fail(t('projectHub.failed'))
    } finally {
      save(false)
      add(false)
    }
  }
  return (
    <section className="project-defaults">
      {error && (
        <div role="alert">
          {error}{' '}
          <button
            onClick={() => {
              fail('')
              reload((n) => n + 1)
            }}
          >
            {t('projectHub.retry')}
          </button>
        </div>
      )}
      {catalog?.canRegister && (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void update()
          }}
        >
          <label>
            {t('projectHub.path')}
            <input disabled={busy} value={path} onChange={(e) => folder(e.target.value)} />
          </label>
          <button className="ui-btn primary" disabled={busy || !path.trim()}>
            {t('projectHub.register')}
          </button>
          {adding && <p role="status">{t('projectHub.approve')}</p>}
        </form>
      )}
      {remote &&
        catalog &&
        (catalog.projects.length ? (
          <div className="project-cards">
            {catalog.projects.map((p) => (
              <button key={p.id} disabled={busy} aria-pressed={selected === p.id} onClick={() => refresh(p.id)}>
                {p.name}
              </button>
            ))}
          </div>
        ) : (
          <p>{t('projectHub.empty')}</p>
        ))}
      {catalog && selected && (
        <Editor
          key={selected}
          {...{ client, id, busy, save, catalog }}
          project={selected}
          remove={() => void update(selected)}
        />
      )}
    </section>
  )
}

function Editor({
  client,
  id,
  catalog,
  project,
  busy,
  save,
  remove,
}: Props &
  Omit<Selection, 'project' | 'refresh'> & {
    catalog: ProjectCatalog
    project: string
    remove(): void
  }) {
  const { t } = useI18n()
  const [draft, set] = useState<ProjectDefaults>()
  const [error, fail] = useState('')
  const [saved, done] = useState(false)
  const [confirm, ask] = useState(false)
  useEffect(() => {
    let live = true
    client.projectSettings(id, project).then(
      ({ defaults }) => {
        if (live) set(defaults)
      },
      () => {
        if (live) fail(t('projectHub.load'))
      },
    )
    return () => {
      live = false
    }
  }, [client, id, project, t])
  async function submit(values: ProjectDefaults) {
    if (busy) return
    save(true)
    fail('')
    done(false)
    try {
      set(await client.saveProjectDefaults(id, project, values))
      done(true)
    } catch {
      fail(t('projectHub.failed'))
    } finally {
      save(false)
    }
  }
  function change(field: keyof ProjectDefaults, value: string) {
    done(false)
    set(editProjectDefault(draft ?? {}, field, value))
  }
  return (
    <>
      <h3>{t('projectHub.defaults')}</h3>
      {draft && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void submit(draft)
          }}
        >
          {projectChoices(catalog, project, draft, (key) => t(`projectHub.${key}`)).map(({ field, options }) => (
            <label key={field}>
              {t(`projectHub.${field}`)}
              <select disabled={busy} value={draft[field] ?? ''} onChange={(e) => change(field, e.target.value)}>
                <option value="">{t('projectHub.inherit')}</option>
                {options.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </label>
          ))}
          {projectTextFields.map((key) => (
            <label key={key}>
              {t(`projectHub.${key}`)}
              {key === 'instructions' ? (
                <textarea
                  disabled={busy}
                  maxLength={16000}
                  value={draft.instructions ?? ''}
                  onChange={(e) => change(key, e.target.value)}
                />
              ) : (
                <input
                  disabled={busy}
                  type={key === 'limit' ? 'number' : 'text'}
                  min={1}
                  max={16}
                  value={draft[key] ?? ''}
                  onChange={(e) => change(key, e.target.value)}
                />
              )}
            </label>
          ))}
          <button className="ui-btn primary" disabled={busy || !ProjectDefaults.safeParse(draft).success}>
            {t('projectHub.save')}
          </button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {saved && <p role="status">{t('projectHub.saved')}</p>}
      {(draft || error) && (
        <button className="project-reset" disabled={busy} onClick={() => void submit({})}>
          {t('projectHub.reset')}
        </button>
      )}
      {confirm ? (
        <div className="project-confirm">
          <DeleteConfirm
            question={t('projectHub.confirm')}
            action={t('projectHub.remove')}
            busy={busy}
            onCancel={() => ask(false)}
            onDelete={remove}
          />
        </div>
      ) : (
        <button className="project-remove" disabled={busy} onClick={() => ask(true)}>
          {t('projectHub.remove')}
        </button>
      )}
    </>
  )
}
