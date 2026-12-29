import type { ComputerAsk } from '@pitter/protocol'
import { useState } from 'react'
import { ActivityLabel, takeFromChat } from '../screen/ScreenActivity.js'
import { canWatchScreen, usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'

import { ActionHistory } from './ActionHistory.js'

export function ChatComputer(props: Parameters<typeof Controls>[0]) {
  const { store, hostId, sessionId } = props
  const active = usePitter(store, (s) =>
    [...s.computerAsks, ...s.computerUses].some(
      (x) => x.session.hostId === hostId && x.session.sessionId === sessionId,
    ),
  )
  const api = store.client.computer.timeline
  return (
    <>
      {api && (
        <ActionHistory
          key={JSON.stringify([hostId, sessionId])}
          api={api}
          chat={{ hostId, sessionId }}
          active={active}
        />
      )}
      <Controls {...props} />
    </>
  )
}

/** Above the chat input: the card requesting app control, the in-control indicator with Stop, and turning a refusal into permission. */
function Controls({
  store,
  hostId,
  sessionId,
  mobile,
}: {
  store: PitterStore
  hostId: string
  sessionId: string
  mobile: boolean
}) {
  const { t } = useI18n()
  const paused = usePitter(store, (s) => s.computerPaused)
  const allAsks = usePitter(store, (s) => s.computerAsks)
  const hosts = usePitter(store, (s) => s.hosts)
  const controls = usePitter(store, (s) => s.computerControls).filter(
    (item) => item.session?.hostId === hostId && item.session.sessionId === sessionId && item.state !== 'idle',
  )
  const allUses = usePitter(store, (s) => s.computerUses)
  /** The answer sent. The card disappears when the server sends a new list. */
  const [busy, setBusy] = useState<string>()
  const mine = (x: { session: { hostId: string; sessionId: string } }) =>
    x.session.hostId === hostId && x.session.sessionId === sessionId
  const asks = allAsks.filter(mine)
  const uses = allUses.filter(mine)
  if (paused) return <ComputerPause store={store} />
  if (!asks.length && !uses.length && !controls.length) return null

  const run = (id: string, work: Promise<void>) => {
    setBusy(id)
    work.catch((e: unknown) => {
      setBusy(undefined)
      store.notify(e)
    })
  }
  const { computer } = store.client
  const allowed = new Map<string, string[]>()
  for (const u of uses)
    if (u.state === 'allowed')
      allowed.set(u.host, [
        ...(allowed.get(u.host) ?? []),
        u.access === 'computer:read'
          ? t('computer.readOnly', { app: u.app.name })
          : u.policy?.until
            ? t('policy.until', { app: u.app.name, time: new Date(u.policy.until).toLocaleString() })
            : u.app.name,
      ])
  const button = {
    flex: 'none',
    height: mobile ? 44 : 28,
    padding: '0 12px',
    borderRadius: 8,
    border: '1px solid var(--line2)',
    fontSize: 12.5,
    color: 'var(--text)',
  } as const
  const line = { display: 'flex', alignItems: 'center', gap: 10, fontSize: 12.5, color: 'var(--text3)' } as const

  return (
    <div
      style={{
        flex: 'none',
        maxWidth: 768,
        width: '100%',
        margin: '0 auto',
        padding: mobile ? '10px 16px 0' : '10px 24px 0',
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
    >
      {controls.map((item) => {
        const take = item.state === 'waiting' || item.state === 'ai'
        return (
          <div key={item.hostId} style={line}>
            <ActivityLabel activity={item} />
            {canWatchScreen(hosts.find((h) => h.id === item.hostId)) ? (
              <button style={button} onClick={() => (take ? takeFromChat(store, item) : store.openScreen(item.hostId))}>
                {t(take ? 'screen.takeover' : 'screen.watch')}
              </button>
            ) : (
              <span>{t('screen.direct')}</span>
            )}
          </div>
        )
      })}
      {allowed.size > 0 && (
        <div style={line}>
          <div style={{ flex: 1, minWidth: 0 }}>
            {[...allowed].map(([host, apps]) => (
              <div key={host} style={{ overflowWrap: 'anywhere' }}>
                {t('computer.using', { apps: apps.join(', '), host })}
              </div>
            ))}
          </div>
          <button
            style={{ ...button, color: 'var(--redtext)' }}
            onClick={() => computer.stop({ hostId, sessionId }).catch(store.notify)}
          >
            {t('computer.stop')}
          </button>
        </div>
      )}
      {allowed.size > 0 && <ComputerPause store={store} />}
      {uses
        .filter((u) => u.state === 'denied')
        .map((u) => (
          <div key={u.id} style={line}>
            <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
              {t(u.access === 'computer:read' ? 'computer.deniedRead' : 'computer.denied', {
                app: u.app.name,
                host: u.host,
              })}
            </span>
            <button
              style={button}
              aria-label={`${u.app.name} ${t('computer.permit')}`}
              onClick={() => computer.permit(u.id).catch(store.notify)}
            >
              {t('computer.permit')}
            </button>
          </div>
        ))}
      {asks.map((a) => (
        <Card
          key={a.id}
          ask={a}
          busy={busy === a.id}
          mobile={mobile}
          onPolicy={
            computer.policy
              ? (mode) =>
                  run(
                    a.id,
                    computer.policy!(a.hostId, {
                      appId: a.app.id,
                      askId: a.id,
                      ...(mode === 'exec-allow' ? { mode, minutes: 30 } : { mode }),
                    }),
                  )
              : undefined
          }
          onAnswer={(allow) => run(a.id, computer.answer(a.id, allow))}
        />
      ))}
    </div>
  )
}

function Card({
  ask,
  busy,
  mobile,
  onPolicy,
  onAnswer,
}: {
  ask: ComputerAsk
  busy: boolean
  mobile: boolean
  onPolicy: ((mode: 'deny' | 'read' | 'exec-allow') => void) | undefined
  onAnswer(allow: boolean): void
}) {
  const { t } = useI18n()
  const at = { app: ask.app.name, host: ask.host }
  const read = ask.kind === 'use' && ask.access === 'computer:read'
  const title = t(read ? 'computer.ask.read' : ask.kind === 'use' ? 'computer.ask.use' : 'computer.ask.front', at)
  const facts =
    ask.kind === 'use'
      ? [
          ...(read
            ? []
            : ask.running
              ? ask.launch
                ? [t('computer.ask.launch', { launch: ask.launch })]
                : []
              : [t('computer.ask.closed', { launch: ask.launch ?? ask.app.id })]),
          ...(ask.browser ? [t(read ? 'computer.ask.readBrowser' : 'computer.ask.browser')] : []),
          t(read ? 'computer.ask.readMeaning' : 'computer.ask.useMeaning'),
        ]
      : [
          [
            `${t(`computer.act.${ask.action}`)}${ask.on ? `: ${ask.on}` : ''}`,
            ...(ask.chars === undefined ? [] : [t('computer.ask.chars', { n: ask.chars })]),
          ].join(' '),
          t('computer.ask.frontMeaning'),
        ]
  const button = {
    flex: mobile ? 1 : 'none',
    height: mobile ? 44 : 32,
    padding: '0 14px',
    borderRadius: 8,
    opacity: busy ? 0.45 : 1,
  } as const
  return (
    <div
      role="group"
      aria-label={title}
      style={{
        padding: '12px 14px',
        border: '1px solid var(--line2)',
        borderRadius: 10,
        background: 'var(--surface)',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        fontSize: 12.5,
        lineHeight: 1.5,
        color: 'var(--text3)',
        overflowWrap: 'anywhere',
      }}
    >
      <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>{title}</span>
      <span className="mono" style={{ fontSize: 11.5, color: 'var(--muted)' }}>
        {ask.app.id}
      </span>
      <span style={{ fontSize: 13, color: 'var(--text2)' }}>{t('computer.ask.reason', { reason: ask.reason })}</span>
      {ask.kind === 'use' && onPolicy && (
        <details>
          <summary>{t('policy.future')}</summary>
          {(['read', 'exec-allow', 'deny'] as const).map((mode) => (
            <button key={mode} style={button} disabled={busy} onClick={() => onPolicy(mode)}>
              {t(mode === 'exec-allow' ? 'policy.auto' : `policy.${mode}`)}
            </button>
          ))}
        </details>
      )}
      {facts.map((f) => (
        <span key={f}>{f}</span>
      ))}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 4 }}>
        <button
          disabled={busy}
          onClick={() => onAnswer(false)}
          style={{ ...button, border: '1px solid var(--line2)', color: 'var(--text)' }}
        >
          {t('computer.ask.deny')}
        </button>
        <button
          disabled={busy}
          onClick={() => onAnswer(true)}
          style={{ ...button, background: 'var(--accent-fill)', color: 'var(--accent-on)', fontWeight: 600 }}
        >
          {t(ask.kind === 'use' ? 'computer.ask.allow' : 'computer.ask.allowOnce')}
        </button>
      </div>
    </div>
  )
}

export function ComputerPause({ store }: { store: PitterStore }) {
  const { t } = useI18n()
  const guard = usePitter(store, (s) => s.computerGuard)
  const paused = usePitter(store, (s) => s.computerPaused)
  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', padding: 8, fontSize: 13 }}>
      <span>
        {t(
          paused
            ? 'computer.paused'
            : guard === 'armed'
              ? 'computer.shortcut'
              : guard === 'secure'
                ? 'computer.secure'
                : 'computer.unarmed',
        )}
      </span>
      <button
        className="computer-pause"
        style={{ color: 'var(--redtext)', padding: '0 8px' }}
        onClick={() => store.client.computer.global(paused ? 'resume' : 'pause').catch(store.notify)}
      >
        {t(paused ? 'computer.resume' : 'computer.pause')}
      </button>
    </div>
  )
}
