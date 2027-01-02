import release from '../../../../version.json'
import { openLink } from '../open-link.js'
import { createContext, useContext, useReducer, useState } from 'react'
import { GitHubAccount } from '../settings/GitHubAccount.js'
import type { HostSummary, ReportClient } from '@pitter/protocol'
import {
  type Area,
  type Log,
  reportForm,
  emptyForm,
  canOpen,
  reportContext,
  reportBody,
  reportPreview,
  titleLimit,
  descriptionLimit,
  markdownLimit,
  summary,
} from '@pitter/recovery'
import { useI18n } from '../i18n/index.js'

export const ReportSource = createContext<{
  reports?: ReportClient
  hosts: () => HostSummary[]
  tab: () => Area | undefined
} | null>(null)

export function BugReport({
  area,
  hosts,
  version,
  log,
}: {
  area: Area | 'settings'
  hosts?: HostSummary[]
  version?: string
  log: Log
}) {
  const source = useContext(ReportSource)
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [form, dispatch] = useReducer(reportForm, emptyForm)
  const { title, text, editing, preview } = form
  const field = editing ? 'report.markdown' : 'report.description'
  function review() {
    const desktop = window.pitter
    const body = editing
      ? text
      : reportBody(
          text,
          reportContext(
            desktop?.appVersion ?? version ?? release.version,
            desktop?.platform ?? 'web',
            desktop ? 'desktop' : 'web',
            desktop?.remote ?? !desktop,
            area,
            log,
            hosts ?? source?.hosts(),
            source?.tab(),
          ),
        )
    dispatch({ preview: reportPreview(title, body) })
  }
  if (!open)
    return (
      <button className="ui-btn small" onClick={() => setOpen(true)}>
        {t('report.start')}
      </button>
    )
  return (
    <section style={{ display: 'grid', gap: 10, minWidth: 0, overflowWrap: 'anywhere' }}>
      <div className="prefs-title">
        <h3>{t('report.start')}</h3>
        <button
          className="ui-btn small"
          onClick={() => {
            dispatch('reset')
            setOpen(false)
          }}
        >
          {t('report.cancel')}
        </button>
      </div>
      {!preview ? (
        <>
          <label>
            {t('report.title')}
            <input
              className="ui-input"
              autoComplete="off"
              spellCheck={false}
              maxLength={titleLimit}
              value={title}
              onChange={(e) => dispatch({ title: e.target.value })}
            />
          </label>
          <label>
            {t(field)}
            <textarea
              className="ui-input"
              rows={editing ? 10 : 5}
              autoComplete="off"
              spellCheck={false}
              maxLength={editing ? markdownLimit : descriptionLimit}
              placeholder={t('report.hint')}
              value={text}
              onChange={(e) => dispatch({ text: e.target.value })}
            />
          </label>
          <button className="ui-btn small" disabled={!title.trim() || !text.trim()} onClick={review}>
            {t('report.preview')}
          </button>
        </>
      ) : (
        <>
          <strong>{preview.title}</strong>
          <pre
            className="report-preview"
            style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: '35vh', overflow: 'auto' }}
            tabIndex={0}
          >
            {preview.body}
          </pre>
          <p>
            {t('report.masked')} {summary(preview.counts, t) || '0'}
          </p>
          <button className="ui-btn small" onClick={() => dispatch('edit')}>
            {t('report.edit')}
          </button>
          <p className="ui-hint">{t('report.warning')}</p>
          <p className="ui-hint">{t('report.attachment')}</p>
          {preview.long && <p className="ui-hint">{t('report.long')}</p>}
          <button
            className="ui-btn small"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(preview.body)
                dispatch({ copied: preview })
              } catch {
                dispatch('failed')
              }
            }}
          >
            {t(form.copied === preview ? 'report.copied' : 'report.copy')}
          </button>
          {form.failed && preview.long && (
            <button className="ui-btn small" onClick={() => dispatch({ copied: preview })}>
              {t('report.manual')}
            </button>
          )}
          {form.failed && <p role="alert">{t('report.failed')}</p>}
          <label>
            <input type="checkbox" checked={form.consent} onChange={() => dispatch('consent')} /> {t('report.consent')}
          </label>
          <button
            className="ui-btn small"
            disabled={!canOpen(form)}
            onClick={() => {
              if (canOpen(form)) openLink(preview.url)
            }}
          >
            {t('report.open')}
          </button>
          {form.consent && source?.reports && <GitHubAccount client={source.reports} preview={preview} />}
        </>
      )}
    </section>
  )
}
