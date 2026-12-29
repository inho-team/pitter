import { ActionButton } from '../theme/ActionButton.js'
import { layers } from '../theme/layers.js'
import { calendarTrigger, ticketKey } from '@pitter/protocol'
import type { ScheduleItem } from '@pitter/protocol'
import { useState } from 'react'
import { useI18n } from '../i18n/index.js'
import { DialogFrame } from '../theme/DialogFrame.js'
import { TextArea, TextInput } from '../theme/field.js'
import { Select, Suggest } from '../theme/pick.js'
import { DateField, TimeInput } from '../theme/when.js'
import { Automation } from './Automation.js'
import type { ScheduleModel } from './use-schedule.js'

/** Comma-separated tags. Keeps the raw text so commas and spaces survive while typing. */
function Tags(p: { value: string[] | undefined; disabled: boolean; onChange(tags: string[]): void }) {
  const { t } = useI18n()
  const [text, setText] = useState(() => p.value?.join(', ') ?? '')
  return (
    <TextInput
      label={t('cal.tags')}
      placeholder={t('cal.tagHint')}
      disabled={p.disabled}
      value={text}
      onChange={(v) => {
        setText(v)
        const names = v.split(',').map((x) => x.trim().replace(/^#/, ''))
        p.onChange([...new Set(names.filter(Boolean))])
      }}
    />
  )
}

function eventFields(model: ScheduleModel, draft: ScheduleItem) {
  const { t, external, setExternal, google, existing, off, patch } = model
  return (
    <>
      {!draft.id && google.connected && (
        <Select
          label={t('cal.destination')}
          value={external ? 'google' : 'krill'}
          onChange={(v) => setExternal(v === 'google' ? 'new' : undefined)}
          options={[
            { value: 'krill', label: 'Pitter' },
            { value: 'google', label: t('cal.primary') },
          ]}
        />
      )}
      {existing && <strong>{t('cal.primary')}</strong>}
      {existing?.recurring && <p className="ui-hint">{t('cal.googleInstance')}</p>}
      {existing?.locked && (
        <p className="ui-hint">
          {t('cal.googleRead')} · {existing.date} – {existing.lastDate}
        </p>
      )}
      <TextInput
        label={t('ticket.title')}
        required
        autoFocus
        disabled={off}
        maxLength={200}
        value={draft.title}
        onChange={(title) => patch({ title })}
      />
      <div className="ui-pair">
        <DateField
          label={t('cal.date')}
          required
          disabled={off}
          value={draft.date}
          onChange={(date) =>
            patch({ date, ...(draft.repeat === 'once' && draft.done.length ? { done: [date] } : {}) })
          }
        />
        {!existing && (
          <Select
            label={t('cal.repeat')}
            disabled={off}
            value={draft.repeat}
            onChange={(repeat) => patch({ repeat })}
            options={(['once', 'daily', 'weekly', 'monthly'] as const).map((r) => ({
              value: r,
              label: t(`cal.${r}`),
            }))}
          />
        )}
      </div>
      <div className="ui-pair">
        <TimeInput
          label={t('cal.start')}
          disabled={off}
          value={draft.time}
          onChange={(time) => patch(time ? { time } : { time: '', end: '', alert: false })}
        />
        <TimeInput
          label={t('cal.end')}
          disabled={off || !draft.time}
          after={draft.time}
          value={draft.end}
          onChange={(end) => patch({ end })}
        />
      </div>
    </>
  )
}

function eventOptions(model: ScheduleModel, draft: ScheduleItem, zone: string) {
  const { t, tickets, teams, members, workflows, runs, external, options, off, patch } = model
  return (
    <>
      {!external && (
        <>
          <label className="ui-check">
            <input
              type="checkbox"
              disabled={off || !draft.time}
              checked={draft.alert}
              onChange={(e) => patch({ alert: e.target.checked })}
            />
            {t('cal.alarm')}
          </label>
          {draft.id && draft.repeat !== 'once' && <p className="ui-hint">{t('cal.series')}</p>}
          <Select
            label={t('cal.link')}
            disabled={off}
            value={draft.ticketId}
            onChange={(ticketId) => patch({ ticketId })}
            options={[
              { value: '', label: t('cal.personal') },
              ...(draft.ticketId && !tickets.some((k) => k.id === draft.ticketId)
                ? [{ value: draft.ticketId, label: t('cal.missing') }]
                : []),
              ...tickets.map((k) => ({ value: k.id, label: `${ticketKey(k)} · ${k.title}` })),
            ]}
          />
          <Automation
            teams={teams}
            members={members}
            draft={draft}
            workflows={workflows}
            runs={runs}
            zone={zone}
            disabled={off}
            patch={patch}
          />
          <div className="ui-pair">
            <Suggest
              label={t('cal.list')}
              disabled={off}
              maxLength={40}
              value={draft.list ?? ''}
              options={options.filter((x) => !x.startsWith('#'))}
              onChange={(list) => patch({ list })}
            />
            <Tags disabled={off} value={draft.tags} onChange={(tags) => patch({ tags })} />
          </div>
        </>
      )}
      <TextArea
        label={t('cal.note')}
        disabled={off}
        maxLength={4000}
        value={draft.note}
        onChange={(note) => patch({ note })}
      />
    </>
  )
}

export function scheduleEditor(model: ScheduleModel) {
  const { t, workflows, data, draft, busy, error, setError, external, existing, save, saveGoogle, cancel } = model
  return (
    data &&
    draft && (
      <DialogFrame
        title={draft.id ? t('cal.title') : t('cal.new')}
        maxWidth={560}
        zIndex={layers.modal}
        onClose={cancel}
        alert={error}
        footer={
          <>
            {draft.id && !existing?.locked && (
              <ActionButton
                type="button"
                disabled={busy}
                variant="danger"
                style={{ marginRight: 'auto' }}
                onClick={() => {
                  const target = existing ?? data.items.find((item) => item.id === draft.id)
                  if (!target || !draft.id) return
                  const date = model.format(new Date(target.date), { dateStyle: 'long' })
                  const key = existing
                    ? 'cal.googleDelete'
                    : target.repeat === 'once'
                      ? 'cal.confirm'
                      : 'cal.confirmSeries'
                  if (!window.confirm(t(key, { title: target.title, date }))) return
                  if (existing) void saveGoogle(true)
                  else void save({ revision: data.revision, remove: draft.id })
                }}
              >
                {t('cal.delete')}
              </ActionButton>
            )}
            <ActionButton type="button" onClick={cancel}>
              {t('add.cancel')}
            </ActionButton>
            {!existing?.locked && (
              <ActionButton
                form="sc-form"
                variant="primary"
                // Rejects both an empty date and one with a half-typed year (0202-12-26).
                disabled={busy || !draft.title.trim() || draft.date < '1000'}
              >
                {external
                  ? t('cal.googleSave')
                  : t(draft.workflowId || draft.memberId ? 'cal.automationSave' : 'member.save')}
              </ActionButton>
            )}
          </>
        }
      >
        <form
          id="sc-form"
          className="ui-form"
          onSubmit={(e) => {
            e.preventDefault()
            if (external) {
              void saveGoogle()
              return
            }
            if (draft.end && draft.end <= draft.time) {
              setError(t('cal.invalid'))
              return
            }
            if ((draft.workflowId || draft.memberId) && !draft.time) {
              setError(t('cal.noTime'))
              return
            }
            if (
              draft.workflowId &&
              !workflows.some((w) => w.id === draft.workflowId && calendarTrigger(w, draft.ticketId, draft.time))
            ) {
              setError(t('cal.unavailable'))
              return
            }
            if (draft.tags && (draft.tags.length > 12 || draft.tags.some((tag) => tag.length > 32))) {
              setError(t('cal.tagError'))
              return
            }
            void save({ revision: data.revision, item: draft })
          }}
        >
          {eventFields(model, draft)}
          {eventOptions(model, draft, data.zone)}
        </form>
      </DialogFrame>
    )
  )
}
