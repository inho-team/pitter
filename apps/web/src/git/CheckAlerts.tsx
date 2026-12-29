import { alertText, type Alert } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { DialogFrame } from '../theme/DialogFrame.js'
import { layers } from '../theme/layers.js'
import { ChecksList } from './ChecksList.js'
import { FixChecks } from './FixChecks.js'

/** The same checks dialog works in desktop, narrow layouts and installed PWAs. */
export function CheckAlerts({ store, lang }: { store: PitterStore; lang: 'en' | 'ko' }) {
  const { t } = useI18n()
  const reviews = usePitter(store, (s) => s.reviews)
  const [toast, setToast] = useState<Alert>()
  const [target, setTarget] = useState<string | undefined>(() => {
    const value = new URL(location.href).searchParams.get('checks')
    return value && /^[a-f0-9]{64}$/.test(value) ? value : undefined
  })
  const open = (value: unknown) => {
    if (typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)) {
      setToast(undefined)
      setTarget(value)
    }
  }
  useEffect(() => {
    const url = new URL(location.href)
    if (url.searchParams.has('checks')) {
      url.searchParams.delete('checks')
      history.replaceState(history.state, '', url)
    }
    const listener = ({ data }: MessageEvent) => {
      if (data?.type === 'open-checks') open(data.checksTarget)
    }
    navigator.serviceWorker?.addEventListener('message', listener)
    const off = window.pitter?.onCommand?.((cmd) => {
      if (cmd.startsWith('checks:')) open(cmd.slice(7))
    })
    const unsubscribe = store.onAlert((a) => {
      if (a.checksTarget && !document.hidden) setToast(a)
    })
    return () => {
      off?.()
      unsubscribe()
      navigator.serviceWorker?.removeEventListener('message', listener)
    }
  }, [store])
  const review = reviews.find((r) => r.target === (target ?? toast?.checksTarget))
  const pr = review?.status.pr
  if (target)
    return (
      <DialogFrame
        maxWidth={620}
        zIndex={layers.dialog}
        title={pr ? '#' + pr.number + ' · ' + pr.title : t('ci.none')}
        onClose={() => setTarget(undefined)}
      >
        <div style={{ overflow: 'auto', padding: 16 }}>
          {review && pr ? (
            <ChecksList
              key={JSON.stringify([review.target, pr.url, pr.head])}
              expanded
              touch
              store={store}
              worktree={review}
              pr={pr}
              checks={review.checks}
              onOpened={() => setTarget(undefined)}
            />
          ) : (
            t('ci.none')
          )}
        </div>
      </DialogFrame>
    )
  if (!toast || !review || !pr) return null
  const text = alertText(lang, toast)
  return (
    <aside
      role="status"
      style={{
        position: 'fixed',
        bottom: 24,
        right: 16,
        maxWidth: '90vw',
        padding: 14,
        borderRadius: 12,
        border: '1px solid var(--line2)',
        background: 'var(--menu)',
        zIndex: layers.overlay,
        display: 'flex',
        gap: 10,
        alignItems: 'center',
        flexWrap: 'wrap',
      }}
    >
      <button onClick={() => open(review.target)}>
        {text.title} · {text.body}
      </button>
      <FixChecks store={store} worktree={review} pr={pr} checks={review.checks} onOpened={() => setToast(undefined)} />
      <button aria-label={t('add.close')} onClick={() => setToast(undefined)}>
        ×
      </button>
    </aside>
  )
}
