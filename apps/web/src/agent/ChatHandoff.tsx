import {
  handoffContext,
  handoffStrategies,
  type HandoffStrategy,
  quickPromptFits,
  type AgentItem,
} from '@pitter/protocol'
import { Forward } from 'lucide-react'
import { useState, useEffect, useMemo, useLayoutEffect, useRef } from 'react'
import { usePitter, type AgentView, type PitterStore, type WorktreeRef } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { ActionButton } from '../theme/ActionButton.js'
import { HandoffPicker, type Destination } from '../terminal/HandoffPicker.js'
import type { PaneModel } from './use-agent-pane.js'
import '../terminal/fork-dialog.css'

type Props = WorktreeRef & {
  store: PitterStore
  sessionId: string
  history?: AgentView['history']
  items: AgentItem[]
  agent: string
  offline: boolean
  /** The bot is still answering. The button comes back when it can be used. */
  busy: boolean
}
export function ChatHandoff({ data }: { data: PaneModel }) {
  const { sessionId, hostId, store, offline } = data
  return (
    sessionId &&
    !data.tab.assistant &&
    !data.view.items.some((i) => i.handoff?.from.sessionId === sessionId) &&
    data.worktreeId &&
    !data.ended &&
    data.view.items.some((i) => i.text && (i.kind === 'user' || i.kind === 'assistant')) && (
      <HandoffButton
        key={JSON.stringify([hostId, sessionId])}
        sessionId={sessionId}
        store={store}
        hostId={hostId}
        worktreeId={data.worktreeId}
        items={data.view.items}
        agent={data.tab.agent}
        offline={offline}
        busy={data.view.working || !!data.view.sending || !!data.view.queue?.messages.length || !!data.view.forced}
        history={data.view.history}
      />
    )
  )
}

function HandoffButton(p: Props) {
  const { t } = useI18n()
  const [draft, setDraft] = useState<AgentItem[]>()
  const [loading, setLoading] = useState(false)
  const blocked = p.offline || p.busy
  useEffect(() => {
    if (!loading) return
    if (p.history && !blocked && p.history.state !== 'failed') {
      if (p.history.state === 'ready') p.history.load()
      return
    }
    const timer = setTimeout(() => {
      setLoading(false)
      if (!blocked && !p.history) setDraft(p.items)
      else p.store.notify(t('handoff.changed'))
    }, 0)
    return () => clearTimeout(timer)
  }, [loading, p.history, p.items, blocked, p.store, t])
  return (
    <>
      {(!p.busy || loading) && (
        <button
          aria-label={t('handoff.menu')}
          title={t('handoff.menu')}
          type="button"
          className="ui-btn small"
          style={{ alignSelf: 'flex-end' }}
          disabled={blocked || loading}
          onClick={() => {
            if (p.history) {
              p.history.load()
              setLoading(true)
            } else setDraft(p.items)
          }}
        >
          <Forward className="draft-icon" size={17} aria-hidden="true" />
          <span className="draft-full">{t('handoff.menu')}</span>
          <span className="draft-short">{t('handoff.short')}</span>
        </button>
      )}
      {draft !== undefined && <Preview {...p} offline={blocked} snapshot={draft} done={() => setDraft(undefined)} />}
    </>
  )
}

function Preview({
  hostId,
  worktreeId,
  store,
  agent,
  offline,
  snapshot,
  sessionId,
  items,
  done,
}: Props & { snapshot: AgentItem[]; done(): void }) {
  const { t } = useI18n()
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  const agents = usePitter(store, (s) => s.agentsAvailable[hostId]) ?? []
  const [pick, setPick] = useState<Destination>(() => ({ agent: agents.find((a) => a !== agent) ?? agents[0] ?? '' }))
  const [strategy, setStrategy] = useState<HandoffStrategy>('budgeted')
  const { text: original, ...info } = useMemo(
    () => handoffContext(snapshot, strategy === 'full' ? 256 * 1024 : 36000, strategy),
    [snapshot, strategy],
  )
  const [text, setText] = useState(original)
  const changed =
    items.length !== snapshot.length ||
    items.some((item, i) => item.id !== snapshot[i]?.id || item.revision !== snapshot[i]?.revision)
  const ready = !changed && !offline && agents.includes(pick.agent) && !!text.trim() && quickPromptFits(text)
  function start() {
    if (!ready) return
    done()
    const id = store.startAgent({ hostId, worktreeId }, pick.agent)
    if (pick.model) void store.setAgentOption(id, 'model', pick.model)
    if (pick.effort) void store.setAgentOption(id, 'effort', pick.effort)
    if (store.sendAgent(id, text, [], true, true, { sessionId, ...info, edited: text !== original }) === false)
      store.notify(t('handoff.changed'))
  }
  return (
    <dialog
      ref={dialog}
      className="ui-dialog fork-dialog handoff-dialog"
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
        {t('handoff.context')}
        <select
          className="ui-input"
          value={strategy}
          onChange={(e) => {
            const next = e.target.value as HandoffStrategy
            setStrategy(next)
            setText(handoffContext(snapshot, next === 'full' ? 256 * 1024 : 36000, next).text)
          }}
        >
          {handoffStrategies.map((key) => (
            <option key={key} value={key}>
              {t(`control.${key}`)}
            </option>
          ))}
        </select>
      </label>
      <details>
        <summary>{t('control.budget', { count: text.length })}</summary>
        {t('control.omitted', info.omitted)} · {t('control.private')}
      </details>
      {changed && <p role="alert">{t('handoff.recheck')}</p>}
      <label>
        {t('handoff.preview')}
        <textarea className="ui-input" rows={9} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      {!agents.length && <p role="alert">{t('handoff.none')}</p>}
      {!quickPromptFits(text) && <p role="alert">{t('handoff.incomplete')}</p>}
      <footer>
        <ActionButton type="button" disabled={text === original} onClick={() => setText(original)}>
          {t('handoff.restore')}
        </ActionButton>
        <ActionButton type="button" onClick={done}>
          {t('add.cancel')}
        </ActionButton>
        <ActionButton variant="primary" type="button" disabled={!ready} onClick={start}>
          {t('handoff.start')}
        </ActionButton>
      </footer>
    </dialog>
  )
}
