import { ReminderControls, SnoozeMenu } from './ReminderControls.js'
import { useNow } from '../settings/useNow.js'
import { ApiFailure } from '../api/api-failure.js'
import { useState } from 'react'
import { cleanupCandidates, type MemoryFact, type PersonalChange, type PersonalState } from '@pitter/protocol'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { fieldLabel } from './DialogFrame.js'

type Change = (change: PersonalChange) => Promise<boolean>
function Facts({
  facts,
  save,
  store,
  onClose,
}: {
  facts: MemoryFact[]
  save: Change
  store: PitterStore
  onClose: () => void
}) {
  const { t, lang } = useI18n()
  const now = useNow(30000)
  const [editing, setEditing] = useState<string>()
  const [text, setText] = useState('')
  const [local, setLocal] = useState(false)
  const [expiry, setExpiry] = useState('')
  const [review, setReview] = useState(false)
  const [deleting, setDeleting] = useState<string>()
  const candidates = review ? cleanupCandidates(facts) : undefined
  function edit(f?: MemoryFact) {
    setEditing(f?.id)
    const d = f?.expiresAt === undefined ? undefined : new Date(f.expiresAt)
    setExpiry(d ? new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '')
    setText(f?.text ?? '')
    setLocal(f?.private ?? false)
  }
  return (
    <>
      <strong>
        {t('assistant.memory')} · {facts.length}/200
      </strong>
      {(facts.length >= 160 || review) && (
        <button className="ui-btn" aria-expanded={review} onClick={() => setReview(!review)}>
          {t(facts.length >= 200 ? 'assistant.full' : 'assistant.review')}
        </button>
      )}
      {candidates && (
        <>
          <strong>{t('assistant.cleanup')}</strong>
          {candidates.pairs.map(({ a, b, text }) => (
            <div key={a.id} style={{ overflowWrap: 'anywhere' }}>
              <div>{a.text}</div>
              <div>{b.text}</div>
              <button
                className="ui-btn"
                onClick={async () => {
                  if (
                    await save({ op: 'merge', first: { id: a.id, text: a.text }, second: { id: b.id, text: b.text } })
                  )
                    edit()
                }}
              >
                {t('assistant.merge')}
              </button>{' '}
              {text}
            </div>
          ))}
        </>
      )}
      <span>{t('assistant.memoryHint')}</span>
      <input
        className="ui-input"
        aria-label={t('assistant.memory')}
        maxLength={400}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <label>
        {t('assistant.expiry')}{' '}
        <input type="datetime-local" value={expiry} onChange={(e) => setExpiry(e.target.value)} />
      </label>
      <label>
        <input type="checkbox" checked={local} onChange={(e) => setLocal(e.target.checked)} /> {t('assistant.private')}
      </label>
      <div className="ui-actions">
        <button
          className="ui-btn"
          disabled={!text.trim()}
          onClick={async () => {
            if (
              await save({
                op: 'save',
                id: editing,
                text,
                private: local,
                expiresAt: expiry ? new Date(expiry).getTime() : null,
              })
            )
              edit()
          }}
        >
          {t('assistant.save')}
        </button>
        {editing && (
          <button className="ui-btn" onClick={() => edit()}>
            {t('assistant.cancel')}
          </button>
        )}
        {facts.length > 0 && (
          <a
            className="ui-btn"
            download="assistant-memory.json"
            href={'data:application/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(facts, null, 2))}
          >
            {t('assistant.export')}
          </a>
        )}
      </div>
      {(candidates?.ordered ?? facts).map((f) => (
        <div key={f.id} style={{ overflowWrap: 'anywhere', borderTop: '1px solid var(--line)', paddingBlock: 6 }}>
          <div>{f.text}</div>
          <small>
            {t(f.source === 'chat' ? 'assistant.chat' : 'assistant.manual')} · {new Date(f.at).toLocaleString(lang)}{' '}
            {f.private && t('assistant.private')}
            {!(f.confirmed ?? f.source === 'settings') && <mark>{t('assistant.guess')}</mark>}
            <br />
            {t('assistant.used')}{' '}
            {f.lastUsedAt === undefined ? t('assistant.never') : new Date(f.lastUsedAt).toLocaleString(lang)} (
            {f.usedCount ?? 0})
            {f.expiresAt !== undefined && (
              <>
                {' '}
                · {t(f.expiresAt <= now ? 'assistant.expired' : 'assistant.expiry')}{' '}
                {new Date(f.expiresAt).toLocaleString(lang)}
              </>
            )}
            {f.originSession && <Origin origin={f.originSession} store={store} onClose={onClose} />}
          </small>
          <div className="ui-actions">
            <button className="ui-btn" onClick={() => edit(f)}>
              {t('assistant.edit')}
            </button>
            <button
              className="ui-btn danger"
              onClick={async () => {
                if (deleting !== f.id) {
                  setDeleting(f.id)
                  return
                }
                if ((await save({ op: 'delete', id: f.id })) && editing === f.id) edit()
              }}
            >
              {t(deleting === f.id ? 'assistant.confirmDelete' : 'assistant.delete')}
            </button>
          </div>
        </div>
      ))}
    </>
  )
}

function Origin({
  origin,
  store,
  onClose,
}: {
  origin: NonNullable<MemoryFact['originSession']>
  store: PitterStore
  onClose: () => void
}) {
  const { t } = useI18n()
  const exists = usePitter(store, (s) => s.agents[origin.hostId]?.some((a) => a.sessionId === origin.sessionId))
  return exists ? (
    <button
      className="ui-btn"
      onClick={() => {
        store.attachAgent(origin.hostId, origin.sessionId)
        onClose()
      }}
    >
      {t('assistant.origin')}
    </button>
  ) : (
    <span> · {t('assistant.gone')}</span>
  )
}
function Notifications({ state, save }: { state: PersonalState; save: Change }) {
  const { t } = useI18n()
  const r = state.rules
  const update = (patch: Partial<typeof r>) => save({ op: 'rules', rules: { ...r, ...patch } })
  return (
    <>
      <strong>
        {t('assistant.alerts')} · {state.zone}
      </strong>
      {(['enabled', 'upcoming', 'digest', 'evening'] as const).map((k) => (
        <div key={k}>
          <label>
            <input type="checkbox" checked={!!r[k]} onChange={(e) => void update({ [k]: e.target.checked })} />{' '}
            {t(`assistant.${k}`)}
          </label>
          {k !== 'enabled' && k !== 'evening' && <SnoozeMenu target={k} save={save} until={state.snoozes?.[k]} />}
        </div>
      ))}
      {(['at', 'eveningAt'] as const).map((k) => (
        <label key={k} className="ui-row">
          {t(`assistant.${k}`)}
          <input
            type="time"
            value={r[k] ?? '20:00'}
            onChange={(e) => {
              if (e.target.value) void update({ [k]: e.target.value })
            }}
          />
        </label>
      ))}
      <label className="ui-row">
        {t('assistant.limit')}
        <select value={r.limit} onChange={(e) => void update({ limit: Number(e.target.value) })}>
          {Array.from({ length: 10 }, (_, i) => (
            <option key={i}>{i + 1}</option>
          ))}
        </select>
      </label>
      <ReminderControls state={state} save={save} />
      <button className="ui-btn" onClick={() => void save({ op: 'pause', paused: !state.paused })}>
        {t(state.paused ? 'assistant.resume' : 'assistant.pause')}
      </button>
    </>
  )
}

export function AssistantPersonal({ store, onClose }: { store: PitterStore; onClose: () => void }) {
  const { t } = useI18n()
  const [state, setState] = useState<PersonalState>()
  const [busy, setBusy] = useState(false)
  async function load(change?: PersonalChange) {
    setBusy(true)
    try {
      setState(await store.personal(change))
      return true
    } catch (e) {
      store.notify(e instanceof ApiFailure && e.error.code === 'limit_reached' ? t('assistant.full') : e)
      return false
    } finally {
      setBusy(false)
    }
  }
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open && !busy) void load()
      }}
    >
      <summary style={{ ...fieldLabel, cursor: 'pointer' }}>{t('assistant.personal')}</summary>
      {state && (
        <fieldset
          disabled={busy}
          style={{ display: 'grid', gap: 9, minWidth: 0, padding: '12px 0', border: 0, fontSize: 13 }}
        >
          <Facts store={store} onClose={onClose} facts={state.facts} save={load} />
          {!!state.summaries?.length && <strong>{t('assistant.summaries')}</strong>}
          {state.summaries?.map((s) => (
            <div key={s.id} style={{ overflowWrap: 'anywhere' }}>
              {s.text}
              <button className="ui-btn danger" onClick={() => void load({ op: 'deleteSummary', id: s.id })}>
                {t('assistant.delete')}
              </button>
            </div>
          ))}
          <Notifications state={state} save={load} />
        </fieldset>
      )}
    </details>
  )
}
