import { QuietHost } from './QuietHost.js'
import { Unread, useSessionMenu } from './Attention.js'
import { PromptCacheTimer } from './PromptCacheTimer.js'
import type { AgentSummary, HostSummary, TreeTerminal } from '@pitter/protocol'
import { terminalForegroundText } from '@pitter/app-core/terminal-foreground'
import { EngineMark } from '../agent/EngineMark.js'
import { useI18n, serverText } from '../i18n/index.js'
import { TerminalIcon } from '../theme/icons.js'
import { AgentBadge, SpaceButton } from './AgentsPanel.js'
import { Guides, navRow, type Guide } from './tree-parts.js'

const agentTip = (s: AgentSummary) => (s.lastMessage ? `${s.title}\n${s.lastMessage}` : s.title)

export function AgentRow(p: { s: AgentSummary; level: number; guide: Guide; onOpen(): void; onSpace?: () => void }) {
  const { s } = p
  return (
    <div className="row" data-kind="agent" data-session={s.sessionId} style={{ display: 'flex', alignItems: 'center' }}>
      <Guides {...p.guide} />
      <button
        {...navRow(p.level)}
        {...useSessionMenu(s)}
        title={agentTip(s)}
        onClick={p.onOpen}
        style={{
          flex: 1,
          minWidth: 0,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          height: 32,
          padding: '0 8px 0 2px',
          textAlign: 'left',
        }}
      >
        <EngineMark agent={s.agent} size={14} />
        <span
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 'calc(var(--app-size, 13px) - 0.5px)',
            color: 'var(--text3)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {s.title}
        </span>
        <PromptCacheTimer sessions={[s]} />
        <Unread s={s} />
        <AgentBadge s={s} />
      </button>
      {p.onSpace && <SpaceButton onClick={p.onSpace} style={{ marginTop: 0 }} />}
    </div>
  )
}

export function TerminalRow(p: {
  term: TreeTerminal
  agent?: AgentSummary | undefined
  level: number
  guide: Guide
  onOpen(): void
}) {
  const { term, onOpen } = p
  const { t } = useI18n()
  const foreground = terminalForegroundText(term)
  const title = term.recoveryError
    ? t('term.recoverFailed')
    : term.ended
      ? t('term.endedTip')
      : p.agent && agentTip(p.agent)
  return (
    <button
      className="row"
      data-kind="terminal"
      {...navRow(p.level)}
      {...useSessionMenu(p.agent)}
      data-terminal-id={term.id}
      data-ended={term.ended}
      title={[title, foreground].filter(Boolean).join('\n') || undefined}
      onClick={onOpen}
      style={{
        width: '100%',
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        height: 32,
        padding: '0 8px 0 0',
        textAlign: 'left',
        opacity: term.ended ? 0.55 : undefined,
      }}
    >
      <Guides {...p.guide} />
      {p.agent ? (
        <EngineMark agent={p.agent.agent} size={14} />
      ) : (
        <TerminalIcon size={13} style={{ color: 'var(--muted)' }} />
      )}
      <span style={{ flex: 1, minWidth: 0 }}>
        <span
          className="mono"
          style={{
            display: 'block',
            fontSize: 'calc(var(--app-size, 13px) - 0.5px)',
            color: 'var(--text3)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            lineHeight: foreground ? 1.1 : undefined,
          }}
        >
          {term.title}
          {term.parentTerminalId && ' → ' + term.parentTerminalId}
        </span>
        {foreground && (
          <bdi
            style={{
              display: 'block',
              color: 'var(--muted)',
              fontSize: 'calc(var(--app-size, 13px) - 2px)',
              lineHeight: 1.1,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {terminalForegroundText(term, true)}
          </bdi>
        )}
      </span>
      {p.agent && !term.ended && <PromptCacheTimer sessions={[p.agent]} />}
      {p.agent?.progress !== undefined && <small>{p.agent.progress}%</small>}
      <Unread s={p.agent} />
      <AgentBadge s={p.agent} />
    </button>
  )
}

export function HostState({ host, now }: { host: HostSummary; now: number }) {
  const { t } = useI18n()
  const right = {
    marginLeft: 'auto',
    flex: 'none',
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    fontSize: 12,
  } as const
  if (host.state !== 'connected' && host.alwaysOn === false) return <QuietHost host={host} />
  if (host.state === 'connecting')
    return <span style={{ ...right, color: 'var(--muted)' }}>{t('host.connecting')}</span>
  if (host.state === 'disconnected') {
    const seconds = Math.max(0, Math.ceil(((host.retryAt ?? now) - now) / 1000))
    return (
      <span title={serverText(host.reason) ?? ''} style={{ ...right, color: 'var(--bot-warning, var(--redtext))' }}>
        <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--need)' }} />
        {t('host.disconnected')}
        <span style={{ color: 'var(--muted)' }}>{t('host.retryIn', { seconds })}</span>
      </span>
    )
  }
  return (
    <span style={right}>
      {host.verified === false && (
        <span
          title={t('host.unverifiedTip')}
          style={{
            padding: '1px 6px',
            borderRadius: 4,
            fontSize: 12,
            fontWeight: 600,
            lineHeight: '15px',
            background: 'var(--tagamber)',
            color: 'var(--hash)',
          }}
        >
          {t('host.unverified')}
        </span>
      )}
      <span style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--done-dot, var(--green))' }} />
    </span>
  )
}
