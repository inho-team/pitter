import { RowMenu } from '../chrome/RowMenu.js'
import { DEFAULT_ASSISTANT, memberSession, memberStatus } from '@pitter/protocol'
import { Pin } from 'lucide-react'
import type { CSSProperties } from 'react'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { Avatar, MemberBadge } from '../chrome/AgentsPanel.js'

/** An assistant without a given name is called by the name in the UI language. */
export const assistantName = (name: string, t: ReturnType<typeof useI18n>['t']) =>
  name === DEFAULT_ASSISTANT.name ? t('assistant.name') : name

/**
 * The default bot at the top of the Bots list. Opens the one assistant conversation that always exists.
 * Workflows are not supported yet, so there is no button for them.
 */
export function DefaultBotRow({
  store,
  onOpen,
  onEdit,
  large,
}: {
  store: PitterStore
  onOpen?: () => void
  onEdit?: () => void
  large?: boolean
}) {
  const { t } = useI18n()
  const main = usePitter(store, (s) => s.assistant)
  const bot = usePitter(store, (s) => s.assistantBot)
  const agents = usePitter(store, (s) => s.agents)
  const selected = usePitter(store, (s) =>
    s.tabs.some((x) => x.id === s.activeTabId && x.kind === 'agent' && x.assistant),
  )
  const bound = main ? { session: main } : {}
  const status = memberStatus(bound, agents)
  const chat = () => {
    if (!store.openAssistant()) return store.notify(new Error(t('assistant.noLocal')))
    onOpen?.()
  }
  const open = (
    <button
      className="row"
      data-default-bot
      aria-pressed={selected}
      onClick={chat}
      style={{
        flex: 1,
        minWidth: 0,
        display: 'flex',
        alignItems: 'center',
        gap: large ? 12 : 10,
        minHeight: large ? 60 : 44,
        padding: large ? '10px 8px' : '4px 8px',
        borderRadius: large ? 12 : 8,
        background: selected ? 'var(--active)' : undefined,
        textAlign: 'left',
        color: 'var(--text)',
      }}
    >
      <Avatar m={bot} size={large ? 40 : 30} font={large ? 16 : 13} />
      <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: large ? 3 : 2 }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ ...ellipsis, fontSize: large ? 15 : 13, fontWeight: 600 }}>{assistantName(bot.name, t)}</span>
          <span role="img" aria-label={t('assistant.default')} title={t('assistant.default')} style={pinned}>
            <Pin size={large ? 14 : 12} />
          </span>
          <MemberBadge status={status} {...(large ? { large } : {})} />
        </span>
        <span
          style={{
            ...ellipsis,
            fontSize: large ? 13 : 12,
            color: status === 'need' ? 'var(--bot-warning, var(--redtext))' : 'var(--text4)',
          }}
        >
          {memberSession(bound, agents)?.lastMessage ?? t('assistant.main')}
        </span>
      </span>
    </button>
  )
  return (
    <RowMenu
      name={assistantName(bot.name, t)}
      items={[
        ...(onEdit ? [{ label: t('team.memberSettings'), run: onEdit }] : []),
        { label: t('room.main'), run: chat },
      ]}
      style={{ alignItems: 'center' }}
    >
      {open}
    </RowMenu>
  )
}

const ellipsis: CSSProperties = { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }
const pinned: CSSProperties = { display: 'grid', flex: 'none', color: 'var(--muted)' }
