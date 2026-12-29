import { useEffect, useState } from 'react'
import { calendarDay, occurs, type CalendarEvent, type MailBriefing, type ScheduleItem } from '@pitter/protocol'
import type { PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'

type Props = { store: PitterStore }

function Inbox({ store, box }: Props & { box: MailBriefing }) {
  const { lang, t } = useI18n()
  const [allowed, setAllowed] = useState(box.aiSubjects)
  const [busy, setBusy] = useState(false)
  const [summary, setSummary] = useState('')
  const client = store.client.mail
  async function change(next?: boolean) {
    setBusy(true)
    setSummary('')
    try {
      if (next === undefined) setSummary((await client.summarize(box.id, lang)).text)
      else setAllowed(!!(await client.update(box.id, { aiSubjects: next })).aiSubjects)
    } catch (e) {
      store.notify(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div style={{ borderInlineStart: '3px solid ' + box.color, paddingInlineStart: 10 }}>
      <strong>
        {box.label} · {t('mail.unread')} {box.unread ?? t('assistant.unavailable')}
      </strong>
      {box.recent.map(({ subject, from, at }, i) => (
        <div key={i}>
          <bdi>{subject || t('mail.noSubject')}</bdi> ·{' '}
          <small>
            <bdi>{from.name || from.address}</bdi> ·{' '}
            {new Date(at).toLocaleString(lang, { dateStyle: 'short', timeStyle: 'short' })}
          </small>
        </div>
      ))}
      <label>
        <input type="checkbox" checked={allowed} disabled={busy} onChange={(e) => void change(e.target.checked)} />{' '}
        {t('assistant.allowSubjects')}
      </label>
      {allowed && !!box.recent.length && (
        <button type="button" className="ui-btn" disabled={busy} onClick={() => void change()}>
          {t('assistant.summarize')}
        </button>
      )}
      {summary && <p>{summary}</p>}
    </div>
  )
}

function MailSection({ store }: Props) {
  const { t } = useI18n()
  const [boxes, setBoxes] = useState<MailBriefing[] | null>()
  useEffect(() => {
    let live = true
    store.client.mail.briefing().then(
      (value) => {
        if (live) setBoxes(value)
      },
      () => {
        if (live) setBoxes(null)
      },
    )
    return () => {
      live = false
    }
  }, [store])
  if (boxes === null) return <span>{t('mail.unavailableText')}</span>
  if (!boxes) return <span>{t('quick.loading')}</span>
  return (
    <>
      <div>
        <button type="button" className="ui-btn" onClick={() => store.openView('mail', t('mail.title'))}>
          {t('assistant.openMail')}
        </button>
      </div>
      {!boxes.length && t('mail.none')}
      {boxes.map((box) => (
        <Inbox key={box.id} store={store} box={box} />
      ))}
    </>
  )
}

function Agenda({ store }: Props) {
  const { t } = useI18n()
  const [schedule, setSchedule] = useState<{ day: string; items: ScheduleItem[] } | null>()
  const [events, setEvents] = useState<CalendarEvent[] | null | 'disconnected'>()
  useEffect(() => {
    let live = true
    const { calendar, schedule } = store.client
    async function load() {
      const snapshot = await schedule.list()
      if (!live) return
      const day = new Date().toLocaleDateString('sv-SE', { timeZone: snapshot.zone })
      const items = snapshot.items.filter((x) => occurs(x, day)).sort((a, b) => a.time.localeCompare(b.time))
      setSchedule({ day, items })
      const connected = (await calendar.status()).connected
      const today = connected ? calendarDay(await calendar.list(day.slice(0, 7)), day) : 'disconnected'
      if (live) setEvents(today)
    }
    void load().catch(() => {
      if (live) {
        setSchedule((s) => s ?? null)
        setEvents(null)
      }
    })
    return () => {
      live = false
    }
  }, [store])
  if (!schedule) return <span>{t(schedule === null ? 'assistant.unavailable' : 'quick.loading')}</span>
  const { day, items } = schedule
  return (
    <>
      <strong>
        Pitter · {day} · {items.length}
      </strong>
      {items.map((x) => (
        <div key={x.id}>
          {x.time || t('assistant.allDay')} · {x.title} {x.done.includes(day) && <small>✓ {t('assistant.done')}</small>}
        </div>
      ))}
      {Array.isArray(events) ? (
        <>
          <strong>Google Calendar · {events.length}</strong>
          {events.map((e) => (
            <div key={e.id}>
              {e.date < day ? t('assistant.ongoing') : e.time || t('assistant.allDay')} · {e.title}
            </div>
          ))}
        </>
      ) : (
        <span>
          {events === 'disconnected'
            ? t('assistant.disconnected')
            : 'Google Calendar · ' + t(events === null ? 'assistant.unavailable' : 'quick.loading')}
        </span>
      )}
    </>
  )
}

export function TodayCard({ store }: Props) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [revision, setRevision] = useState(0)
  return (
    <details
      onToggle={(e) => setOpen(e.currentTarget.open)}
      style={{
        margin: '6px 12px',
        padding: '8px 12px',
        border: '1px solid var(--line)',
        borderRadius: 12,
        fontSize: 13,
        maxHeight: '36%',
        overflow: 'auto',
        flexShrink: 0,
        overflowWrap: 'anywhere',
      }}
    >
      <summary style={{ cursor: 'pointer', fontWeight: 600 }}>{t('assistant.today')}</summary>
      {open && (
        <div key={revision} style={{ display: 'grid', gap: 8, marginTop: 8 }}>
          <div>
            <button type="button" className="ui-btn" onClick={() => setRevision((r) => r + 1)}>
              {t('panel.refresh')}
            </button>
          </div>
          <Agenda store={store} />
          <MailSection store={store} />
        </div>
      )}
    </details>
  )
}
