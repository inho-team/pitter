import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { DesktopUpdateAction } from '@pitter/protocol'
import type { AppUpdate } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { useAppUpdate } from './AppUpdateTool.js'
import './update-banner.css'

type Props = {
  terminals: number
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
  if (news.store)
    return (
      <div className="update-banner" role="status" aria-live="polite">
        <strong>{t('appUpdate.storeAvailable')}</strong>
        <button className="update-primary" data-update-action="openStore" onClick={() => run('openStore')}>
          {t('appUpdate.openStore')}
        </button>
      </div>
    )
  if (!news.phase || !['available', 'verified', 'downloading'].includes(news.phase)) return null
  return <Offer key={news.version + news.phase} {...props} news={news} run={run} />
}

function Offer({
  news,
  run,
  sessions,
  terminals,
  unsaved,
}: Props & { news: AppUpdate; run(action: DesktopUpdateAction): void }) {
  const { t } = useI18n()
  const [asking, setAsking] = useState(false)
  const agents = sessions.filter((s) => s.status === 'working' || s.status === 'attention').length
  const mac = window.pitter?.platform === 'darwin'
  const ready = news.phase === 'verified'
  const busy = news.phase === 'downloading'
  const title = busy
    ? t('appUpdate.downloading', { progress: news.progress ?? 0 })
    : t(ready ? 'appUpdate.banner.ready' : 'appUpdate.banner.available', { version: news.version })
  const summary = news.notes?.[0]?.body.trim().split(/\r?\n/, 1)[0]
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
  const content = (
    <div className="update-banner" role="status" aria-live="polite">
      <div className="update-copy">
        <strong>{title}</strong>
        {summary && <span title={summary}>{summary}</span>}
        {news.rosetta && <small>{t('appUpdate.rosetta')}</small>}
        {mac && ready && <small>{t('appUpdate.mac')}</small>}
      </div>
      <button disabled={busy} data-update-action="openRelease" onClick={() => run('openRelease')}>
        {t('appUpdate.notes')}
      </button>
      {!news.mandatory && (
        <button disabled={busy} data-update-action="later" onClick={() => run('later')}>
          {t('appUpdate.later')}
        </button>
      )}
      <button
        disabled={busy}
        className="update-primary"
        data-update-action={ready ? 'install' : 'download'}
        onClick={proceed}
      >
        {t(ready ? 'appUpdate.restartNow' : 'appUpdate.download')}
      </button>
    </div>
  )
  return (
    <>
      {news.mandatory ? <UpdateDialog title={t('appUpdate.required')}>{content}</UpdateDialog> : content}
      {confirmation}
    </>
  )
}
