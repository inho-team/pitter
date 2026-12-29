import type { TimelineChat, TimelineStep, TimelinePage } from '@pitter/protocol'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { HostsClient } from '../api/client/hosts-types.js'
import { useI18n, type Translate } from '../i18n/index.js'
import { ClockIcon, CloseIcon, KeyboardIcon, PickIcon } from '../theme/icons.js'
import { useEscape } from '../theme/useEscape.js'
import { StepImages } from './StepImages.js'
import './action-history.css'

type Api = NonNullable<HostsClient['computer']['timeline']>
const problem = (e: TimelineStep) => ['failed', 'not_verified', 'refused', 'stopped'].includes(e.result)
function action(e: TimelineStep, t: Translate) {
  return [
    t(`computer.act.${e.kind}`),
    e.target === 'masked' ? '••••' : e.target,
    e.chars !== undefined ? '•••• ' + t('computer.ask.chars', { n: e.chars }) : '',
  ]
    .filter(Boolean)
    .join(' ')
}
type Props = { api: Api; chat: TimelineChat; active: boolean }
export function ActionHistory({ api, chat, active }: Props) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [available, setAvailable] = useState(false)
  const [page, setPage] = useState<TimelinePage>()
  const [error, setError] = useState(false)
  const [version, refresh] = useState(0)
  const { hostId, sessionId } = chat
  useEffect(() => {
    let live = true,
      reading = false
    const read = async () => {
      if (!live || reading || document.hidden) return
      reading = true
      try {
        const data = await api.page({ hostId, sessionId }, open ? 200 : 1)
        if (live) {
          const events = data.events.filter((e) => e.chat.hostId === hostId && e.chat.sessionId === sessionId)
          setAvailable(events.length > 0)
          if (open) setPage({ ...data, events })
          setError(false)
        }
      } catch {
        if (live) setError(true)
      } finally {
        reading = false
      }
    }
    void read()
    const timer = open || active ? setInterval(read, open ? 2500 : 5000) : undefined
    document.addEventListener('visibilitychange', read)
    return () => {
      live = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', read)
    }
  }, [api, hostId, sessionId, open, active, version])
  if (!open && !available) return null
  return (
    <>
      <button
        className="audit-launch"
        onClick={() => {
          setPage(undefined)
          setOpen(true)
        }}
      >
        <ClockIcon size={16} />
        {t('timeline.title')}
      </button>
      {open &&
        createPortal(
          <TimelineDialog
            api={api}
            chat={chat}
            page={page}
            error={error}
            retry={() => refresh((v) => v + 1)}
            close={() => {
              setOpen(false)
              setPage(undefined)
            }}
          />,
          document.body,
        )}
    </>
  )
}

type Details = {
  api: Api
  chat: TimelineChat
  page: TimelinePage | undefined
  error: boolean
  retry: () => void
  close: () => void
}
function TimelineDialog(props: Details) {
  const { page, error, retry, close } = props
  const { t, lang } = useI18n()
  const [failures, setFailures] = useState(false)
  const [id, select] = useState<string>()
  const rows = (page?.events ?? []).filter((e) => !failures || problem(e))
  const current = rows.find((e) => e.id === id) ?? rows.at(-1)
  const at = current ? rows.indexOf(current) : -1
  const step = (n: number) => {
    const row = rows[at + n]
    if (row) select(row.id)
  }
  const x = useRef<number | undefined>(undefined)
  const focus = useRef<HTMLButtonElement>(null)
  const chosen = useRef<HTMLButtonElement>(null)
  useEscape(close)
  useEffect(() => {
    const previous = document.activeElement
    focus.current?.focus()
    return () => {
      if (previous instanceof HTMLElement) previous.focus()
    }
  }, [])
  useEffect(() => {
    void chosen.current?.scrollIntoView?.({ block: 'nearest' })
  }, [current?.id])
  return (
    <div
      className="audit-overlay"
      onMouseDown={(e) => {
        if (e.currentTarget === e.target) close()
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={t('timeline.title')}
        className="audit-dialog"
        onKeyDown={(e) => {
          if (
            e.target instanceof HTMLSelectElement ||
            (e.target instanceof HTMLInputElement && e.target.type === 'range')
          )
            return
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault()
            step(e.key === 'ArrowLeft' ? -1 : 1)
          }
        }}
      >
        <header>
          <strong>{t('timeline.title')}</strong>
          <label>
            <input
              type="checkbox"
              checked={failures}
              onChange={(e) => {
                setFailures(e.target.checked)
                select(undefined)
              }}
            />
            {t('timeline.failures')}
          </label>
          <button ref={focus} onClick={close} aria-label={t('add.close')}>
            <CloseIcon size={18} />
          </button>
        </header>
        {error && (
          <p role="alert">
            {t('timeline.error')} <button onClick={retry}>{t('timeline.retry')}</button>
          </p>
        )}
        {!page && !error && <p role="status">{t('timeline.loading')}</p>}
        {page && !current && <p role="status">{t(failures ? 'timeline.noFailures' : 'timeline.empty')}</p>}
        {current && (
          <>
            <div className="audit-list">
              {rows.map((e) => {
                const Icon = e.kind === 'key' || e.chars !== undefined ? KeyboardIcon : PickIcon
                const date = new Date(e.at)
                return (
                  <button
                    key={e.id}
                    ref={current === e ? chosen : undefined}
                    aria-current={current === e ? 'step' : undefined}
                    data-problem={problem(e)}
                    onClick={() => select(e.id)}
                  >
                    <time dateTime={e.at}>{date.toLocaleTimeString(lang, { hour12: false })}</time>
                    <Icon size={16} />
                    <span>{action(e, t)}</span>
                    <small>{e.durationMs} ms</small>
                    <b>{t(`timeline.result.${e.result}`)}</b>
                  </button>
                )
              })}
            </div>
            <article
              aria-live="polite"
              onTouchStart={(e) => {
                x.current = e.target instanceof HTMLInputElement ? undefined : e.touches[0]?.clientX
              }}
              onTouchEnd={(e) => {
                const dx = (e.changedTouches[0]?.clientX ?? 0) - (x.current ?? 0)
                if (x.current !== undefined && Math.abs(dx) > 60) step(dx < 0 ? 1 : -1)
                x.current = undefined
              }}
            >
              <nav>
                <button disabled={at < 1} onClick={() => step(-1)}>
                  ← {t('timeline.previous')}
                </button>
                <span>
                  {at + 1} / {rows.length}
                </span>
                <button disabled={at === rows.length - 1} onClick={() => step(1)}>
                  {t('timeline.next')} →
                </button>
              </nav>
              <strong>
                {current.app.name} · {action(current, t)}
              </strong>
              <div>
                {new Date(current.at).toLocaleString(lang)} · {t(`timeline.result.${current.result}`)}
                {current.front ? ' · ' + t('timeline.front') : ''}
                {current.segments !== undefined ? ' · ' + t('timeline.segments', { n: current.segments }) : ''}
              </div>
              {'resultCode' in current && current.resultCode && <div>{t(`timeline.code.${current.resultCode}`)}</div>}
              {!error && <StepImages key={current.id} event={current} />}
            </article>
          </>
        )}
        {page && <HistorySettings {...props} page={page} />}
      </section>
    </div>
  )
}
function HistorySettings({ api, page, chat, retry }: Details & { page: TimelinePage }) {
  const { t } = useI18n()
  const [remove, setRemove] = useState<'all' | 'chat'>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const save = async (action: () => Promise<void>) => {
    setBusy(true)
    try {
      await action()
      setRemove(undefined)
      setFailed(false)
      retry()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  const host = page.events.at(-1)?.hostId ?? chat.hostId
  return (
    <details>
      <summary>{t('timeline.storage', { count: page.count, kb: Math.ceil(page.bytes / 1024) })}</summary>
      <fieldset disabled={busy}>
        {failed && <span role="alert">{t('timeline.error')}</span>}
        {remove ? (
          <>
            <strong>{t(remove === 'all' ? 'timeline.askAll' : 'timeline.askChat')}</strong>
            <button onClick={() => setRemove(undefined)}>{t('timeline.cancel')}</button>
            <button className="danger" onClick={() => save(() => api.clear(remove === 'all' ? undefined : chat))}>
              {t('timeline.confirm')}
            </button>
          </>
        ) : (
          <>
            <label>
              {t('timeline.keep')}{' '}
              <select
                value={page.days}
                onChange={(e) => {
                  const days = Number(e.target.value)
                  void save(() => api.retain(host, days))
                }}
              >
                {[1, 3, 7, 14, 30].map((n) => (
                  <option key={n} value={n}>
                    {n === 1 ? t('timeline.day') : t('timeline.days', { n })}
                  </option>
                ))}
              </select>
            </label>
            <button onClick={() => save(() => api.clean())}>{t('timeline.clean')}</button>
            <button disabled={!page.events.length} onClick={() => setRemove('chat')}>
              {t('timeline.deleteChat')}
            </button>
            <button className="danger" disabled={!page.count} onClick={() => setRemove('all')}>
              {t('timeline.deleteAll')}
            </button>
          </>
        )}
      </fieldset>
    </details>
  )
}
