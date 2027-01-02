import { CalendarPlus } from 'lucide-react'
import { EmptyState } from '../chrome/EmptyState.js'
import { PlusIcon } from '../theme/icons.js'
import { ActionButton } from '../theme/ActionButton.js'
import { SnoozeMenu } from '../team/ReminderControls.js'
import { scheduleEditor } from './ScheduleEditor.js'
import { blank, type Props, useSchedule, type ScheduleModel } from './use-schedule.js'
import { layers } from '../theme/layers.js'
import { ticketKey } from '@pitter/protocol'
import type { ScheduleItem } from '@pitter/protocol'
import { DialogFrame } from '../theme/DialogFrame.js'
import { Select } from '../theme/pick.js'
import './schedule.css'

import { Planner } from './Planner.js'

export function Schedule(props: Props) {
  const model = useSchedule(props)
  const { close, active, onAutomations, t, data, draft, error, setError, setRetry, google, cancel, view, setView } =
    model
  const retryButton = error && !data && (
    <ActionButton
      size="small"
      onClick={() => {
        setError('')
        setRetry((n) => n + 1)
      }}
    >
      {t('cal.retry')}
    </ActionButton>
  )
  const head = (
    <>
      <strong title={data?.zone}>{t('cal.title')}</strong>
      <nav className="ui-seg">
        {(['month', 'week', 'dailyView'] as const).map((v) => (
          <button key={v} aria-pressed={view === v} onClick={() => setView(v)}>
            {t(`cal.${v}`)}
          </button>
        ))}
      </nav>
      {/* The zone matters only when the schedule runs on a different clock from this device. */}
      <small>{data && data.zone !== Intl.DateTimeFormat().resolvedOptions().timeZone && data.zone}</small>
      {google.button}
      {onAutomations && (
        <ActionButton size="small" data-screen="automations" onClick={onAutomations}>
          {t('settings.openAutomations')}
        </ActionButton>
      )}
    </>
  )
  const list = scheduleList(model)
  const editor = scheduleEditor(model)
  if (close)
    return (
      editor || (
        <DialogFrame
          title={t('cal.title')}
          maxWidth={880}
          height={640}
          zIndex={layers.modal}
          onClose={cancel}
          alert={error}
          head={<div className="sc-head">{head}</div>}
          footer={retryButton}
        >
          {list}
        </DialogFrame>
      )
    )
  return (
    <>
      <section className="sc-pane" aria-label={t('cal.title')}>
        <header className="ui-head sc-head">{head}</header>
        {error && !draft && (
          <div role="alert" className="ui-alert">
            {error} {retryButton}
          </div>
        )}
        {list}
      </section>
      {active && editor}
    </>
  )
}

function eventRun(model: ScheduleModel, x: ScheduleItem, on: string, checked: boolean) {
  const { t, teams, members, workflows, runs, data } = model
  const member = members.find((m) => m.id === x.memberId) ?? teams.find((t) => 'team:' + t.id === x.memberId)
  const wf = workflows.find((w) => w.id === x.workflowId)
  const run =
    (x.workflowId || x.memberId) &&
    runs.find(
      (r) =>
        r.trigger === 'Calendar ' + x.id &&
        new Date(r.startedAt).toLocaleDateString('sv-SE', { timeZone: data!.zone }) === on,
    )
  return (
    <>
      {(x.workflowId || x.memberId) && (
        <small>
          <i className="agent" /> {member?.name ?? (wf?.on ? wf.name : t('cal.inactive'))} ·{' '}
          {run
            ? t(run.status === 'canceled' ? 'wf.run.canceled' : `wf.step.${run.status}`)
            : checked
              ? t('cal.skipped')
              : x.time}
        </small>
      )}
    </>
  )
}

function eventRow(model: ScheduleModel, x: ScheduleItem, on: string) {
  const {
    close,
    openTicket,
    t,
    tickets,
    data,
    day,
    setDraft,
    busy,
    setError,
    draggedRef,
    setExternal,
    google,
    groups,
    save,
  } = model
  const fromGoogle = google.byId.get(x.id!)
  if (fromGoogle)
    return (
      <div key={x.id} className="sc-row">
        <i className="google" />
        <button
          aria-label={x.title}
          onClick={() => {
            setError('')
            setExternal(fromGoogle)
            setDraft({
              ...x,
              title: fromGoogle.title,
              date: fromGoogle.date,
              time: fromGoogle.time,
              end: fromGoogle.end,
            })
          }}
        >
          <small>
            {x.time || t('cal.day')}
            {x.end ? ' – ' + x.end : ''} · Google
          </small>
          <span>{x.title}</span>
        </button>
      </div>
    )
  const checked = x.done.includes(on)
  const ticket = tickets.find((k) => k.id === x.ticketId)
  return (
    <div className="sc-row" key={x.id}>
      <input
        type="checkbox"
        aria-label={x.title}
        checked={checked}
        disabled={busy}
        onChange={() =>
          void save({
            revision: data!.revision,
            item: { ...x, done: checked ? x.done.filter((d) => d !== on) : [...x.done, on] },
          })
        }
      />
      <button
        draggable={!busy && x.repeat === 'once'}
        onDragStart={(e) => {
          draggedRef.current = x
          e.dataTransfer?.setData('text/plain', x.id!)
        }}
        onDragEnd={() => {
          draggedRef.current = null
        }}
        aria-label={x.title}
        onClick={() => {
          setError('')
          setDraft(x)
        }}
      >
        <small>
          {on !== day ? on + ' · ' : ''}
          {x.time || t('cal.day')}
          {x.end ? ' – ' + x.end : ''}
          {x.repeat !== 'once' ? ' · ' + t(`cal.${x.repeat}`) : ''}
        </small>
        <span style={{ textDecoration: checked ? 'line-through' : 'none' }}>{x.title}</span>
        {!!groups(x).length && <small>{groups(x).join(' · ')}</small>}
        {eventRun(model, x, on, checked)}
      </button>
      {x.id && (
        <SnoozeMenu
          target={'event:' + x.id}
          save={async (change) => {
            try {
              await model.store.personal(change)
              return true
            } catch (error) {
              model.store.notify(error)
              return false
            }
          }}
        />
      )}
      {ticket ? (
        <button
          title={ticket.title}
          onClick={() => {
            close?.()
            openTicket(ticket.id)
          }}
        >
          {ticketKey(ticket)}
        </button>
      ) : x.ticketId ? (
        <small>{t('cal.missing')}</small>
      ) : null}
    </div>
  )
}

function scheduleList(model: ScheduleModel) {
  const {
    t,
    runs,
    data,
    day,
    setDay,
    filter,
    setFilter,
    setDraft,
    setError,
    view,
    quick,
    setQuick,
    group,
    setGroup,
    search,
    setSearch,
    setExternal,
    google,
    today,
    date,
    options,
    format,
    visible,
    events,
    late,
    jobs,
    preview,
    move,
  } = model
  const row = (x: ScheduleItem, on: string) => eventRow(model, x, on)
  const newEvent = (
    <ActionButton
      variant="primary"
      aria-label={t('cal.new')}
      onClick={() => {
        setError('')
        setDraft(blank(day))
      }}
    >
      <PlusIcon size={14} />
      {t('cal.new')}
    </ActionButton>
  )
  return (
    data && (
      <div className="sc">
        {google.panel}
        <div className="sc-tools">
          <input
            className="ui-input"
            aria-label={t('cal.quick')}
            placeholder={t('cal.placeholder')}
            value={quick}
            maxLength={380}
            onChange={(e) => setQuick(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && quick.trim()) preview()
            }}
          />
          {quick.trim() ? (
            <ActionButton variant="primary" onClick={preview}>
              {t('cal.preview')}
            </ActionButton>
          ) : (
            newEvent
          )}
        </div>
        <div className={'sc-body sc-' + view + '-view'}>
          <section>
            <Planner day={day} today={today} view={view} setDay={setDay} visible={visible} jobs={jobs} move={move} />
            <div className="sc-filters">
              <Select
                aria-label={t('cal.filter')}
                value={filter}
                onChange={(next) => setFilter(next)}
                options={(['all', 'personal', 'tickets', 'agent'] as const).map((f) => ({
                  value: f,
                  label: t(f === 'tickets' ? 'right.tickets' : `cal.${f}`),
                  ...(f === 'all' ? {} : { icon: <i className={f} /> }),
                }))}
              />
              <input
                type="search"
                className="ui-input"
                aria-label={t('cal.search')}
                placeholder={t('cal.search')}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {options.length > 0 && (
                <Select
                  aria-label={t('cal.group')}
                  value={group}
                  onChange={setGroup}
                  options={[{ value: '', label: t('cal.group') }, ...options.map((x) => ({ value: x, label: x }))]}
                />
              )}
            </div>
            {events.some((x) => !google.byId.has(x.id!) && x.repeat === 'once') && (
              <small className="sc-hint">{t('cal.move')}</small>
            )}
          </section>
          <section>
            <nav>
              <strong>{format(date, { month: 'short', day: 'numeric', weekday: 'short' })}</strong>
              {google.connected && (
                <button
                  aria-label={t('cal.googleNew')}
                  onClick={() => {
                    setError('')
                    setExternal('new')
                    setDraft(blank(day))
                  }}
                >
                  + Google
                </button>
              )}
            </nav>
            {!events.length && !jobs.length && (
              <EmptyState layout="page" icon={<CalendarPlus aria-hidden="true" />} title={t('cal.empty')}>
                <span>{t('cal.emptyHint')}</span>
              </EmptyState>
            )}
            {events.map((x) => row(x, day))}
            {jobs.length > 0 && <h4>{t('cal.agent')}</h4>}
            {jobs.map(({ w, time, id }) => {
              const run = runs.find(
                (r) =>
                  r.workflowId === w.id &&
                  r.trigger === `Daily ${time}` &&
                  new Date(r.startedAt).toLocaleDateString('sv-SE', { timeZone: data.zone }) === day,
              )
              return (
                <div key={id} className="sc-row">
                  <i className="agent" />
                  <div>
                    <small>
                      {time} · {t('cal.daily')}{' '}
                      {run && t(run.status === 'canceled' ? 'wf.run.canceled' : `wf.step.${run.status}`)}
                    </small>
                    {w.name}
                  </div>
                </div>
              )
            })}
            {late.length > 0 && (
              <>
                <h4 className="danger">{t('cal.overdue')}</h4>
                {late.map((x) => row(x, x.date))}
              </>
            )}
          </section>
        </div>
      </div>
    )
  )
}
