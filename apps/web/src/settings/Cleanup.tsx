import { formatDateTime } from '@pitter/protocol'
import { errorMessage } from '../api/api-failure.js'
import { Select } from '../theme/pick.js'
import {
  CleanupRules,
  type CleanupPreview,
  type ProjectPreferences,
  type CleanupReport,
  type ProjectCleanup,
  type CleanupDraft,
} from '@pitter/protocol'
import { useEffect, useState } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'

const keys = ['botWorkspaces', 'merged', 'unchanged', 'inactive', 'automationRuns', 'orchestrationWorkers'] as const
type Level = 'basic' | 'more'
/** What each level turns on. A level never changes which local files keep a folder. */
const levels: Record<Level, readonly (typeof keys)[number][]> = { basic: ['botWorkspaces', 'merged'], more: keys }
// An archiving rule comes from elsewhere and cannot be edited here.
const editable = (rules: CleanupRules, key: (typeof keys)[number]) =>
  !!rules[key] && !(key === 'inactive' && rules.inactive.action === 'archive')
export function atLevel(rules: CleanupRules, level: Level): CleanupRules {
  const next = { ...rules }
  for (const key of keys)
    if (editable(rules, key)) Object.assign(next, { [key]: { ...rules[key], enabled: levels[level].includes(key) } })
  return next
}
export function levelOf(rules: CleanupRules): Level | 'custom' {
  const fits = (level: Level) =>
    keys.every((key) => !editable(rules, key) || rules[key]!.enabled === levels[level].includes(key))
  return fits('basic') ? 'basic' : fits('more') ? 'more' : 'custom'
}

function useCleanupRules({ id, client }: { id: string; client: PitterClient['settings'] }) {
  const { t } = useI18n()
  const [projects, loadProjects] = useState<ProjectPreferences[]>()
  const [projectFailed, setProjectFailed] = useState(false)
  const [selected, select] = useState('')
  type Mode = 'inherit' | 'off' | 'custom'
  const [mode, setMode] = useState<Mode>('inherit')
  const project = projects?.find((p) => p.id === selected)
  const [before, baseline] = useState<CleanupRules>()
  const [draft, set] = useState<CleanupRules>()
  const [preview, show] = useState<CleanupPreview>()
  const [confirmed, confirm] = useState(false)
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [saved, mark] = useState(false)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let live = true
    client.projects(id).then(
      (rows) => {
        if (live) loadProjects(rows.filter((p) => p.cleanup !== undefined))
      },
      () => {
        if (live) setProjectFailed(true)
      },
    )
    client.cleanup(id).then(
      (r) => {
        if (live) {
          baseline(r)
          set(r)
        }
      },
      (e) => live && fail(errorMessage(e)),
    )
    return () => {
      live = false
    }
  }, [client, id, attempt])
  function edit(r: CleanupRules) {
    set(r)
    show(undefined)
    mark(false)
    confirm(false)
  }
  function choose(p: ProjectPreferences | undefined, chosen: Mode = p?.cleanup?.mode ?? 'inherit') {
    if (!before) return
    select(p?.id ?? '')
    setMode(chosen)
    if (chosen === 'custom' && p?.cleanup?.mode === 'custom') edit(p.cleanup.rules)
    else if (chosen === 'custom' && p?.cleanup?.mode === 'off') {
      const disabled = { ...before }
      for (const key of keys) {
        const rule = disabled[key]
        if (rule) Object.assign(disabled, { [key]: { ...rule, enabled: false } })
      }
      edit(disabled)
    } else edit(before)
  }
  async function submit() {
    if (!draft || !before || busy) return
    wait(true)
    try {
      const data: CleanupDraft = { before, rules: draft }
      if (project && project.cleanup !== undefined) data.project = { id: project.id, before: project.cleanup, mode }
      if (!preview) {
        show(await client.previewCleanup(id, data))
        return
      }
      if (!confirmed) return
      const next = await client.saveCleanup(id, data)
      if (project) {
        const cleanup: ProjectCleanup =
          mode === 'inherit' ? null : mode === 'off' ? { mode: 'off' } : { mode: 'custom', rules: next }
        loadProjects((rows) => rows?.map((p) => (p.id === project.id ? { ...p, cleanup } : p)))
      } else baseline(next)
      edit(next)
      mark(true)
    } catch (e) {
      fail(errorMessage(e))
    } finally {
      wait(false)
    }
  }
  function reset() {
    select('')
    loadProjects(undefined)
    setProjectFailed(false)
    setMode('inherit')
    confirm(false)
    mark(false)
    fail('')
    set(undefined)
    show(undefined)
    retry((v) => v + 1)
  }
  return {
    t,
    projects,
    projectFailed,
    selected,
    mode,
    project,
    before,
    draft,
    preview,
    confirmed,
    confirm,
    busy,
    error,
    saved,
    edit,
    choose,
    submit,
    reset,
  }
}
export function Cleanup({ id, client }: { id: string; client: PitterClient['settings'] }) {
  const {
    t,
    projects,
    projectFailed,
    selected,
    mode,
    project,
    before,
    draft,
    preview,
    confirmed,
    confirm,
    busy,
    error,
    saved,
    edit,
    choose,
    submit,
    reset,
  } = useCleanupRules({ id, client })
  const [custom, setCustom] = useState(false)
  if (error)
    return (
      <div role="alert">
        {error} <button onClick={reset}>{t('compare.retry')}</button>
      </div>
    )
  if (!draft || !before) return <span role="status">{t('hostPrefs.loading')}</span>
  const original = project?.cleanup?.mode === 'custom' ? project.cleanup.rules : before
  const dirty = (project?.cleanup?.mode ?? 'inherit') !== mode || JSON.stringify(original) !== JSON.stringify(draft)
  const readOnly = !!project && mode !== 'custom'
  const level = custom ? 'custom' : levelOf(draft)
  const projectPicker = () => (
    <>
      <div className="prefs-list">
        <label>
          <span>{t('settings.cleanupScope')}</span>
          <Select
            compact
            aria-label={t('settings.cleanupScope')}
            disabled={busy || !projects?.length}
            value={selected}
            onChange={(v) => {
              if (!dirty || window.confirm(t('settings.cleanupSwitch'))) choose(projects?.find((p) => p.id === v))
            }}
            options={[
              { value: '', label: t('settings.cleanupGlobal') },
              ...(projects?.map((p, i) => ({
                value: p.id,
                label: `${p.values.displayName}${
                  projects.some((x) => x.id !== p.id && x.values.displayName === p.values.displayName)
                    ? ' · ' + (i + 1)
                    : ''
                }${p.cleanup ? ' · ' + t(`settings.policy.${p.cleanup.mode}`) : ''}`,
              })) ?? []),
            ]}
          />
        </label>
        {project && (
          <label>
            <span>{t('settings.cleanupPolicy')}</span>
            <Select
              compact
              aria-label={t('settings.cleanupPolicy')}
              disabled={busy}
              value={mode}
              onChange={(v) => choose(project, v)}
              options={(['inherit', 'off', 'custom'] as const).map((v) => ({
                value: v,
                label: t(`settings.policy.${v}`),
              }))}
            />
          </label>
        )}
      </div>
    </>
  )
  const retentionRules = () => (
    <>
      {(!project || mode !== 'off') && (
        <div className="prefs-list">
          <label>
            <span>{t('settings.cleanupLevel')}</span>
            <Select
              compact
              aria-label={t('settings.cleanupLevel')}
              disabled={busy || readOnly}
              value={level}
              onChange={(v) => {
                setCustom(v === 'custom')
                if (v !== 'custom') edit(atLevel(draft, v))
              }}
              options={(['basic', 'more', 'custom'] as const).map((v) => ({
                value: v,
                label: t(`settings.cleanupLevel.${v}`),
              }))}
            />
          </label>
        </div>
      )}
      {(!project || mode !== 'off') && (
        <details className="ui-more" open={level === 'custom'}>
          <summary>{t('settings.cleanupRules')}</summary>
          <div className="prefs-list">
            {keys.map((k) => (
              <CleanupRule
                key={k}
                name={k}
                rules={draft}
                disabled={busy || readOnly}
                edit={edit}
                // Stay open while choosing, even when the rules happen to match a level.
                touched={() => setCustom(true)}
              />
            ))}
            <label>
              <span>
                {t('settings.cleanup.keepWhen')}
                <small>{t('settings.cleanupIgnored')}</small>
              </span>
              <input
                type="checkbox"
                disabled={busy || readOnly}
                checked={draft.keepWhen === 'any-local-files'}
                onChange={(e) => edit({ ...draft, keepWhen: e.target.checked ? 'any-local-files' : 'uncommitted' })}
              />
            </label>
          </div>
        </details>
      )}
    </>
  )
  const previewActions = () => (
    <>
      {preview && (
        <div role="status">
          <p>{t('settings.cleanupCount', { n: preview.remove.length, kept: preview.kept })}</p>
          {preview.remove.map((r, i) => (
            <div key={i}>
              {r.project} / {r.workspace}
            </div>
          ))}
          {!!preview.archive?.length && <p>{t('settings.cleanupArchiveCount', { n: preview.archive.length })}</p>}
          {preview.archive?.map((r, i) => (
            <div key={'archive' + i}>
              {r.project} / {r.workspace}
            </div>
          ))}
          <p>{t('settings.cleanupSchedule')}</p>
        </div>
      )}
      {saved && <p role="status">{t('settings.cleanupSaved')}</p>}
      {preview && dirty && (
        <label>
          <input type="checkbox" checked={confirmed} disabled={busy} onChange={(e) => confirm(e.target.checked)} />{' '}
          {t('settings.cleanupConfirm')}
        </label>
      )}
      <div className="cleanup-actions">
        <button type="button" disabled={!dirty || busy} onClick={() => choose(project)}>
          {t('settings.cleanupDiscard')}
        </button>
        {preview ? (
          <button key="save" type="button" disabled={busy || !dirty || !confirmed} onClick={() => void submit()}>
            {t('settings.cleanupSave')}
          </button>
        ) : (
          <button key="preview" type="submit" disabled={busy || !CleanupRules.safeParse(draft).success}>
            {t('settings.cleanupPreview')}
          </button>
        )}
        {busy && <span role="status">{t('settings.cleanupWaiting')}</span>}
      </div>
    </>
  )
  return (
    <>
      <form
        className="cleanup-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (!preview) void submit()
        }}
      >
        {projectPicker()}
        {projectFailed && <p role="alert">{t('settings.projectsUnavailable')}</p>}
        <p>{t(project && mode === 'off' ? 'settings.cleanupOff' : 'settings.cleanupWarning')}</p>
        {retentionRules()}
        {previewActions()}
      </form>
      <CleanupHistory id={id} client={client} />
    </>
  )
}

function CleanupRule(p: {
  name: (typeof keys)[number]
  rules: CleanupRules
  disabled: boolean
  edit(next: CleanupRules): void
  touched(): void
}) {
  const { t } = useI18n()
  const rule = p.rules[p.name]
  if (!rule) return null
  const unsupported = !editable(p.rules, p.name)
  return (
    <div>
      <label>
        <span>
          {t(`settings.cleanup.${p.name}`)}
          {unsupported && <small>{t('hostPrefs.readOnly')}</small>}
        </span>
        <input
          type="checkbox"
          disabled={p.disabled || unsupported}
          checked={rule.enabled}
          onChange={(e) => {
            p.touched()
            p.edit({ ...p.rules, [p.name]: { ...rule, enabled: e.target.checked } })
          }}
        />
      </label>
      {'afterDays' in rule && rule.enabled && (
        <label>
          <span>{t('settings.cleanupDays')}</span>
          <input
            type="number"
            disabled={p.disabled || unsupported}
            required
            min={1}
            max={3650}
            value={rule.afterDays || ''}
            onChange={(e) => p.edit({ ...p.rules, [p.name]: { ...rule, afterDays: Number(e.target.value) } })}
          />
        </label>
      )}
    </div>
  )
}

function CleanupHistory({ id, client }: { id: string; client: PitterClient['settings'] }) {
  const { t, lang } = useI18n()
  const [report, setReport] = useState<CleanupReport>()
  const [error, fail] = useState(false)
  const [attempt, refresh] = useState(0)
  useEffect(() => {
    let live = true
    client.cleanupReport(id).then(
      (value) => {
        if (live) setReport(value)
      },
      () => {
        if (live) fail(true)
      },
    )
    return () => {
      live = false
    }
  }, [id, client, attempt])
  const date = (n: number) => formatDateTime(n, lang)
  const outcomes = ['removed', 'archived', 'kept', 'failed'] as const
  return (
    <section className="prefs-group cleanup-history">
      <div className="prefs-title">
        <h3 className="settings-caption">{t('settings.cleanupHistory')}</h3>
        <button
          disabled={!error && !report}
          onClick={() => {
            setReport(undefined)
            fail(false)
            refresh((n) => n + 1)
          }}
        >
          {t('settings.cleanupRefresh')}
        </button>
      </div>
      {error ? (
        <p role="alert">{t('settings.reportUnavailable')}</p>
      ) : !report ? (
        <p role="status">{t('hostPrefs.loading')}</p>
      ) : (
        <>
          <p>
            {report.running
              ? t('settings.cleanupRunning')
              : report.nextRunAt === null
                ? t('settings.cleanupIdle')
                : t('settings.cleanupNext', { time: date(report.nextRunAt) })}
          </p>
          {!report.runs.length && <p>{t('settings.cleanupEmpty')}</p>}
          {report.runs.map((run, i) => (
            <details key={attempt + '-' + i}>
              <summary>
                {date(run.startedAt)} · {t(`settings.trigger.${run.trigger}`)}
                {run.error ? ' · ' + t('settings.outcome.failed') : ''}
              </summary>
              <p>{outcomes.map((k) => t(`settings.outcome.${k}`) + ' ' + run.counts[k]).join(' · ')}</p>
              <p>{t('settings.cleanupFreed', { n: run.freedBytes.toLocaleString(lang) })}</p>
              {run.chatHistory && (
                <p>
                  {t('settings.cleanupChats', {
                    n: run.chatHistory.deleted,
                    failed: run.chatHistory.failed,
                    bytes: run.chatHistory.freedBytes.toLocaleString(lang),
                  })}
                </p>
              )}
              {run.rows.map((row, index) => (
                <div key={index}>
                  {row.repoName} / {row.displayName} · {t(`settings.outcome.${row.outcome}`)}
                </div>
              ))}
            </details>
          ))}
        </>
      )}
    </section>
  )
}
