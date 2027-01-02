import { layers } from '../theme/layers.js'
import { Recovery } from '../errors/recovery.js'
import { Folder, Monitor } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { shownPane, tabStatus, usePitter, worktreeOf, type PitterStore, type PaneTab } from '../api/store.js'
import { tabMenuItems, type MenuItem } from '../chrome/tab-menu.js'
import { TabIcon, tabTitle } from '../chrome/TabRow.js'
import { useI18n } from '../i18n/index.js'
import { BackIcon, CloseIcon, PowerIcon, DotsIcon, PlusIcon } from '../theme/icons.js'
import { IconButton, StatusDot } from './parts.js'
import { useSessionTabs } from './session-tabs.js'

type Props = {
  store: PitterStore
  onBack(): void
  onNewTab(): void
  renderTab(tab: PaneTab, active: boolean): ReactNode
}

type StripProps = { store: PitterStore; tabs: PaneTab[]; activeId: string; onNewTab(): void }

function TabStrip({ store, tabs, activeId, onNewTab }: StripProps) {
  const { t } = useI18n()
  const agents = usePitter(store, (s) => s.agents)
  const members = usePitter(store, (s) => s.members)

  // Scroll the active tab into view when it is outside the strip.
  useEffect(() => {
    document.querySelector(`[data-mobile-tab="${activeId}"]`)?.scrollIntoView?.({ inline: 'nearest' })
  }, [activeId])

  return (
    <div style={{ height: 44, display: 'flex' }}>
      <div
        role="tablist"
        style={{ flex: 1, minWidth: 0, display: 'flex', overflowX: 'auto', paddingLeft: 8, scrollbarWidth: 'none' }}
      >
        {tabs.map((tab) => {
          const on = tab.id === activeId
          return (
            <button
              key={tab.id}
              role="tab"
              data-mobile-tab={tab.id}
              aria-selected={on}
              onClick={() => store.activate(tab.id)}
              style={{
                flex: 'none',
                maxWidth: 150,
                padding: '0 12px',
                display: 'flex',
                alignItems: 'center',
                gap: 7,
                fontSize: 13,
                color: on ? 'var(--text)' : 'var(--muted)',
                borderBottom: `2px solid ${on ? 'var(--accent)' : 'transparent'}`,
              }}
            >
              <TabIcon tab={tab} size={15} members={members} />
              <span style={ellipsis}>{tabTitle(tab)}</span>
              <StatusDot status={tabStatus(tab, agents)} />
            </button>
          )
        })}
      </div>
      <button
        aria-label={t('mobile.newTab')}
        onClick={onNewTab}
        style={{
          width: 48,
          flex: 'none',
          borderLeft: '1px solid var(--line)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--text)',
        }}
      >
        <PlusIcon size={18} />
      </button>
    </div>
  )
}

/** Phone session screen (section 5.0.2): header (back, title and subtitle, more), tab strip from two tabs on, and body. */
export function SessionScreen({ store, onBack, onNewTab, renderTab }: Props) {
  const { t } = useI18n()
  const tabs = useSessionTabs(store)
  const activeTabId = usePitter(store, (s) => s.activeTabId)
  const hosts = usePitter(store, (s) => s.hosts)
  const trees = usePitter(store, (s) => s.trees)
  const agents = usePitter(store, (s) => s.agents)
  const members = usePitter(store, (s) => s.members)
  const active = tabs.find((x) => x.id === activeTabId) ?? tabs.at(-1)
  /** The header already names the only tab, so the strip appears from the second one. */
  const only = tabs.length === 1 ? tabs[0] : undefined

  const subtitle = (() => {
    // 다른 탭은 워크트리가 없거나 제목이 이미 기기 이름이다.
    if (active?.kind !== 'terminal' && active?.kind !== 'agent' && active?.kind !== 'file' && active?.kind !== 'device')
      return undefined
    const hostId = active.kind === 'terminal' ? active.panes[0]?.hostId : active.hostId
    const host = hosts.find((h) => h.id === hostId)?.name ?? ''
    const wtId =
      active.kind === 'device'
        ? undefined
        : active.kind !== 'terminal'
          ? active.worktreeId
          : active.panes[0] && worktreeOf(store.get(), active.panes[0].hostId, active.panes[0].terminalId)?.worktreeId
    const wt = (trees[hostId ?? ''] ?? []).flatMap((r) => r.worktrees).find((w) => w.id === wtId)
    return { host, place: wt?.displayName }
  })()

  const pane = active?.kind === 'terminal' ? shownPane(active) : undefined
  /** 데스크톱의 탭 문맥 메뉴와 같은 항목에, 폰에만 필요한 나누기와 탭 닫기를 더한다. */
  const menu: SessionAction[] = active
    ? [
        ...(active.kind === 'terminal'
          ? [{ label: t('tabs.splitRight'), run: () => void store.splitRight(active.id).catch(store.notify) }]
          : []),
        ...tabMenuItems(store, active, t, pane),
        { label: t('mobile.closeTab'), line: true, closeTab: true, run: () => store.requestClose(active.id) },
      ]
    : []

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <div style={{ flex: 'none', background: 'var(--panel)', borderBottom: '1px solid var(--line)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '12px 8px 4px', position: 'relative' }}>
          <IconButton label={t('mobile.back')} onClick={onBack} style={{ color: 'var(--text)' }}>
            <BackIcon size={20} />
          </IconButton>
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
            <span style={{ minWidth: 0, display: 'flex', alignItems: 'center', gap: 7 }}>
              {only && <TabIcon tab={only} size={16} members={members} />}
              <span style={{ fontSize: 16, fontWeight: 600, ...ellipsis }}>{active ? tabTitle(active) : ''}</span>
              {only && <StatusDot status={tabStatus(only, agents)} />}
            </span>
            {subtitle && <Location key={active?.id} {...subtitle} />}
          </div>
          {(only || !active) && (
            <IconButton label={t('mobile.newTab')} onClick={onNewTab} style={{ color: 'var(--text4)' }}>
              <PlusIcon size={18} />
            </IconButton>
          )}
          <SessionActions menu={menu} />
        </div>
        {active && !only && <TabStrip store={store} tabs={tabs} activeId={active.id} onNewTab={onNewTab} />}
      </div>
      {active?.kind === 'terminal' && active.panes.length > 1 && (
        <div
          data-pane-strip
          style={{
            flex: 'none',
            display: 'flex',
            gap: 6,
            padding: '0 8px',
            overflowX: 'auto',
            borderBottom: '1px solid var(--line)',
            background: 'var(--panel)',
            scrollbarWidth: 'none',
          }}
        >
          {active.panes.map((p, i) => (
            <button
              key={`${p.hostId}/${p.terminalId}`}
              aria-pressed={p === pane}
              onClick={() => store.showPane(active.id, p)}
              style={{
                flex: 'none',
                maxWidth: 180,
                height: 44,
                padding: '0 12px',
                fontSize: 13,
                color: p === pane ? 'var(--text)' : 'var(--muted)',
                background: p === pane ? 'var(--active)' : 'transparent',
                ...ellipsis,
              }}
            >
              {t('mobile.pane', { n: i + 1, title: p.title })}
            </button>
          ))}
        </div>
      )}
      {tabs.map((tab) => (
        <div key={tab.id} style={{ flex: 1, minHeight: 0, display: tab.id === active?.id ? 'flex' : 'none' }}>
          <Recovery area={tab.kind} key={tab.id}>
            {() => renderTab(tab, tab.id === active?.id)}
          </Recovery>
        </div>
      ))}
    </div>
  )
}

const ellipsis = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const

/** Where the work happens. A long name is shortened until it is tapped. */
function Location({ host, place }: { host: string; place: string | undefined }) {
  const [full, setFull] = useState(false)
  const Icon = place ? Folder : Monitor
  const name = place ?? host
  if (!name) return null
  return (
    <button
      type="button"
      aria-expanded={full}
      onClick={() => setFull(!full)}
      style={{
        display: 'flex',
        alignItems: full ? 'flex-start' : 'center',
        gap: 5,
        minWidth: 0,
        maxWidth: '100%',
        minHeight: 24,
        alignSelf: 'flex-start',
        color: 'var(--muted)',
        fontSize: 13,
        textAlign: 'left',
      }}
    >
      <Icon size={13} aria-hidden="true" style={{ flex: 'none', marginTop: full ? 3 : 0 }} />
      <span style={full ? { overflowWrap: 'anywhere' } : ellipsis}>{full && place ? `${host} / ${place}` : name}</span>
    </button>
  )
}

type SessionAction = MenuItem & { closeTab?: boolean }
function SessionActions({ menu }: { menu: SessionAction[] }) {
  const { t } = useI18n()
  const [more, setMore] = useState(false)
  const actions = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!more) return
    function dismiss(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setMore(false)
      actions.current?.querySelector('button')?.focus()
    }
    function outside(event: PointerEvent) {
      if (!actions.current?.contains(event.target as Node)) setMore(false)
    }
    window.addEventListener('keydown', dismiss, true)
    window.addEventListener('pointerdown', outside, true)
    return () => {
      window.removeEventListener('keydown', dismiss, true)
      window.removeEventListener('pointerdown', outside, true)
    }
  }, [more])
  return (
    <div ref={actions}>
      <IconButton label={t('mobile.more')} onClick={() => setMore((m) => !m)} style={{ color: 'var(--text4)' }}>
        <DotsIcon size={18} />
      </IconButton>
      {more && menu.length > 0 && (
        <div
          role="menu"
          style={{
            position: 'absolute',
            right: 12,
            maxWidth: 'calc(100% - 24px)',
            top: 56,
            zIndex: layers.dropdown,
            padding: 6,
            borderRadius: 10,
            background: 'var(--menu)',
            border: '1px solid var(--line3)',
            boxShadow: 'var(--status-pop-shadow)',
          }}
        >
          {menu.map((item) => (
            <button
              key={item.label}
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                setMore(false)
                item.run()
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                borderTop: item.line || item.danger ? '1px solid var(--line2)' : undefined,
                width: '100%',
                height: 44,
                padding: '0 14px',
                textAlign: 'left',
                fontSize: 15,
                color: item.danger ? 'var(--redtext)' : 'var(--text)',
              }}
            >
              {item.danger ? <PowerIcon size={17} /> : item.closeTab ? <CloseIcon size={17} /> : null}
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
