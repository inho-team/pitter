import { Avatar } from './AgentsPanel.js'
import { activityProfiles, messageProfiles } from './notification-profiles.js'
import { PanelTabs } from './PanelTabs.js'
import { openThread } from './pending-requests.js'
import { useEffect, useRef, useState, type RefObject, type KeyboardEvent } from 'react'
import {
  ACTIVITY_LIMIT,
  ACTIVITY_TTL,
  type ActivityEvent,
  type AgentSummary,
  type ChannelMessage,
  type Member,
} from '@pitter/protocol'
import { isSshHost, sshHostOf } from '../api/terminal-id.js'
import { usePitter } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { relativeTime } from '../git/CommitGraph.js'
import { resolveNotification } from '../pwa/open-space.js'
import {
  AgentIcon,
  BellIcon,
  CheckIcon,
  CloseIcon,
  GearIcon,
  GlobeIcon,
  TerminalIcon,
  ClockIcon,
} from '../theme/icons.js'
import type { AppModel } from './app/model.js'
import { EmptyState } from './EmptyState.js'
import { timeline } from './activity-timeline.js'
import './notifications.css'

function target(model: AppModel, event: ActivityEvent, session?: AgentSummary) {
  const { store, selectTarget } = model
  const { approvalId, hostId, terminalId, runId, space, assistant, worktreeId } = event
  if (approvalId && event.kind === 'approval') {
    const open = resolveNotification(store, { approvalId }, model.rooms.data)
    if (open) return open
  }
  if (session)
    return (
      resolveNotification(store, session, model.rooms.data) ??
      (() => {
        selectTarget({ hostId: session.hostId, worktreeId: session.worktreeId })
        store.attachAgent(session.hostId, session.sessionId)
      })
    )
  if (space) return resolveNotification(store, { space })
  if (runId) return resolveNotification(store, { run: runId }, model.rooms.data)
  if (assistant) return resolveNotification(store, { assistant })
  if (hostId && terminalId) return resolveNotification(store, { hostId, terminalId })
  if (hostId && worktreeId && store.hasWorktree({ hostId, worktreeId }))
    return () => model.chooseChannel({ hostId, worktreeId })
}

function sessionTitle(model: AppModel, session: AgentSummary) {
  if (isSshHost(session.hostId)) {
    const server = model.servers.find((c) => sshHostOf(c.id) === session.hostId)
    if (!server || (server.production && model.usage.settings.notify.level === 'minimal')) return session.agent
  }
  return session.title || session.agent
}

function workspace(model: AppModel, hostId?: string, worktreeId?: string) {
  if (!hostId || !worktreeId) return
  for (const repo of model.trees[hostId] ?? []) {
    const tree = repo.worktrees.find((w) => w.id === worktreeId)
    if (tree) return model.t('activity.project', { name: repo.name, folder: tree.displayName })
  }
}

function icon(kind: ActivityEvent['kind']) {
  switch (kind) {
    case 'approved':
    case 'answered':
    case 'done':
    case 'workDone':
    case 'prPassed':
      return CheckIcon
    case 'denied':
    case 'failed':
    case 'prChecks':
    case 'canceled':
      return CloseIcon
    case 'bell':
      return TerminalIcon
    case 'approval':
    case 'inbox':
    case 'needsYou':
      return ClockIcon
    default:
      return BellIcon
  }
}

function Row({
  title,
  detail,
  at,
  now,
  open,
  Icon,
  unread,
  profiles = [],
}: {
  profiles?: Member[]
  title: string
  detail?: string | undefined
  at?: number | undefined
  now: number
  open: (() => void) | undefined
  Icon: typeof BellIcon
  unread?: boolean
}) {
  const { t, lang } = useI18n()
  const content = (
    <>
      <span className="activity-avatar" aria-hidden="true" title={profiles.map((m) => m.name).join(', ') || undefined}>
        {profiles.length ? (
          profiles.map((m) => (
            <Avatar key={m.id} m={m} size={profiles.length > 1 ? 23 : 32} font={profiles.length > 1 ? 11 : 14} />
          ))
        ) : (
          <Icon size={18} />
        )}
      </span>
      <strong>
        {unread && <span className="sr-only">{t('rail.unread')} </span>}
        {title}
      </strong>
      {detail && <small>{detail}</small>}
      {at !== undefined && at <= now && new Date(at).getFullYear() > 1970 && (
        <time title={new Date(at).toLocaleString(lang)}>
          {at >= now - ACTIVITY_TTL ? relativeTime(t, at, now) : new Date(at).toLocaleDateString(lang)}
        </time>
      )}
    </>
  )
  return open ? (
    <button className="activity-row" data-unread={unread || undefined} onClick={open}>
      {content}
    </button>
  ) : (
    <div className="activity-row" data-unread={unread || undefined}>
      {content}
    </div>
  )
}

function Recent(p: { model: AppModel; event: ActivityEvent; now: number; unread: boolean }) {
  const { model, event, now, unread } = p
  const { t, allSessions, browserSpaces, runs, workflows, opening, setOverview } = model
  const session = allSessions.find((s) => s.hostId === event.hostId && s.sessionId === event.sessionId)
  const space = browserSpaces.find((s) => s.id === event.space)
  const run = runs.find((r) => r.id === event.runId)
  const flow = run && workflows.find((w) => w.id === run.workflowId)
  const title =
    (session && sessionTitle(model, session)) ||
    space?.name ||
    (flow && run && `${flow.name} #${run.number}`) ||
    workspace(model, event.hostId, event.worktreeId)
  const result = t(`activity.${event.kind}`)
  const open = target(model, event, session)
  return (
    <Row
      title={title || result}
      detail={title ? result : undefined}
      at={event.at}
      now={now}
      Icon={icon(event.kind)}
      unread={unread}
      profiles={activityProfiles(model, event)}
      open={
        open &&
        opening(() => {
          setOverview(false)
          open()
        })
      }
    />
  )
}

function navigate(e: KeyboardEvent<HTMLDivElement>, model: AppModel) {
  if (e.key === 'Escape') {
    e.stopPropagation()
    model.setNotificationsOpen(false)
    model.notificationBell.current?.focus()
    return
  }
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
  e.preventDefault()
  e.stopPropagation()
  const rows = Array.from(e.currentTarget.querySelectorAll('button'))
  const index = rows.findIndex((b) => b === e.target)
  rows[(index + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length]?.focus()
}

export function NotificationBell({
  buttonRef,
  count,
  open,
  onClick,
}: {
  buttonRef: RefObject<HTMLButtonElement | null>
  count: number
  open: boolean
  onClick: () => void
}) {
  const { t } = useI18n()
  return (
    <button
      ref={buttonRef}
      className="notification-bell"
      aria-label={count ? t('header.needsYou', { count }) : t('rail.openNotifications')}
      title={t('rail.notifications')}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-controls={open ? 'notification-panel' : undefined}
      onClick={onClick}
    >
      <BellIcon size={19} stroke={1.75} />
      {count > 0 && <span className="rail-badge">{count > 99 ? '99+' : count}</span>}
    </button>
  )
}

function PendingNotifications({
  model,
  now,
  events,
}: {
  model: AppModel
  now: number
  events: readonly ActivityEvent[]
}) {
  const { store, t, allSessions, pendingSessions, waiting, opening, setOverview } = model
  return (
    <>
      {!model.inboxCount && <EmptyState title={t('rail.needsNone')}>{t('activity.hint')}</EmptyState>}
      {model.pending.requests.map((request) => (
        <Row
          key={'approval-' + request.id}
          title={t('approval.review')}
          detail={request.summary}
          at={
            allSessions.find((s) => s.hostId === request.session?.hostId && s.sessionId === request.session.sessionId)
              ?.updatedAt
          }
          now={now}
          Icon={BellIcon}
          profiles={activityProfiles(model, {
            ...request.session,
            channelRunId: request.channelRunId,
            runId: request.run,
          })}
          open={opening(() => {
            setOverview(false)
            resolveNotification(store, { approvalId: request.id }, model.rooms.data)?.()
          })}
        />
      ))}
      {model.pending.decisions.map((run) => (
        <Row
          key={'run-' + run.id}
          title={run.need?.prompt || t('room.waiting')}
          at={run.startedAt}
          now={now}
          Icon={ClockIcon}
          profiles={activityProfiles(model, { runId: run.id })}
          open={opening(() => {
            setOverview(false)
            resolveNotification(store, { run: run.id }, model.rooms.data)?.()
          })}
        />
      ))}
      {model.pending.threads.map((msg) => (
        <Row
          key={'thread-' + msg.id}
          title={msg.name || t('room.waiting')}
          detail={model.usage.settings.notify.level === 'minimal' ? undefined : msg.text}
          at={msg.at}
          now={now}
          Icon={AgentIcon}
          profiles={messageProfiles(model, msg)}
          open={opening(() => {
            setOverview(false)
            openThread(store, msg)
          })}
        />
      ))}
      {pendingSessions.map((s) => (
        <Row
          key={JSON.stringify([s.hostId, s.sessionId])}
          title={sessionTitle(model, s)}
          detail={[workspace(model, s.hostId, s.worktreeId), s.agent].filter(Boolean).join(' · ')}
          at={s.updatedAt}
          now={now}
          Icon={AgentIcon}
          profiles={activityProfiles(model, s)}
          open={opening(() => {
            setOverview(false)
            resolveNotification(store, s, model.rooms.data)?.()
          })}
        />
      ))}
      {waiting.map((s) => (
        <Row
          key={s.id}
          title={s.name}
          detail={s.who}
          at={events.find((e) => e.space === s.id && e.kind === 'needsYou')?.at ?? s.last?.at}
          now={now}
          Icon={GlobeIcon}
          open={opening(() => {
            setOverview(false)
            store.openSpace(s.id)
          })}
        />
      ))}
    </>
  )
}

export function NotificationsPanel({ model }: { model: AppModel }) {
  const { store, t, allSessions, runs, opening, openSettings } = model
  const { lang } = useI18n()
  const events = usePitter(store, (s) => s.activity)
  const [now, setNow] = useState(Date.now)
  const [filter, pick] = useState<'all' | 'unread' | 'pending'>('all')
  const key = 'pitter.activity.read.v1'
  const [read, mark] = useState<Set<string>>(() => {
    try {
      const ids = JSON.parse(localStorage.getItem(key) ?? '[]')
      return new Set(Array.isArray(ids) ? ids : [])
    } catch {
      return new Set()
    }
  })
  const [limit, setLimit] = useState(50)
  const root = useRef<HTMLDivElement>(null)
  const { notificationBell, setNotificationsOpen } = model
  useEffect(() => {
    function outside(e: Event) {
      const target = e.target as Node
      if (!root.current?.contains(target) && !notificationBell.current?.contains(target)) setNotificationsOpen(false)
    }
    document.addEventListener('click', outside, true)
    document.addEventListener('focusin', outside, true)
    return () => {
      document.removeEventListener('click', outside, true)
      document.removeEventListener('focusin', outside, true)
    }
  }, [notificationBell, setNotificationsOpen])
  useEffect(() => {
    root.current?.querySelector<HTMLButtonElement>('button.activity-row,button.activity-action')?.focus()
    const timer = setInterval(() => setNow(Date.now()), 60000)
    return () => clearInterval(timer)
  }, [])
  const recent = timeline(events, runs, allSessions, now)
  const items = notificationItems(recent, model.rooms.data.messages, now)
  const rows = items.filter((x) => filter === 'all' || !read.has(x.id))
  function remember(id?: string) {
    const next = new Set(items.filter((x) => !id || x.id === id || read.has(x.id)).map((x) => x.id))
    mark(next)
    try {
      localStorage.setItem(key, JSON.stringify([...next]))
    } catch {
      store.notify(t('space.saveFailed'))
    }
  }
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  function date(at: number) {
    const day = new Date(at)
    if (day.toDateString() === new Date(now).toDateString()) return t('activity.today')
    if (day.toDateString() === yesterday.toDateString()) return t('git.yesterday')
    return day.toLocaleDateString(lang, { month: 'short', day: 'numeric' })
  }
  return (
    <div
      ref={root}
      id="notification-panel"
      role="dialog"
      aria-label={t('rail.notifications')}
      className="activity-panel"
      onKeyDown={(e) => navigate(e, model)}
      onClick={(e) => {
        if ((e.target as Element).closest('button.activity-row')) setNotificationsOpen(false)
      }}
    >
      <PanelTabs<'all' | 'unread' | 'pending'>
        tabs={[
          { id: 'all', label: t('rail.all') },
          { id: 'unread', label: t('rail.unread') },
          {
            id: 'pending',
            label: model.inboxCount ? t('header.needsYou', { count: model.inboxCount }) : t('rail.pending'),
          },
        ]}
        active={filter}
        onPick={(id) => {
          pick(id)
          setLimit(50)
        }}
      />
      <div className="activity-scroll">
        {filter !== 'unread' && <PendingNotifications model={model} now={now} events={events} />}
        {filter !== 'pending' && (
          <>
            {filter === 'unread' && rows.length > 0 && (
              <button className="activity-action" onClick={() => remember()}>
                {t('rail.mark')}
              </button>
            )}
            <div className="workspace-heading">
              <h2>{t('activity.recent')}</h2>
            </div>
            {!rows.length && <EmptyState>{t(filter === 'unread' ? 'rail.caughtUp' : 'activity.empty')}</EmptyState>}
            {rows.slice(0, limit).map(({ event, id }, i) => (
              <div key={id} onClickCapture={() => remember(id)}>
                {rows.length > 1 && (!i || date(rows[i - 1]!.event.at) !== date(event.at)) && <h3>{date(event.at)}</h3>}
                {'roomId' in event ? (
                  <Row
                    title={event.name}
                    detail={model.usage.settings.notify.level === 'minimal' ? undefined : event.text}
                    at={event.at}
                    now={now}
                    Icon={AgentIcon}
                    unread={!read.has(id)}
                    profiles={messageProfiles(model, event)}
                    open={() => {
                      model.openRoom(event.roomId)
                      const tab = store.get().activeTabId
                      if (tab && event.threadId !== event.id) store.showThread(tab, event.threadId)
                    }}
                  />
                ) : (
                  <Recent model={model} event={event} now={now} unread={!read.has(id)} />
                )}
              </div>
            ))}
            {rows.length > limit && (
              <button className="activity-action" onClick={() => setLimit(limit + 50)}>
                {t('activity.more')}
              </button>
            )}
          </>
        )}
      </div>
      <button
        className="activity-action"
        onClick={opening(() => {
          setNotificationsOpen(false)
          openSettings('notifications')
        })}
      >
        <GearIcon size={16} />
        {t('activity.settings')}
      </button>
    </div>
  )
}

function notificationItems(recent: ActivityEvent[], messages: ChannelMessage[], now: number) {
  // Preserve focus when a live event is prepended, even with multiple identical events per millisecond.
  const occurrences = new Map<string, number>()
  function rowKey(event: ActivityEvent) {
    const id = JSON.stringify(event)
    const occurrence = occurrences.get(id) ?? 0
    occurrences.set(id, occurrence + 1)
    return id + occurrence
  }
  const replies = messages.filter((m) => m.author !== null && m.at > now - ACTIVITY_TTL)
  return [
    ...recent.map((event) => ({ event, id: rowKey(event) })),
    ...replies.map((event) => ({ event, id: 'reply:' + event.id })),
  ]
    .sort((a, b) => b.event.at - a.event.at)
    .slice(0, ACTIVITY_LIMIT)
}
