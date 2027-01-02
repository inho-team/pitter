import { dismissAfterExit } from '../theme/exit.js'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { DesktopUpdateAction } from '@pitter/protocol'
import type { AppUpdate } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { useAppUpdate } from './AppUpdateTool.js'
import './update-banner.css'

type Props = {
  terminals: number
  daemonOnly?: boolean
  sessions: readonly { status: string }[]
  unsaved: number
  notify(error: unknown): void
}

function UpdateDialog({ title, close, children }: { title: string; close?: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    dialog.querySelector('button')?.focus()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className="update-dialog"
      role="alertdialog"
      aria-modal="true"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close?.()
      }}
    >
      <strong>{title}</strong>
      {children}
    </dialog>
  )
}

export function UpdateBanner(props: Props) {
  const { api, news, visible } = useAppUpdate()
  const { t } = useI18n()
  if (!api?.act || !news || !visible) return null
  const run = (action: DesktopUpdateAction) =>
    void api.act!(action, news.version).then((ok) => {
      if (!ok) props.notify(new Error(t('appUpdate.failed')))
    }, props.notify)
  if (news.store) return <StoreOffer mandatory={!!news.mandatory} open={() => run('openStore')} />
  if (!news.phase || !['available', 'verified', 'downloading'].includes(news.phase)) return null
  return <Offer key={news.version + news.phase} {...props} news={news} run={run} />
}

function Card({
  dismiss,
  children,
  mandatory,
  store,
}: {
  dismiss?: (() => void) | undefined
  children: ReactNode
  mandatory?: boolean | undefined
  store?: boolean
}) {
  const { t } = useI18n()
  const card = useRef<HTMLDivElement>(null)
  const close = dismiss && (() => dismissAfterExit(card.current, dismiss))
  const content = (
    <div
      ref={card}
      className="update-card"
      role="status"
      aria-live="polite"
      data-update-dismissible={dismiss && !store ? true : undefined}
      onKeyDown={(event) => {
        if (!close || event.key !== 'Escape' || event.repeat || event.nativeEvent.isComposing) return
        event.preventDefault()
        event.stopPropagation()
        close()
      }}
    >
      {!mandatory && <strong>{t('appUpdate.title')}</strong>}
      {dismiss && (
        <button
          className="update-close"
          data-update-action={store ? undefined : 'later'}
          aria-label={t('appUpdate.dismiss')}
          title={t('appUpdate.dismiss')}
          onClick={close}
        >
          ×
        </button>
      )}
      {children}
    </div>
  )
  return mandatory ? <UpdateDialog title={t('appUpdate.required')}>{content}</UpdateDialog> : content
}

// Store IPC only accepts openStore and supplies no candidate version. Keep dismissal local to this installed build.
function StoreOffer({ open, mandatory }: { open(): void; mandatory: boolean }) {
  const { t } = useI18n()
  const key = 'pitter.storeReminder.' + window.pitter?.appVersion
  const [until, setUntil] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(key))
      return saved > Date.now() && saved <= Date.now() + 86400000 ? saved : 0
    } catch {
      return 0
    }
  })
  useEffect(() => {
    if (!until) return
    const timer = setTimeout(() => setUntil(0), until - Date.now())
    return () => clearTimeout(timer)
  }, [until])
  if (until && !mandatory) return null
  function dismiss() {
    const next = Date.now() + 86400000
    setUntil(next)
    try {
      localStorage.setItem(key, String(next))
    } catch {
      // Storage may be unavailable. The current window can still dismiss this reminder.
    }
  }
  return (
    <Card store mandatory={mandatory} dismiss={mandatory ? undefined : dismiss}>
      <span>{t('appUpdate.storeAvailable')}</span>
      <span className="update-impact">
        {t(window.pitter?.remote ? 'appUpdate.continues' : 'appUpdate.interruption')}
      </span>
      <button className="update-primary" data-update-action="openStore" onClick={open}>
        {t('appUpdate.openStore')}
      </button>
    </Card>
  )
}

function useOfferCopy(news: AppUpdate, daemonOnly?: boolean) {
  const { t } = useI18n()
  const impact = t(window.pitter?.remote || daemonOnly ? 'appUpdate.continues' : 'appUpdate.interruption')
  // In Korean, zero, one, three, six, seven and eight end in a consonant.
  const version = t(/[013678]$/.test(news.version) ? 'appUpdate.versionConsonant' : 'appUpdate.version', {
    version: news.version,
  })
  const summary = news.notes?.[0]?.body.trim().split(/\r?\n/, 1)[0]
  return { impact, version, summary }
}

function Offer({
  news,
  run,
  sessions,
  terminals,
  daemonOnly,
  unsaved,
}: Props & { news: AppUpdate; run(action: DesktopUpdateAction): void }) {
  const { t } = useI18n()
  const [asking, setAsking] = useState(false)
  const agents = sessions.filter((s) => s.status === 'working' || s.status === 'attention').length
  const mac = window.pitter?.platform === 'darwin'
  const ready = news.phase === 'verified'
  const busy = news.phase === 'downloading'
  const { impact, version, summary } = useOfferCopy(news, daemonOnly)
  const install = () => {
    setAsking(false)
    run('install')
  }
  const proceed = () => {
    if (!ready) run('download')
    else if (agents || terminals || unsaved) setAsking(true)
    else install()
  }
  const confirmation = asking && (
    <UpdateDialog title={t('appUpdate.confirmTitle')} close={() => setAsking(false)}>
      <p>{t('appUpdate.confirmBody', { terminals, agents })}</p>
      <p>{impact}</p>
      {unsaved > 0 && <p>{t('appUpdate.unsaved', { count: unsaved })}</p>}
      {mac && <p>{t('appUpdate.mac')}</p>}
      <div>
        <button onClick={() => setAsking(false)}>{t('appUpdate.cancel')}</button>
        <button className="update-primary" data-update-action="install" onClick={install}>
          {t('appUpdate.restart')}
        </button>
      </div>
    </UpdateDialog>
  )
  return (
    <>
      <Card mandatory={news.mandatory} dismiss={news.mandatory || busy || asking ? undefined : () => run('later')}>
        <span>{version}</span>
        {summary && (
          <span className="update-summary" title={summary}>
            {summary}
          </span>
        )}
        <span className="update-impact">{impact}</span>
        {news.rosetta && <small>{t('appUpdate.rosetta')}</small>}
        {mac && ready && <small>{t('appUpdate.mac')}</small>}
        <button
          className="update-notes"
          disabled={busy}
          data-update-action="openRelease"
          onClick={() => run('openRelease')}
        >
          {t('appUpdate.notes')}
        </button>
        <button
          disabled={busy}
          className="update-primary"
          data-update-action={ready ? 'install' : 'download'}
          onClick={proceed}
        >
          {busy
            ? t('appUpdate.downloading', { progress: news.progress ?? 0 })
            : t(ready ? 'appUpdate.update' : 'appUpdate.download')}
        </button>
      </Card>
      {confirmation}
    </>
  )
}
