import { useAdvancedMode } from '../settings/WorkspaceMode.js'
import { layers } from '../theme/layers.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import { CreateRows, MenuEditor } from '../settings/MenuEditor.js'
import { useBindings, displayKeys, agentKey } from '../settings/bindings.js'
import { useId, useRef, useState, type ReactNode } from 'react'
import { engineOf, EngineMark } from '../agent/EngineMark.js'
import type { ViewName, WorktreeRef } from '../api/store.js'
import { VIEW_NAMES, VIEWS } from '../views/view-look.js'
import { useI18n } from '../i18n/index.js'
import { CubeIcon, GearIcon, GlobeIcon, LogIcon, MonitorIcon, PhoneIcon, TerminalIcon } from '../theme/icons.js'

import { StartAgentRows } from './StartAgentRows.js'
export { MENU_AGENTS } from './start-agents.js'
const refKey = (r: WorktreeRef) => JSON.stringify([r.hostId, r.worktreeId])

type Props = {
  onTerminal(): void
  /** 데스크톱 앱에서만 준다. */
  onBrowser?: (() => void) | undefined
  /** New simulator: 기기 고르기를 연다. */
  /** 시뮬레이터를 못 쓰는 앱이면 없다. */
  chooseSimulator?: (() => void) | undefined
  onSimulator?: (() => void) | undefined
  /** 화면을 볼 수 있는 기기. 기기마다 한 줄씩 보인다. */
  screens?: { hostId: string; name: string }[]
  onScreen?(hostId: string): void
  /** 로그 탭. 이 컴퓨터의 창에서만 준다. */
  onLogs?: (() => void) | undefined
  /** 3D 장면 목록. 장면 키트가 있는 앱에서만 준다. */
  onScenes?: (() => void) | undefined
  /** 탭으로 여는 작업 화면. */
  onView?(view: ViewName): void
  /** 에이전트를 시작할 수 있는 워크트리와 지금 고른 것. */
  spaces?: (WorktreeRef & { label: string; location: string })[]
  space?: WorktreeRef | undefined
  onSpace?(ref: WorktreeRef): void
  /** 고른 워크트리 기기가 가진 에이전트 id. */
  available?: string[]
  recent?: string[]
  onAgentSettings?(): void
  onStartAgent?(agent: string): void
}

/** + 새 탭 메뉴(4.5절). New simulator는 기기 고르기를 연다. */
export function NewTabMenu(props: Props) {
  const {
    onTerminal,
    onBrowser,
    chooseSimulator,
    onSimulator,
    screens = [],
    onScreen,
    onLogs,
    onScenes,
    onView,
  } = props
  const { t } = useI18n()
  const { settings, patch } = usePitterSettings()
  const advanced = useAdvancedMode()
  const [editing, setEditing] = useState(false)
  const keys = useBindings()
  return (
    <div
      role="menu"
      style={{
        position: 'absolute',
        top: 38,
        left: 'var(--menu-left, 6px)',
        zIndex: layers.dropdown,
        width: 300,
        maxHeight: 'var(--menu-height, calc(100vh - 100px))',
        overflowY: 'auto',
        padding: 6,
        borderRadius: 10,
        background: 'var(--menu)',
        border: '1px solid var(--line3)',
        boxShadow: 'var(--status-pop-shadow)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '4px 10px' }}>
        <span className="lbl">{t('menu.openNew')}</span>
        {advanced && (
          <button
            type="button"
            style={{ color: 'var(--text3)', padding: 5 }}
            aria-label={t('settings.editMenu')}
            aria-expanded={editing}
            onClick={() => setEditing(!editing)}
          >
            <GearIcon size={15} />
          </button>
        )}
      </div>
      {advanced && editing ? (
        <MenuEditor layout={settings.newTabMenuLayout} save={(newTabMenuLayout) => void patch({ newTabMenuLayout })} />
      ) : (
        <>
          {advanced && <LaunchLocation {...props} />}
          <CreateRows
            rows={{
              terminal: advanced && (
                <Item
                  icon={<TerminalIcon size={16} />}
                  label={t('menu.terminal')}
                  hint={displayKeys(keys.newTerm)}
                  {...(props.onSpace && !props.space ? { title: t('menu.pickSpace') } : { onClick: onTerminal })}
                />
              ),
              browser: (
                <Item
                  icon={<GlobeIcon size={16} />}
                  label={t('menu.browser')}
                  hint={displayKeys(keys.browserTab) || '⌘⇧B'}
                  {...(onBrowser ? { onClick: onBrowser } : { title: t('browser.desktopOnly') })}
                />
              ),
              'mobile-emulator': (
                <>
                  {onSimulator && (
                    <Item icon={<PhoneIcon size={16} />} label={t('menu.simulator')} onClick={onSimulator} />
                  )}
                  {chooseSimulator && (
                    <Item
                      icon={<PhoneIcon size={16} />}
                      label={t('settings.emulatorOther')}
                      onClick={chooseSimulator}
                    />
                  )}
                </>
              ),
              screens: (
                <>
                  {screens.map((s) => (
                    <Item
                      key={s.hostId}
                      icon={<MonitorIcon size={16} />}
                      label={t('menu.screen', { name: s.name })}
                      {...(onScreen ? { onClick: () => onScreen(s.hostId) } : {})}
                    />
                  ))}
                </>
              ),
              scenes: onScenes && <Item icon={<CubeIcon size={16} />} label={t('menu.scenes')} onClick={onScenes} />,
              logs: onLogs && <Item icon={<LogIcon size={16} />} label={t('menu.logs')} onClick={onLogs} />,
            }}
          />
          {onView && (
            <>
              <Sep />
              <div className="lbl" style={{ padding: '10px 10px 6px' }}>
                {t('menu.views')}
              </div>
              {VIEW_NAMES.filter((view) => advanced || view !== 'workBoard').map((view) => {
                const { title, Icon } = VIEWS[view]
                return (
                  <Item
                    key={view}
                    screen={view === 'workBoard' ? 'worktree-board' : view}
                    icon={<Icon size={16} />}
                    label={t(title)}
                    hint={view === 'board' ? displayKeys(keys.taskBoard) : ''}
                    onClick={() => onView(view)}
                  />
                )
              })}
            </>
          )}
          {(advanced || props.space) && <AgentRows {...props} keys={advanced ? keys : undefined} />}
        </>
      )}
    </div>
  )
}

const field = {
  width: '100%',
  height: 30,
  boxSizing: 'border-box',
  padding: '0 8px',
  borderRadius: 7,
  border: '1px solid var(--ui-line)',
  background: 'var(--surface)',
  color: 'var(--text)',
  fontSize: 12.5,
} as const

function Empty({ children }: { children: string }) {
  return <div style={{ padding: '4px 10px 8px', fontSize: 12, color: 'var(--muted)' }}>{children}</div>
}

function Sep() {
  return <div role="separator" style={{ height: 1, background: 'var(--line2)', margin: '6px 4px' }} />
}

function Item(p: {
  /** Name that screen capture clicks (public/demo-screens.json). */
  screen?: string
  icon: ReactNode
  label: string
  hint?: string
  title?: string | undefined
  onClick?: () => void
}) {
  const off = !p.onClick
  return (
    <button
      role="menuitem"
      data-screen={p.screen}
      className="row"
      disabled={off}
      title={p.title}
      onClick={p.onClick}
      style={{
        width: '100%',
        minHeight: 34,
        padding: off && p.title ? '6px 10px' : '0 10px',
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        fontSize: 13,
        color: 'var(--text)',
        opacity: off ? 0.8 : 1,
        cursor: off ? 'default' : 'pointer',
      }}
    >
      <span style={{ width: 18, display: 'flex', justifyContent: 'center', color: 'var(--text4)' }}>{p.icon}</span>
      <span
        style={{
          flex: 1,
          minWidth: 0,
          textAlign: 'left',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {p.label}
        {off && p.title && <small style={{ display: 'block', whiteSpace: 'normal' }}>{p.title}</small>}
      </span>
      {!off && p.hint && (
        <span className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>
          {p.hint}
        </span>
      )}
    </button>
  )
}

function LaunchLocation({ spaces = [], space, onSpace }: Props) {
  const { t } = useI18n()
  const [changing, setChanging] = useState(false)
  const changeButton = useRef<HTMLButtonElement>(null)
  const pickerId = useId()

  const picked = space && spaces.find((s) => refKey(s) === refKey(space))
  return (
    <>
      {spaces.length > 0 && onSpace && (
        <div
          style={{ padding: '0 10px 6px', fontSize: 12, color: 'var(--muted)' }}
          onKeyDown={(e) => {
            if (e.key !== 'Escape' || !changing) return
            e.stopPropagation()
            setChanging(false)
            changeButton.current?.focus()
          }}
        >
          {picked && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span
                title={picked.label}
                style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
              >
                {t('menu.spaceWhere', { location: picked.location })}
              </span>
              {spaces.length > 1 && (
                <button
                  type="button"
                  ref={changeButton}
                  aria-expanded={changing}
                  aria-controls={changing ? pickerId : undefined}
                  style={{ color: 'var(--hash)', padding: '2px 0' }}
                  onClick={() => setChanging(!changing)}
                >
                  {t('menu.changeSpace')}
                </button>
              )}
            </div>
          )}
          {(!picked || changing) && (
            <select
              id={pickerId}
              autoFocus={changing}
              aria-label={t('menu.space')}
              value={picked ? refKey(picked) : ''}
              onChange={(e) => {
                const s = spaces.find((x) => refKey(x) === e.target.value)
                if (!s) return
                onSpace({ hostId: s.hostId, worktreeId: s.worktreeId })
                setChanging(false)
                changeButton.current?.focus()
              }}
              style={field}
            >
              {!picked && (
                <option value="" disabled>
                  {t('menu.pickSpace')}
                </option>
              )}
              {spaces.map((s) => (
                <option key={refKey(s)} value={refKey(s)}>
                  {s.label}
                </option>
              ))}
            </select>
          )}
        </div>
      )}
    </>
  )
}

function AgentRows({
  spaces = [],
  space,
  available = [],
  recent = [],
  onAgentSettings,
  onStartAgent,
  keys,
}: Props & { keys: ReturnType<typeof useBindings> | undefined }) {
  const { t } = useI18n()
  const picked = space && spaces.find((s) => refKey(s) === refKey(space))
  return (
    <>
      <Sep />
      <div className="lbl" style={{ padding: '10px 10px 6px' }}>
        {t('menu.startAgent')}
      </div>
      <StartAgentRows
        key={space?.hostId}
        available={available}
        recent={recent}
        onSettings={onAgentSettings}
        empty={(picked || spaces.length === 0) && <Empty>{t(picked ? 'menu.noAgents' : 'menu.noSpaces')}</Empty>}
      >
        {(a) => (
          <Item
            key={a}
            icon={<EngineMark agent={a} size={18} />}
            hint={displayKeys(keys?.[agentKey(a)] ?? '')}
            label={engineOf(a).name}
            {...(onStartAgent ? { onClick: () => onStartAgent(a) } : {})}
          />
        )}
      </StartAgentRows>
    </>
  )
}
