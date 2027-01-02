import { useState } from 'react'
import { formatDateTime, type CheckpointRequest, type CheckpointResult } from '@pitter/protocol'
import type { PitterClient } from '../api/client.js'
import type { WorktreeRef } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { Frame, Button } from '../worktree/Frame.js'

/** Folders that answered that they keep no checkpoints. Every other message of the same chat starts with that answer. */
const unsupported = new Set<string>()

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
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [result, setResult] = useState<CheckpointResult>()
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const place = JSON.stringify([at.hostId, at.worktreeId])
  const [blocked, setBlocked] = useState(() => unsupported.has(place))
  const [asked, setAsked] = useState(false)
  const close = () => {
    if (!busy) setOpen(false)
  }
  async function run(request: Request) {
    setBusy(true)
    setDone(false)
    setResult(undefined)
    try {
      const next = await client.git.checkpoints(at.hostId, { worktree: at.worktreeId, ...request })
      if (next.error === 'unsupported') {
        unsupported.add(place)
        setBlocked(true)
        setAsked(true)
        setOpen(false)
        return
      }
      setResult(next)
      setOpen(true)
      if (request.action === 'restore') {
        setDone(!next.error)
        refresh?.()
      }
    } catch {
      setResult({ entries: [], files: [], token: '', commits: 0, error: 'failed' })
      setOpen(true)
    } finally {
      setBusy(false)
    }
  }
  const list = () => void run({ action: 'list' })
  const [look, start, name] = turn
    ? (['turn-restore', () => void run({ action: 'preview', ...turn }), 'checkpoint.before'] as const)
    : (['ui-btn small', list, 'checkpoint.title'] as const)
  const selected = result?.selected
  return (
    <>
      <button
        className={look}
        data-touch={phone}
        style={{ minHeight: phone ? 44 : undefined }}
        disabled={busy || blocked}
        title={blocked ? t('checkpoint.unsupported') : undefined}
        onClick={start}
      >
        {t(name)}
      </button>
      {blocked && asked && (
        <span role="status" className="ui-hint">
          {t('checkpoint.unsupported')}
        </span>
      )}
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
          {result && <Answer result={result} phone={phone} run={(request) => void run(request)} />}
        </Frame>
      )}
    </>
  )
}

type Request = Omit<CheckpointRequest, 'worktree'>

/** What the checkpoints answered: the error, the files a restore would change, or the list. */
function Answer({ result, phone, run }: { result: CheckpointResult; phone: boolean; run: (request: Request) => void }) {
  const { t, lang } = useI18n()
  if (result.error) return <span role="alert">{t(`checkpoint.${result.error}`)}</span>
  return (
    <div style={{ maxHeight: '55vh', overflowY: 'auto', display: 'grid', gap: 12, overflowWrap: 'anywhere' }}>
      {result.selected ? (
        <>
          <strong>{t('checkpoint.preview')}</strong>
          <span>{t('checkpoint.lead', { n: result.commits })}</span>
          {result.checkpointDrift && (
            <span>{t('checkpoint.drift', { at: formatDateTime(result.checkpointDrift, lang) })}</span>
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
          <Button phone={phone} kind="primary" onClick={() => run({ action: 'create' })}>
            {t('checkpoint.create')}
          </Button>
          {!result.entries.length && t('checkpoint.empty')}
          {result.entries.map((e) => (
            <Button key={e.id} phone={phone} onClick={() => run({ action: 'preview', id: e.id })}>
              {t(`checkpoint.${e.label}`)} · {formatDateTime(e.at, lang)}
            </Button>
          ))}
        </>
      )}
    </div>
  )
}
