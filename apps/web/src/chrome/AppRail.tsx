import { createPortal } from 'react-dom'
import { isRailView, toolLooks, type RailPanel, type RailTool, type RailView } from './rail-tools.js'
import { inRailPicker, RailPicker } from './RailPicker.js'
import { useState, useRef, useEffect } from 'react'
import type { ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import { HashIcon, TeamIcon, BellIcon, GearIcon, LayersIcon, PlusIcon, SearchIcon } from '../theme/icons.js'

/** 레일이 차지하는 폭(테두리 포함). tokens.css의 .rail과 같은 값이다. */
export const RAIL_WIDTH = 48

export type LeftPanel = 'workspaces' | RailPanel | 'spaces' | 'agents' | 'connections' | 'notifications'

type Props = {
  /** 지금 왼쪽에 보이는 패널. 서랍이 닫혀 있으면 없다. */
  panel: LeftPanel | undefined
  tools?: RailTool[]
  autoHide?: boolean
  needsYou: number
  onPanel(panel: LeftPanel): void
  /** Opens a tool that has its own tab. */
  onView(view: RailView): void
  /** Puts a tool on the rail or takes it off. */
  onTool(tool: RailTool, on: boolean): void
  onSettings(): void
  /** 빠른 이동(⌘K). */
  onMove(): void
}

/** Panel buttons toggle the sidebar. Tools with their own tab open it, even with the sidebar closed. */
export function AppRail(p: Props) {
  const { t } = useI18n()
  const [shown, reveal] = useState(false)
  const [picker, setPicker] = useState<HTMLButtonElement>()
  const root = useRef<HTMLDivElement>(null)
  const edge = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!shown) return
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node) && !inRailPicker(e.target)) reveal(false)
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
        {!!p.tools?.length && (
          <span role="separator" style={{ width: 22, flex: '0 0 1px', background: 'var(--muted)', opacity: 0.38 }} />
        )}
        {p.tools?.map((id) => {
          const { title, Icon } = toolLooks[id]
          return (
            <RailButton
              key={id}
              {...(id === 'ssh' ? { screen: 'connections' } : {})}
              label={t(title)}
              {...(isRailView(id) ? {} : { on: p.panel === id })}
              onClick={() => (isRailView(id) ? p.onView(id) : p.onPanel(id))}
            >
              <Icon size={20} stroke={1.75} />
            </RailButton>
          )
        })}
        <RailButton
          screen="rail-tools"
          label={t('rail.addTools')}
          expanded={!!picker}
          onClick={(button) => setPicker(picker ? undefined : button)}
        >
          <PlusIcon size={20} stroke={1.75} />
        </RailButton>
        <span style={{ flex: 1 }} />
        <RailButton screen="search" label={t('move.title')} onClick={p.onMove}>
          <SearchIcon size={20} stroke={1.75} />
        </RailButton>
        <RailButton screen="settings" label={t('header.settings')} onClick={p.onSettings}>
          <GearIcon size={20} stroke={1.75} />
        </RailButton>
      </div>
      {picker && (
        <RailPicker anchor={picker} enabled={p.tools ?? []} onTool={p.onTool} onClose={() => setPicker(undefined)} />
      )}
    </nav>
  )
  if (!p.autoHide) return rail
  return (
    <div
      className="rail-auto"
      ref={root}
      onMouseLeave={() => {
        if (!picker && !root.current?.querySelector(':focus-visible')) reveal(false)
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget) && !inRailPicker(e.relatedTarget)) reveal(false)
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
  /** Set on a button that opens a menu. */
  expanded?: boolean
  onClick(button: HTMLButtonElement): void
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
      onClick={(e) => {
        setAnchor(undefined)
        p.onClick(e.currentTarget)
      }}
      {...(p.on === undefined ? {} : { 'aria-pressed': p.on })}
      {...(p.expanded === undefined ? {} : { 'aria-haspopup': 'menu' as const, 'aria-expanded': p.expanded })}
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
