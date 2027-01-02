import { createPortal } from 'react-dom'
import { toolLabels, type RailTool } from './rail-tools.js'
import { useState, useRef, useEffect } from 'react'
import type { ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import {
  HashIcon,
  TeamIcon,
  DatabaseIcon,
  TerminalIcon,
  FolderIcon,
  BellIcon,
  GearIcon,
  LayersIcon,
  SearchIcon,
  ServerIcon,
  TicketsIcon,
  WorkIcon,
} from '../theme/icons.js'

/** 레일이 차지하는 폭(테두리 포함). tokens.css의 .rail과 같은 값이다. */
export const RAIL_WIDTH = 48

const icons = { db: DatabaseIcon, sftp: FolderIcon, ssh: TerminalIcon, drive: ServerIcon, work: WorkIcon }
export type LeftPanel =
  'workspaces' | Exclude<RailTool, 'work'> | 'spaces' | 'agents' | 'tickets' | 'connections' | 'notifications'

type Props = {
  /** 지금 왼쪽에 보이는 패널. 서랍이 닫혀 있으면 없다. */
  panel: LeftPanel | undefined
  tools?: RailTool[]
  autoHide?: boolean
  needsYou: number
  onPanel(panel: LeftPanel): void
  onWork(): void
  onSettings(): void
  /** 빠른 이동(⌘K). */
  onMove(): void
}

/** Panel buttons toggle the sidebar. Work opens its own tab, even with the sidebar closed. */
export function AppRail(p: Props) {
  const { t } = useI18n()
  const [shown, reveal] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const edge = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!shown) return
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) reveal(false)
    }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [shown])
  const rail = (
    <nav className="rail" aria-label={t('rail.label')}>
      <div className="rail-items">
        <RailButton
          label={p.needsYou > 0 ? t('header.needsYou', { count: p.needsYou }) : t('rail.notifications')}
          accessibleName={p.needsYou > 0 ? undefined : t('rail.openNotifications')}
          on={p.panel === 'notifications'}
          onClick={() => p.onPanel('notifications')}
        >
          <BellIcon size={20} stroke={1.75} />
          {p.needsYou > 0 && <span className="rail-badge">{p.needsYou > 99 ? '99+' : p.needsYou}</span>}
        </RailButton>
        <RailButton label={t('rail.workspaces')} on={p.panel === 'workspaces'} onClick={() => p.onPanel('workspaces')}>
          <LayersIcon size={20} stroke={1.75} />
        </RailButton>
        <RailButton label={t('channel.channels')} on={p.panel === 'spaces'} onClick={() => p.onPanel('spaces')}>
          <HashIcon size={20} stroke={1.75} />
        </RailButton>
        <RailButton screen="bots" label={t('rail.team')} on={p.panel === 'agents'} onClick={() => p.onPanel('agents')}>
          <TeamIcon size={20} stroke={1.75} />
        </RailButton>
        <RailButton
          screen="tickets"
          label={t('right.tickets')}
          on={p.panel === 'tickets'}
          onClick={() => p.onPanel('tickets')}
        >
          <TicketsIcon size={20} stroke={1.75} />
        </RailButton>
        {!!p.tools?.length && (
          <span role="separator" style={{ width: 22, flex: '0 0 1px', background: 'var(--muted)', opacity: 0.38 }} />
        )}
        {p.tools?.map((id) => {
          const Icon = icons[id]
          return (
            <RailButton
              key={id}
              {...(id === 'ssh' ? { screen: 'connections' } : {})}
              label={t(toolLabels[id])}
              {...(id === 'work' ? {} : { on: p.panel === id })}
              onClick={() => (id === 'work' ? p.onWork() : p.onPanel(id))}
            >
              <Icon size={20} stroke={1.75} />
            </RailButton>
          )
        })}
        <span style={{ flex: 1 }} />
        <RailButton screen="search" label={t('move.title')} onClick={p.onMove}>
          <SearchIcon size={20} stroke={1.75} />
        </RailButton>
        <RailButton screen="settings" label={t('header.settings')} onClick={p.onSettings}>
          <GearIcon size={20} stroke={1.75} />
        </RailButton>
      </div>
    </nav>
  )
  if (!p.autoHide) return rail
  return (
    <div
      className="rail-auto"
      ref={root}
      onMouseLeave={() => {
        if (!root.current?.querySelector(':focus-visible')) reveal(false)
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) reveal(false)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          reveal(false)
          edge.current?.focus()
        }
      }}
    >
      <button
        className="rail-edge"
        aria-label={t('settings.railShow')}
        aria-expanded={shown}
        ref={edge}
        onPointerEnter={(e) => {
          if (e.pointerType === 'mouse') reveal(true)
        }}
        onClick={() => {
          reveal(true)
          requestAnimationFrame(() => root.current?.querySelector<HTMLButtonElement>('nav button')?.focus())
        }}
      />
      {shown && rail}
    </div>
  )
}

function RailButton(p: {
  /** Name that screen capture clicks in any language (public/demo-screens.json). */
  screen?: string
  label: string
  on?: boolean
  accessibleName?: string | undefined
  onClick(): void
  children: ReactNode
}) {
  const [anchor, setAnchor] = useState<DOMRect>()
  return (
    <button
      className="rail-button"
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse') setAnchor(e.currentTarget.getBoundingClientRect())
      }}
      onPointerLeave={() => setAnchor(undefined)}
      onFocus={(e) => {
        if (e.currentTarget.matches(':focus-visible')) setAnchor(e.currentTarget.getBoundingClientRect())
      }}
      onBlur={() => setAnchor(undefined)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') setAnchor(undefined)
      }}
      data-screen={p.screen}
      aria-label={p.accessibleName ?? p.label}
      onClick={() => {
        setAnchor(undefined)
        p.onClick()
      }}
      {...(p.on === undefined ? {} : { 'aria-pressed': p.on })}
    >
      {p.children}
      {anchor &&
        createPortal(
          <span
            className="kr rail-tip"
            role="tooltip"
            style={{ top: anchor.top + anchor.height / 2, left: anchor.right + 8 }}
          >
            {p.label}
          </span>,
          document.body,
        )}
    </button>
  )
}
