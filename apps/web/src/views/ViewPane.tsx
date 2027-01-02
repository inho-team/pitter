import { Schedule } from '../schedule/Schedule.js'
import type { TicketStatus } from '@pitter/protocol'
import { usePitter, type PitterStore, type ViewTab } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { KanbanPane } from '../ticket/KanbanPane.js'
import { lazyPanel } from '../lazy-panel.js'

const KnowledgePane = lazyPanel(() => import('../knowledge/KnowledgePane.js').then((m) => m.KnowledgePane))
const MailPane = lazyPanel(() => import('../mail/MailPane.js').then((m) => m.MailPane))
const Studio = lazyPanel(() => import('../studio/Studio.js').then((m) => m.Studio))
const TradingPane = lazyPanel(() => import('../trading/TradingPane.js').then((m) => m.TradingPane))
const Videos = lazyPanel(() => import('../video/Videos.js').then((m) => m.Videos))
const WorkBoardPane = lazyPanel(() => import('../chrome/WorkBoardPane.js').then((m) => m.WorkBoardPane))
const WorkPane = lazyPanel(() => import('../work/WorkPane.js').then((m) => m.WorkPane))

type Props = {
  mobile?: boolean
  store: PitterStore
  tab: ViewTab
  active: boolean
  /** 채널·DM에서 시킨 세션의 Bot. */
  owners: Map<string, string>
  onTicket(at: { id?: string; status?: TicketStatus }): void
  onChat(at: { hostId: string; sessionId: string }): void
  /** orca의 자동화 화면. 이 컴퓨터의 창에서만 준다. */
  onAutomations?: (() => void) | undefined
}

/** 탭으로 여는 작업 화면. 다른 탭을 보는 동안에도 쓰던 글과 고른 것을 남긴다. */
export function ViewPane({ mobile = false, store, tab, active, owners, onTicket, onChat, onAutomations }: Props) {
  const { t } = useI18n()
  switch (tab.view) {
    case 'workBoard':
      return <WorkBoardPane store={store} />
    case 'board':
      return <Board store={store} onTicket={onTicket} />
    case 'calendar':
      return (
        <Schedule store={store} active={active} openTicket={(id) => onTicket({ id })} onAutomations={onAutomations} />
      )
    case 'work':
      // 보는 동안만 서버에 카드를 달라고 한다.
      return active ? (
        <WorkPane
          store={store}
          owners={owners}
          onChat={onChat}
          onVideo={(id) => store.openView('videos', t('video.title'), id)}
        />
      ) : null
    case 'mail':
      return <MailPane store={store} active={active} />
    case 'studio':
      return <Studio store={store} active={active} pick={tab.pick} />
    case 'videos':
      return <Videos mobile={mobile} store={store} active={active} pick={tab.pick} />
    case 'trading':
      return <TradingPane client={store.client.paperTrades} active={active} />
    case 'knowledge':
      return <KnowledgePane client={store.client} />
  }
}

function Board({ store, onTicket }: Pick<Props, 'store' | 'onTicket'>) {
  const tickets = usePitter(store, (s) => s.tickets)
  const members = usePitter(store, (s) => s.members)
  const agents = usePitter(store, (s) => s.agents)
  return (
    <KanbanPane
      tickets={tickets}
      members={members}
      agents={agents}
      onMove={(id, status, order) => void store.patchTicket(id, { status, order }).catch(() => {})}
      onOpen={(id) => onTicket({ id })}
      onNew={(status) => onTicket({ status })}
    />
  )
}
