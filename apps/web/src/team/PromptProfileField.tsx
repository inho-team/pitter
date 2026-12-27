import { useEffect, useState } from 'react'
import {
  ASSISTANT_ID,
  DEFAULT_ASSISTANT,
  matchProfile,
  profileInstructions,
  type PromptProfile,
  type PromptProfileId,
} from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'
import type { MemberDraft } from './member-draft.js'

export type ProfileClient = {
  list(): Promise<PromptProfile[]>
  save(id: PromptProfileId, adapter: string | null): Promise<PromptProfile>
}

export function PromptProfileField({
  client,
  id,
  d,
  setD,
}: {
  client: ProfileClient
  id: string
  d: MemberDraft
  setD(d: MemberDraft): void
}) {
  const { t } = useI18n()
  const [profiles, setProfiles] = useState<PromptProfile[]>([])
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    client.list().then(
      (rows) => {
        if (active) setProfiles(rows)
      },
      () => {
        if (active) setFailed(true)
      },
    )
    return () => {
      active = false
    }
  }, [client])
  const matched = matchProfile(d, profiles)
  const selected = profiles.find((p) => p.id === matched)
  if (failed) return <div role="alert">{t('profiles.error')}</div>
  if (!selected) return null
  const name = id === ASSISTANT_ID && d.name === t('assistant.name') ? DEFAULT_ASSISTANT.name : d.name.trim()
  return (
    <details>
      <summary style={{ cursor: 'pointer' }}>
        {t('profiles.title')} · {selected.id} v{selected.version}
      </summary>
      <div className="ui-form">
        <label>
          {t('profiles.match')}
          <select
            className="ui-input"
            value={d.promptProfile ?? ''}
            onChange={(e) => setD({ ...d, promptProfile: profiles.find((p) => p.id === e.target.value)?.id ?? null })}
          >
            <option value="">{t('profiles.auto')}</option>
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {[p.id, ...(p.match.engines ?? []), ...(p.match.modelPrefixes ?? [])].join(' · ')}
              </option>
            ))}
          </select>
        </label>
        <ProfileEditor
          key={selected.id}
          profile={selected}
          client={client}
          update={(row) => setProfiles((all) => all.map((p) => (p.id === row.id ? row : p)))}
        />
        <details>
          <summary>
            {t('profiles.preview')} · {id === ASSISTANT_ID ? selected.id : selected.instructionFile}
          </summary>
          <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 12 }}>
            {profileInstructions({ ...d, id, name }, selected)}
          </pre>
        </details>
      </div>
    </details>
  )
}

function ProfileEditor({
  profile,
  client,
  update,
}: {
  profile: PromptProfile
  client: ProfileClient
  update(p: PromptProfile): void
}) {
  const { t } = useI18n()
  const [text, setText] = useState(profile.adapter)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  async function save(adapter: string | null) {
    setBusy(true)
    setFailed(false)
    try {
      const saved = await client.save(profile.id, adapter)
      setText(saved.adapter)
      update(saved)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div>
      <label>
        {t('profiles.shared')}
        <textarea
          className="ui-input"
          style={{ height: 160, width: '100%' }}
          maxLength={8000}
          disabled={busy}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <button
        type="button"
        className="ui-btn"
        disabled={busy || text === profile.adapter}
        onClick={() => void save(text)}
      >
        {t('profiles.save')}
      </button>
      <button type="button" className="ui-btn" disabled={busy} onClick={() => void save(null)}>
        {t('profiles.reset')}
      </button>
      {failed && <div role="alert">{t('profiles.error')}</div>}
    </div>
  )
}
