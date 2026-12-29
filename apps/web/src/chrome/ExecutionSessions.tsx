import { agentNames } from '@pitter/core-runtime/agent-names'
import { useEffect, useRef, useState } from 'react'
import { plainTerminalText } from '../terminal/session-context.js'
import { ApprovalCard } from '../agent/ApprovalCard.js'
import type { Agent, ExecutionApi } from '../api/client/execution.js'
import { useI18n } from '../i18n/index.js'

type Props = { api: ExecutionApi; id: string }
function useSession<S, C>(id: string, command: (id: string, change?: C) => Promise<S>) {
  const [snapshot, set] = useState<S>()
  const [busy, working] = useState(false)
  const [offline, fail] = useState(false)
  const [visible, show] = useState(!document.hidden)
  useEffect(() => {
    const update = () => show(!document.hidden)
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])
  useEffect(() => {
    if (!visible || offline || busy) return
    let active = true
    let timer: number
    async function read() {
      try {
        const next = await command(id)
        if (!active) return
        set(next)
      } catch {
        if (active) fail(true)
      }
    }
    if (snapshot) timer = window.setTimeout(read, 1500)
    else void read()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [command, id, busy, offline, visible, snapshot])
  async function send(change: C) {
    if (busy || offline) return false
    working(true)
    try {
      set(await command(id, change))
      return true
    } catch {
      fail(true)
      return false
    } finally {
      working(false)
    }
  }
  function reconnect() {
    set(undefined)
    fail(false)
  }
  return { snapshot, busy, offline, reconnect, send }
}

function Reconnect({ retry }: { retry: () => void }) {
  const { t } = useI18n()
  return (
    <div className="cleanup-actions">
      <span role="alert">{t('execution.offline')}</span>
      <button onClick={retry}>{t('execution.reconnect')}</button>
    </div>
  )
}

export function RemoteTerminal({ api, id }: Props) {
  const { t } = useI18n()
  const { snapshot, busy, offline, reconnect, send } = useSession(id, api.terminal)
  const [text, change] = useState('')
  const view = useRef<HTMLPreElement>(null)
  useEffect(() => {
    if (view.current) view.current.scrollTop = view.current.scrollHeight
  }, [snapshot?.output])
  if (offline) return <Reconnect retry={reconnect} />
  if (!snapshot) return <span role="status">{t('execution.loading')}</span>
  if (!snapshot.open)
    return (
      <div className="cleanup-actions">
        <button disabled={busy} onClick={() => void send({ op: 'terminal.open', cols: 80, rows: 24 })}>
          {t('execution.open')}
        </button>
      </div>
    )
  return (
    <>
      <pre className="execution-output mono" ref={view}>
        {plainTerminalText(snapshot.output)}
      </pre>
      <form
        className="cleanup-actions"
        onSubmit={(e) => {
          e.preventDefault()
          if (!busy && text) {
            void send({ op: 'terminal.input', data: text + '\r' })
            change('')
          }
        }}
      >
        <input
          aria-label={t('execution.command')}
          placeholder={t('execution.command')}
          autoComplete="off"
          spellCheck={false}
          value={text}
          onChange={(e) => change(e.target.value)}
        />
        <button disabled={busy || !text}>{t('execution.run')}</button>
        <button type="button" disabled={busy} onClick={() => void send({ op: 'terminal.input', data: '\x03' })}>
          {t('execution.interrupt')}
        </button>
        <button type="button" disabled={busy} onClick={() => void send({ op: 'terminal.close' })}>
          {t('execution.close')}
        </button>
      </form>
    </>
  )
}

export function RemoteChat({ api, id }: Props) {
  const { t } = useI18n()
  const { snapshot, busy, offline, reconnect, send } = useSession(id, api.chat)
  const [agent, choose] = useState<Agent>('codex')
  const [text, change] = useState('')
  if (offline) return <Reconnect retry={reconnect} />
  if (!snapshot) return <span role="status">{t('execution.loading')}</span>
  const { open, working, items } = snapshot
  const blocked = busy || working || !text.trim()
  return (
    <>
      {open && (
        <div className="execution-output">
          {items.map((item) => {
            if (item.kind === 'approval' && item.approval?.state === 'pending' && !item.historical) {
              const options = item.approval.options.filter(
                (o) => o.intent === 'allow_once' || o.intent === 'reject_once',
              )
              return (
                <div key={item.id + ':' + item.revision}>
                  <ApprovalCard
                    item={item}
                    approval={{ ...item.approval, options }}
                    disabled={busy}
                    mobile={false}
                    onApprove={(itemId, revision, optionId) => send({ op: 'chat.approve', itemId, revision, optionId })}
                  />
                  {!options.length && <span>{t('execution.owner')}</span>}
                </div>
              )
            }
            if (item.kind === 'question' && item.ask?.state === 'pending' && !item.historical)
              return <span key={item.id}>{t('execution.owner')}</span>
            if ((item.kind === 'user' || item.kind === 'assistant') && item.text)
              return (
                <p key={item.id}>
                  <strong>{t(item.kind === 'user' ? 'agent.you' : 'execution.agent')}</strong>
                  <br />
                  {item.text}
                </p>
              )
            return null
          })}
          {working && <span role="status">{t('agent.workingNow')}</span>}
        </div>
      )}
      <form
        className="cleanup-actions"
        onSubmit={(e) => {
          e.preventDefault()
          if (blocked) return
          void send(open ? { op: 'chat.send', text } : { op: 'chat.start', agent, text })
          change('')
        }}
      >
        {!open && (
          <select
            aria-label={t('execution.agent')}
            value={agent}
            disabled={busy}
            onChange={(e) => choose(e.target.value as Agent)}
          >
            {['codex', 'claude', 'antigravity'].map((a) => (
              <option key={a} value={a}>
                {agentNames[a]}
              </option>
            ))}
          </select>
        )}
        <textarea
          aria-label={t('execution.message')}
          placeholder={t('execution.message')}
          rows={2}
          value={text}
          onChange={(e) => change(e.target.value)}
        />
        <button disabled={blocked}>{t(open ? 'agent.send' : 'execution.start')}</button>
        {open && (
          <button type="button" disabled={busy} onClick={() => void send({ op: 'chat.stop' })}>
            {t('execution.stop')}
          </button>
        )}
      </form>
    </>
  )
}
