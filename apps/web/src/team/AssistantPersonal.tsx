import { useState } from 'react'
import type { MemoryFact, PersonalChange, PersonalState } from '@pitter/protocol'
import type { PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { fieldLabel } from './DialogFrame.js'

type Change = (change: PersonalChange) => Promise<boolean>
function Facts({ facts, save }: { facts: MemoryFact[]; save: Change }) {
  const { t, lang } = useI18n()
  const [editing, setEditing] = useState<string>()
  const [text, setText] = useState('')
  const [local, setLocal] = useState(false)
  function edit(f?: MemoryFact) {
    setEditing(f?.id)
    setText(f?.text ?? '')
    setLocal(f?.private ?? false)
  }
  return (
    <>
      <strong>{t('assistant.memory')}</strong>
      <span>{t('assistant.memoryHint')}</span>
      <input
        className="ui-input"
        aria-label={t('assistant.memory')}
        maxLength={400}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <label>
        <input type="checkbox" checked={local} onChange={(e) => setLocal(e.target.checked)} /> {t('assistant.private')}
      </label>
      <div className="ui-actions">
        <button
          className="ui-btn"
          disabled={!text.trim()}
          onClick={async () => {
            if (await save({ op: 'save', id: editing, text, private: local })) edit()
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
      {facts.map((f) => (
        <div key={f.id} style={{ overflowWrap: 'anywhere', borderTop: '1px solid var(--line)', paddingBlock: 6 }}>
          <div>{f.text}</div>
          <small>
            {t(f.source === 'chat' ? 'assistant.chat' : 'assistant.manual')} · {new Date(f.at).toLocaleString(lang)}{' '}
            {f.private && t('assistant.private')}
          </small>
          <div className="ui-actions">
            <button className="ui-btn" onClick={() => edit(f)}>
              {t('assistant.edit')}
            </button>
            <button
              className="ui-btn danger"
              onClick={async () => {
                if ((await save({ op: 'delete', id: f.id })) && editing === f.id) edit()
              }}
            >
              {t('assistant.delete')}
            </button>
          </div>
        </div>
      ))}
    </>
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
      {(['enabled', 'upcoming', 'digest'] as const).map((k) => (
        <label key={k}>
          <input type="checkbox" checked={r[k]} onChange={(e) => void update({ [k]: e.target.checked })} />{' '}
          {t(`assistant.${k}`)}
        </label>
      ))}
      {(['at', 'from', 'until'] as const).map((k) => (
        <label key={k} className="ui-row">
          {t(`assistant.${k}`)}
          <input
            type="time"
            value={r[k]}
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
      <button className="ui-btn" onClick={() => void save({ op: 'pause', paused: !state.paused })}>
        {t(state.paused ? 'assistant.resume' : 'assistant.pause')}
      </button>
    </>
  )
}

export function AssistantPersonal({ store }: { store: PitterStore }) {
  const { t } = useI18n()
  const [state, setState] = useState<PersonalState>()
  const [busy, setBusy] = useState(false)
  async function load(change?: PersonalChange) {
    setBusy(true)
    try {
      setState(await store.personal(change))
      return true
    } catch (e) {
      store.notify(e)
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
          <Facts facts={state.facts} save={load} />
          <Notifications state={state} save={load} />
        </fieldset>
      )}
    </details>
  )
}
