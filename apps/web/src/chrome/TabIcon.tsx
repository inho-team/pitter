import { Database } from 'lucide-react'
import type { BrowserPage, Member } from '@pitter/protocol'
import { EngineMark } from '../agent/EngineMark.js'
import type { Tab } from '../api/store.js'
import type { PitterClient } from '../api/client.js'
import { SiteIcon } from '../browser/SiteIcon.js'
import {
  AgentIcon,
  CubeIcon,
  FileIcon,
  FolderIcon,
  GlobeIcon,
  LogIcon,
  MonitorIcon,
  PhoneIcon,
  TerminalIcon,
} from '../theme/icons.js'
import { Avatar } from './AgentsPanel.js'
import { VIEWS } from '../views/view-look.js'
/** The bot a chat or direct message tab talks to. */
function botOf(tab: Tab, members: Member[]): Member | undefined {
  if (tab.kind === 'room') return members.find((m) => tab.roomId === `dm:${m.id}`)
  return tab.kind === 'agent' && tab.memberId ? members.find((m) => m.id === tab.memberId) : undefined
}

/** Bot과 하는 대화는 모델 대신 그 Bot의 아바타를 보인다. */
export const TabIcon = ({
  tab,
  size,
  members,
  site,
}: {
  tab: Tab
  size: number
  members: Member[]
  /** 브라우저 탭의 사이트 아이콘. */
  site?: { api: PitterClient['browser']; pages: Record<string, BrowserPage> } | undefined
}) => {
  if (tab.kind === 'db-query') return <Database size={size} color={tab.production ? 'var(--redtext)' : undefined} />
  if (site && tab.kind === 'browser') return <SiteIcon api={site.api} url={site.pages[tab.pageId]?.icon} size={size} />
  if (tab.kind === 'view') {
    const { Icon } = VIEWS[tab.view]
    return <Icon size={size} />
  }
  const bot = botOf(tab, members)
  if (bot) return <Avatar m={bot} size={size + 2} font={Math.round(size * 0.6)} />
  return tab.kind === 'agent' ? (
    tab.assistant ? (
      <AgentIcon size={size} />
    ) : (
      <EngineMark agent={tab.agent} size={size} />
    )
  ) : tab.kind === 'room' ? (
    <b aria-hidden>#</b>
  ) : tab.kind === 'files' ? (
    <FolderIcon size={size} />
  ) : tab.kind === 'file' || tab.kind === 'remote-file' ? (
    <FileIcon size={size} />
  ) : tab.kind === 'browser' || tab.kind === 'space' ? (
    <GlobeIcon size={size} />
  ) : tab.kind === 'device' ? (
    <PhoneIcon size={size} />
  ) : tab.kind === 'screen' ? (
    <MonitorIcon size={size} />
  ) : tab.kind === 'log' ? (
    <LogIcon size={size} />
  ) : tab.kind === 'scene' ? (
    <CubeIcon size={size} />
  ) : (
    <TerminalIcon size={size} />
  )
}
