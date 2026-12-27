import { useState } from 'react'
import { formatDateTime, type CheckpointRequest, type CheckpointResult } from '@pitter/protocol'
import type { PitterClient } from '../api/client.js'
import type { WorktreeRef } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { Frame, Button } from '../worktree/Frame.js'

export function CheckpointButton({
  client,
  at,
  turn,
  phone,
  refresh,
}: {
  client: PitterClient
  at: WorktreeRef
  turn?: { sessionId: string; turnId: string }
  phone: boolean
  refresh?: () => void
}) {
  const { t, lang } = useI18n()
  const [open, setOpen] = useState(false)
  const [result, setResult] = useState<CheckpointResult>()
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const close = () => {
    if (!busy) setOpen(false)
  }
  async function run(request: Omit<CheckpointRequest, 'worktree'>) {
    setOpen(true)
    setBusy(true)
    setDone(false)
    setResult(undefined)
    try {
      const next = await client.git.checkpoints(at.hostId, { worktree: at.worktreeId, ...request })
      setResult(next)
      if (request.action === 'restore') {
        setDone(!next.error)
        refresh?.()
      }
    } catch {
      setResult({ entries: [], files: [], token: '', commits: 0, error: 'failed' })
    } finally {
      setBusy(false)
    }
  }
  const list = () => void run({ action: 'list' })
  const selected = result?.selected
  return (
    <>
      <button
        style={{
          color: 'var(--text3)',
          fontSize: 12,
          minHeight: phone ? 44 : 30,
          padding: '0 10px',
          border: '1px solid var(--line2)',
          borderRadius: 6,
        }}
        disabled={busy}
        onClick={() => (turn ? void run({ action: 'preview', ...turn }) : list())}
      >
        {t(turn ? 'checkpoint.before' : 'checkpoint.title')}
      </button>
      {open && (
        <Frame
          title={t('checkpoint.title')}
          phone={phone}
          onClose={close}
          footer={
            <>
              <Button phone={phone} disabled={busy} onClick={close}>
                {t('checkpoint.close')}
              </Button>
              {(selected || result?.error) && (
                <Button phone={phone} onClick={list}>
                  {t('checkpoint.list')}
                </Button>
              )}
              {selected && result && result.files.length > 0 && (
                <>
                  <Button
                    phone={phone}
                    disabled
                    onClick={() =>
                      void run({ action: 'restore', mode: 'conversation', id: selected, token: result.token })
                    }
                  >
                    {t('checkpoint.conversation')}
                  </Button>
                  <Button
                    phone={phone}
                    kind="danger"
                    onClick={() => void run({ action: 'restore', mode: 'files', id: selected, token: result.token })}
                  >
                    {t('checkpoint.confirm')}
                  </Button>
                </>
              )}
            </>
          }
        >
          {busy && <span role="status">{t('checkpoint.loading')}</span>}
          {done && <span role="status">{t('checkpoint.done')}</span>}
          {result?.error ? (
            <span role="alert">{t(`checkpoint.${result.error}`)}</span>
          ) : (
            result && (
              <div style={{ maxHeight: '55vh', overflowY: 'auto', display: 'grid', gap: 12, overflowWrap: 'anywhere' }}>
                {selected ? (
                  <>
                    <strong>{t('checkpoint.preview')}</strong>
                    <span>{t('checkpoint.lead', { n: result.commits })}</span>
                    {result.checkpointDrift && (
                      <span>{t('checkpoint.drift', { at: new Date(result.checkpointDrift).toLocaleString() })}</span>
                    )}
                    {!result.files.length && t('checkpoint.same')}
                    {result.files.map((f) => (
                      <div key={f.path}>
                        <div className="mono">
                          {f.oldPath && f.oldPath + ' → '}
                          {f.path}
                        </div>
                        <small>
                          {t(`checkpoint.${f.kind}`)} · {t(f.committed ? 'checkpoint.committed' : 'checkpoint.local')}{' '}
                          {f.added !== null && `+${f.added} −${f.removed}`}
                        </small>
                      </div>
                    ))}
                  </>
                ) : (
                  <>
                    <Button phone={phone} kind="primary" onClick={() => void run({ action: 'create' })}>
                      {t('checkpoint.create')}
                    </Button>
                    {!result.entries.length && t('checkpoint.empty')}
                    {result.entries.map((e) => (
                      <Button key={e.id} phone={phone} onClick={() => void run({ action: 'preview', id: e.id })}>
                        {t(`checkpoint.${e.label}`)} · {formatDateTime(e.at, lang)}
                      </Button>
                    ))}
                  </>
                )}
              </div>
            )
          )}
        </Frame>
      )}
    </>
  )
}
