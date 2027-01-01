import type { UnlockGate } from '../admin/unlock.js'
import { UNLOCK_HEADER, formatDateTime, type ApprovalPreview, type ApprovalRequest } from '@pitter/protocol'
import { deviceFetch } from '../api/client/proof.js'
import { createContext, useCallback, useContext, useLayoutEffect, useState, type ReactNode } from 'react'
import { sessionToken } from '../api/client.js'
import { usePitter, type PitterStore } from '../api/store.js'
import { serverText, useI18n } from '../i18n/index.js'
import './approval-inbox.css'

export async function decideRequest(request: ApprovalRequest, decision: 'approve' | 'deny', gate?: UnlockGate) {
  const token = sessionToken()
  const grant = !token && decision === 'approve' ? gate?.token() : undefined
  const headers = {
    ...(grant ? { [UNLOCK_HEADER]: grant } : {}),
    'content-type': 'application/json',
    ...(token ? { authorization: 'Bearer ' + token } : {}),
  }
  const path = '/api/v1/approvals/' + encodeURIComponent(request.id)
  const response = await deviceFetch(path, { headers, cache: 'no-store', redirect: 'error' })
  if (!response.ok) return false
  const preview: ApprovalPreview = await response.json()
  if (!preview.token || preview.id !== request.id || preview.digest !== request.digest) return false
  const body = JSON.stringify({ token: preview.token, digest: preview.digest, decision })
  const result = await deviceFetch(path + '/decision', { method: 'POST', headers, body, redirect: 'error' })
  if (!token && result.status === 403 && decision === 'approve') await gate?.ask('unlock')
  return result.ok
}

const GateContext = createContext<UnlockGate | undefined>(undefined)
const InlineContext = createContext<((id: string) => () => void) | undefined>(undefined)

export function InlineReview({ request, offline }: { request: ApprovalRequest; offline: boolean }) {
  const register = useContext(InlineContext)
  useLayoutEffect(() => register?.(request.id), [register, request.id])
  return <Review request={request} offline={offline} />
}

export function ApprovalInbox({ store, children }: { store: PitterStore; children?: ReactNode }) {
  const [inline, setInline] = useState<string[]>([])
  const register = useCallback((id: string) => {
    setInline((ids) => [...ids, id])
    return () =>
      setInline((ids) => {
        const index = ids.indexOf(id)
        return ids.filter((_, i) => i !== index)
      })
  }, [])
  return (
    <GateContext.Provider value={store.client.unlock.gate}>
      <InlineContext.Provider value={register}>
        {children}
        <FloatingReview store={store} inline={inline} />
      </InlineContext.Provider>
    </GateContext.Provider>
  )
}

function FloatingReview({ store, inline }: { store: PitterStore; inline: string[] }) {
  const requests = usePitter(store, (s) => s.approvals)?.filter((r) => !inline.includes(r.id))
  const offline = usePitter(store, (s) => s.disconnected)
  const [dismissed, setDismissed] = useState('')
  const selected = usePitter(store, (s) => s.selectedApproval)
  const request =
    requests?.find((r) => r.id === selected) ??
    requests?.find((r) => r.state === 'pending') ??
    requests?.find((r) => r.id !== dismissed)
  if (!request) return null
  return (
    <Review
      key={request.id}
      request={request}
      offline={offline}
      dismiss={() => {
        store.selectApproval('')
        setDismissed(request.id)
      }}
    />
  )
}

function Review({ request, offline, dismiss }: { request: ApprovalRequest; offline: boolean; dismiss?: () => void }) {
  const { t, lang } = useI18n()
  const gate = useContext(GateContext)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const choose = async (decision: 'approve' | 'deny') => {
    if (offline || busy) return
    setBusy(true)
    const ok = await decideRequest(request, decision, gate).catch(() => false)
    setFailed(!ok)
    setBusy(false)
  }
  return (
    <aside className="approval-inbox" data-inline={!dismiss || undefined} aria-label={t('approval.review')}>
      {request.state === 'pending' ? (
        <>
          <strong>
            {t('approval.review')} · {serverText(request.summary)}
          </strong>
          <p dir="auto">{request.target}</p>
          <pre dir="auto">{request.impact.startsWith('- ') ? request.impact : serverText(request.impact)}</pre>
          <time>{t('approval.expiresAt', { time: formatDateTime(request.expiresAt, lang) })}</time>
          {failed && <p role="alert">{t('approval.error')}</p>}
          <div>
            <button disabled={busy || offline} onClick={() => void choose('deny')}>
              {t('approval.deny')}
            </button>
            <button disabled={busy || offline} onClick={() => void choose('approve')}>
              {t('approval.approve')}
            </button>
          </div>
        </>
      ) : (
        <div role="status">
          {t(`approval.${request.state}`)}
          <button onClick={dismiss}>{t('approval.dismiss')}</button>
        </div>
      )}
    </aside>
  )
}
