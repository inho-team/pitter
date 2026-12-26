import { chatHandoff, quickPromptFits, type AgentItem } from '@pitter/protocol'
import { useState, useLayoutEffect, useRef } from 'react'
import { usePitter, type PitterStore, type WorktreeRef } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { HandoffPicker, type Destination } from '../terminal/HandoffPicker.js'
import '../terminal/fork-dialog.css'

type Props = WorktreeRef & { store: PitterStore; items: AgentItem[]; agent: string; offline: boolean }
export function ChatHandoff(p: Props) {
  const { t } = useI18n()
  const [draft, setDraft] = useState<string>()
  return (
    <>
      <button
        type="button"
        style={{ alignSelf: 'flex-end', padding: '6px 12px', color: 'var(--muted)', fontSize: 12 }}
        disabled={p.offline}
        onClick={() => setDraft(chatHandoff(p.items))}
      >
        {t('handoff.menu')}
      </button>
      {draft !== undefined && <Preview {...p} original={draft} done={() => setDraft(undefined)} />}
    </>
  )
}

function Preview({
  hostId,
  worktreeId,
  store,
  agent,
  offline,
  original,
  done,
}: Props & { original: string; done(): void }) {
  const { t } = useI18n()
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  const agents = usePitter(store, (s) => s.agentsAvailable[hostId]) ?? []
  const [pick, setPick] = useState<Destination>(() => ({ agent: agents.find((a) => a !== agent) ?? agents[0] ?? '' }))
  const [text, setText] = useState(original)
  const ready = !offline && agents.includes(pick.agent) && !!text.trim() && quickPromptFits(text)
  function start() {
    if (!ready) return
    done()
    const id = store.startAgent({ hostId, worktreeId }, pick.agent)
    if (pick.model) void store.setAgentOption(id, 'model', pick.model)
    if (pick.effort) void store.setAgentOption(id, 'effort', pick.effort)
    if (store.sendAgent(id, text) === false) store.notify(t('handoff.changed'))
  }
  return (
    <dialog
      ref={dialog}
      className="fork-dialog handoff-dialog"
      aria-label={t('handoff.title')}
      onCancel={done}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <h3>{t('handoff.title')}</h3>
      <HandoffPicker
        terminal={false}
        canLaunch={() => false}
        onTerminal={() => {}}
        agents={agents}
        value={pick}
        onPick={setPick}
        disabled={offline}
        store={store}
        hostId={hostId}
        worktreeId={worktreeId}
      />
      <label>
        {t('handoff.preview')}
        <textarea rows={9} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      {!agents.length && <p role="alert">{t('handoff.none')}</p>}
      {!quickPromptFits(text) && <p role="alert">{t('handoff.incomplete')}</p>}
      <footer>
        <button type="button" disabled={text === original} onClick={() => setText(original)}>
          {t('handoff.restore')}
        </button>
        <button type="button" onClick={done}>
          {t('add.cancel')}
        </button>
        <button type="button" disabled={!ready} onClick={start}>
          {t('handoff.start')}
        </button>
      </footer>
    </dialog>
  )
}
