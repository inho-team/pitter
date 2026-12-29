import { errorMessage } from '../api/api-failure.js'
import { displayWorkflow } from '../workflow/template-labels.js'
import { occurs, quickEvent } from '@pitter/protocol'
import type { ScheduleItem, CalendarEvent, ScheduleSnapshot, ScheduleChange } from '@pitter/protocol'
import { useEffect, useState, useRef } from 'react'
import { usePitter, type PitterStore } from '../api/store.js'
import { ApiFailure } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { useGoogle, googleError } from './Google.js'
import { type View } from './Planner.js'

const todayIn = (timeZone?: string) => new Date().toLocaleDateString('sv-SE', { timeZone })
export const blank = (date: string): ScheduleItem => ({
  date,
  title: '',
  time: '',
  end: '',
  note: '',
  alert: false,
  repeat: 'once',
  ticketId: '',
  done: [],
})
export type Props = {
  store: PitterStore
  /** When given, the calendar opens as a dialog (phone). Otherwise it fills its tab. */
  close?(): void
  /** Whether the tab is the one on screen. */
  active?: boolean
  openTicket(id: string): void
  onAutomations?: (() => void) | undefined
}
function useScheduleData({ store, close, active = true, openTicket, onAutomations }: Props) {
  const { lang, t } = useI18n()
  const tickets = usePitter(store, (s) => s.tickets)
  const teams = usePitter(store, (s) => s.teams)
  const members = usePitter(store, (s) => s.members)
  const workflows = usePitter(store, (s) => s.workflows).map((w) => displayWorkflow(lang, w, members))
  const runs = usePitter(store, (s) => s.runs)
  const [data, setData] = useState<ScheduleSnapshot>()
  const [day, setDay] = useState(todayIn())
  const [filter, setFilter] = useState<'all' | 'personal' | 'tickets' | 'agent'>('all')
  const [draft, setDraft] = useState<ScheduleItem>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [view, setView] = useState<View>('month')
  const [quick, setQuick] = useState('')
  const [group, setGroup] = useState('')
  const [search, setSearch] = useState('')
  /** Reload as soon as the user comes back from another tab. */
  const shown = useRef(active)
  const draggedRef = useRef<ScheduleItem | null>(null)
  const api = store.client.schedule
  const [external, setExternal] = useState<CalendarEvent | 'new'>()
  const google = useGoogle(store.client.calendar, day.slice(0, 7), !!draft || busy || !active)
  const existing = external && external !== 'new' ? external : undefined
  const allItems = [...(data?.items ?? []), ...google.items]
  useEffect(() => {
    let live = true
    api
      .list()
      .then((s) => {
        if (live) {
          setData(s)
          setDay(todayIn(s.zone))
        }
      })
      .catch(() => {
        if (live) setError(t('cal.error'))
      })
    return () => {
      live = false
    }
  }, [api, retry, t])
  const today = todayIn(data?.zone)
  const date = new Date(day)
  useEffect(() => {
    const back = active && !shown.current
    shown.current = active
    if (draft || busy || !data || !active) return
    let live = true
    const reload = () => {
      if (document.hidden) return
      void api
        .list()
        .then((next) => {
          if (live) setData((old) => (old && next.revision > old.revision ? next : old))
        })
        .catch(() => {})
    }
    if (back) reload()
    const interval = setInterval(reload, 30000)
    window.addEventListener('focus', reload)
    return () => {
      live = false
      clearInterval(interval)
      window.removeEventListener('focus', reload)
    }
  }, [api, draft, busy, data, active])

  return {
    store,
    close,
    active,
    openTicket,
    onAutomations,
    lang,
    t,
    tickets,
    teams,
    members,
    workflows,
    runs,
    data,
    setData,
    day,
    setDay,
    filter,
    setFilter,
    draft,
    setDraft,
    busy,
    setBusy,
    error,
    setError,
    setRetry,
    view,
    setView,
    quick,
    setQuick,
    group,
    setGroup,
    search,
    setSearch,
    draggedRef,
    api,
    external,
    setExternal,
    google,
    existing,
    allItems,
    today,
    date,
  }
}

export function useSchedule(props: Props) {
  const base = useScheduleData(props)
  const {
    store,
    close,
    lang,
    t,
    workflows,
    data,
    setData,
    day,
    setDay,
    filter,
    setFilter,
    draft,
    setDraft,
    busy,
    setBusy,
    setError,
    setRetry,
    quick,
    setQuick,
    group,
    setGroup,
    search,
    setSearch,
    draggedRef,
    api,
    external,
    setExternal,
    google,
    existing,
    allItems,
    today,
  } = base
  const groups = (x: ScheduleItem) => [...(x.list ? [x.list] : []), ...(x.tags ?? []).map((tag) => '#' + tag)]
  const options = [...new Set(allItems.flatMap(groups))].sort()
  const term = search.trim().toLocaleLowerCase()
  const format = (d: Date, opts: Intl.DateTimeFormatOptions) => d.toLocaleDateString(lang, { ...opts, timeZone: 'UTC' })
  const visible = allItems
    .filter(
      (x) =>
        filter === 'all' ||
        (filter === 'agent'
          ? !!(x.workflowId || x.memberId)
          : filter === 'tickets'
            ? !!x.ticketId
            : !x.ticketId && !x.workflowId && !x.memberId),
    )
    .filter(
      (x) =>
        (!group || groups(x).includes(group)) &&
        [x.title, x.note, ...groups(x)].join(' ').toLocaleLowerCase().includes(term),
    )
    .sort((a, b) => a.time.localeCompare(b.time))
  const events = visible.filter((x) => occurs(x, day))
  const late =
    day === today
      ? visible.filter(
          (x) => !google.byId.has(x.id!) && x.repeat === 'once' && x.date < day && !x.done.includes(x.date),
        )
      : []
  const jobs =
    !group && (filter === 'all' || filter === 'agent')
      ? workflows
          .flatMap((w) =>
            w.on && w.name.toLocaleLowerCase().includes(term)
              ? w.nodes.flatMap((n) =>
                  n.kind === 'trigger.schedule' && typeof n.config.daily === 'string'
                    ? [{ w, time: n.config.daily, id: w.id + ':' + n.id }]
                    : [],
                )
              : [],
          )
          .sort((a, b) => a.time.localeCompare(b.time))
      : []
  const save = async (change: ScheduleChange, moved?: string) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const next = await api.save(change)
      setData(next)
      if (moved) setDay(moved)
      if (!next.items.some((x) => groups(x).includes(group))) setGroup('')
      if (draft && 'item' in change) {
        if (!draft.id || !occurs(draft, day)) setDay(draft.date)
        setFilter('all')
        setSearch('')
        setQuick('')
        setGroup('')
      }
      setDraft(undefined)
    } catch (e) {
      if (e instanceof ApiFailure && e.error.code === 'conflict') {
        setError(t('cal.conflict'))
        setDraft(undefined)
        setData(undefined)
        setRetry((n) => n + 1)
      } else setError(e instanceof Error ? errorMessage(e) : t('cal.error'))
    } finally {
      setBusy(false)
    }
  }
  const saveGoogle = async (remove = false) => {
    if (!draft || !external || busy || existing?.locked) return
    const { title, date, time, end, note, repeat } = draft
    if (!remove && time && (!end || end <= time)) {
      setError(t('cal.googleEnd'))
      return
    }
    const event = { title, date, time, end, note, repeat }
    setBusy(true)
    setError('')
    try {
      if (existing) {
        const { id, version } = existing
        await store.client.calendar.write(
          remove ? { type: 'delete', id, version } : { type: 'update', id, version, event },
        )
      } else await store.client.calendar.write({ type: 'create', event })
      setDraft(undefined)
      setExternal(undefined)
      setDay(date)
      setQuick('')
      setGroup('')
      setSearch('')
      setFilter('all')
      google.refresh()
    } catch (e) {
      setError(googleError(e, t))
    } finally {
      setBusy(false)
    }
  }
  const off = busy || !!existing?.locked
  const patch = (fields: Partial<ScheduleItem>) => setDraft((x) => x && { ...x, ...fields })
  const cancel = () => {
    if (!busy) {
      if (draft) {
        setExternal(undefined)
        setDraft(undefined)
        setError('')
      } else close?.()
    }
  }
  const preview = () => {
    const parsed = quickEvent(quick, today, day)
    if (!parsed) {
      setError(t('cal.parseError'))
      return
    }
    setError('')
    setDraft({ ...blank(day), ...parsed })
  }
  const move = (to: string) => {
    const from = draggedRef.current
    draggedRef.current = null
    if (!from || !data || from.repeat !== 'once' || from.date === to || !data.items.includes(from)) return
    void save({ revision: data.revision, item: { ...from, date: to, done: from.done.length ? [to] : [] } }, to)
  }

  return {
    ...base,
    groups,
    options,
    format,
    visible,
    events,
    late,
    jobs,
    save,
    saveGoogle,
    off,
    patch,
    cancel,
    preview,
    move,
  }
}

export type ScheduleModel = ReturnType<typeof useSchedule>
