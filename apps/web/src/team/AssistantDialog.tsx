import { ActionButton } from '../theme/ActionButton.js'
import { DialogFrame } from '../theme/DialogFrame.js'
import { layers } from '../theme/layers.js'
import { ASSISTANT_RULES, visibleRequest, withoutCalls, type ApprovedSummary } from '@pitter/protocol'
import { useState } from 'react'
import { assistantName } from '../agent/Assistant.js'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import type { ProfileSource } from './BotProfile.js'
import { AssistantPersonal } from './AssistantPersonal.js'
import { MemberDialog } from './MemberDialog.js'

/** 비서 설정. Bot 설정과 같은 창에 새 대화, 바탕 지시문, 앞 대화를 더한다. */
export function AssistantDialog(p: {
  store: PitterStore
  profile?: ProfileSource
  onClose(): void
  onConnectEngine(): void
}) {
  const { store, onClose } = p
  const { t } = useI18n()
  const bot = usePitter(store, (s) => s.assistantBot)
  const main = usePitter(store, (s) => s.assistant)
  const past = usePitter(store, (s) => s.assistantPast)
  const agents = usePitter(store, (s) => s.agents)
  const [draft, setDraft] = useState<ApprovedSummary>()
  const [busy, setBusy] = useState(false)
  // orca에서 지운 대화는 열 수 없으므로 뺀다.
  const talks = past.flatMap((b) => agents[b.hostId]?.filter((s) => s.sessionId === b.sessionId) ?? [])
  function preview() {
    if (!main) return
    const current = agents[main.hostId]?.find((s) => s.sessionId === main.sessionId)
    const lines = [current?.title, current?.lastMessage]
      .map((line) =>
        visibleRequest(withoutCalls(line ?? ''))
          .replace(/\s+/g, ' ')
          .trim(),
      )
      .filter((line) => line && !line.includes('[Pitter'))
    setDraft({ hostId: main.hostId, sessionId: main.sessionId, text: [...new Set(lines)].join(' · ').slice(0, 400) })
  }
  function renew(summary?: ApprovedSummary) {
    setBusy(true)
    store.renewAssistant(summary).then(onClose, () => setBusy(false))
  }
  return (
    <>
      <MemberDialog
        member={{ ...bot, name: assistantName(bot.name, t) }}
        teams={[]}
        memberTeams={[]}
        onSave={({ teamIds: _teams, name, ...d }) =>
          // 이름을 짓지 않았으면 화면 언어의 이름을 저장하지 않는다.
          store.patchAssistant({ ...d, ...(name === assistantName(bot.name, t) ? {} : { name }) })
        }
        onClose={onClose}
        onConnectEngine={p.onConnectEngine}
        {...(p.profile ? { profile: p.profile } : {})}
        assistant={{
          footer: (
            <ActionButton disabled={!main || busy} onClick={preview} title={t('assistant.renewHint')}>
              {t('assistant.renew')}
            </ActionButton>
          ),
          fields: (
            <>
              <AssistantPersonal store={store} onClose={onClose} />
              <details style={{ fontSize: 12.5, color: 'var(--text4)' }}>
                <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>{t('assistant.rules')}</summary>
                <p style={{ margin: '8px 0 0', lineHeight: 1.6, whiteSpace: 'pre-wrap', wordBreak: 'keep-all' }}>
                  {ASSISTANT_RULES}
                </p>
              </details>
              {talks.length > 0 && (
                <div role="group" aria-label={t('assistant.past')} style={{ display: 'grid', gap: 6 }}>
                  <span className="ui-label">{t('assistant.past')}</span>
                  {talks.map((s) => (
                    <button
                      key={s.sessionId}
                      className="row"
                      onClick={() => {
                        store.attachAgent(s.hostId, s.sessionId)
                        onClose()
                      }}
                      style={{ padding: '8px 10px', borderRadius: 8, fontSize: 12.5, textAlign: 'left' }}
                    >
                      {s.lastMessage || s.title}
                    </button>
                  ))}
                </div>
              )}
            </>
          ),
        }}
      />
      {draft && (
        <DialogFrame
          title={t('assistant.renewConfirm')}
          zIndex={layers.modal}
          maxWidth={510}
          onClose={() => setDraft(undefined)}
          footer={
            <>
              <ActionButton disabled={busy} onClick={() => renew()}>
                {t('assistant.skip')}
              </ActionButton>
              <ActionButton disabled={busy || !draft.text.trim()} onClick={() => renew(draft)}>
                {t('assistant.keep')}
              </ActionButton>
            </>
          }
        >
          <label>
            {t('assistant.preview')}
            <textarea
              rows={4}
              className="ui-input"
              maxLength={400}
              value={draft.text}
              onChange={(e) => setDraft({ ...draft, text: e.target.value.replace(/[\r\n\u2028\u2029]+/g, ' ') })}
            />
          </label>
        </DialogFrame>
      )}
    </>
  )
}
