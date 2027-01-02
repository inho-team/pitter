import { NotificationBell, NotificationsPanel } from '../NotificationsPanel.js'
import { SessionLinks } from '../../ticket/ThreadLinks.js'
import { RoomView } from '../RoomView.js'
import { BackIcon, BranchIcon, TerminalIcon, FileIcon, SearchIcon } from '../../theme/icons.js'
import { TabKeys } from '../TabKeys.js'
import { tabTitle } from '../TabRow.js'
import { type AppModel } from './model.js'

export function ChannelHead({ model }: { model: AppModel }) {
  const {
    store,
    who,
    rooms,
    setOverview,
    setRemoteOpen,
    activateTab,
    members,
    tickets,
    setTicketAt,
    talking,
    headEnds,
    roomProps,
  } = model
  const openFolder = window.pitter?.openLocalProject
  const firstFolder =
    openFolder &&
    !window.pitter?.remote &&
    model.hosts.some((h) => h.isLocal && h.localChat && h.state === 'connected' && model.trees[h.id]?.length === 0)
  return (
    <>
      <TabKeys
        store={store}
        onActivate={(id) => {
          setOverview(false)
          activateTab(id)
        }}
      />
      {talking && (
        <RoomView
          {...roomProps}
          {...headEnds}
          firstUse={
            who?.kind !== 'device' && rooms.loaded && (!members.length || !rooms.data.messages.length)
              ? {
                  hasTicket: tickets.length > 0,
                  connect: firstFolder ? () => void openFolder().catch(store.notify) : undefined,
                  ticket: () => setTicketAt({}),
                  phone: () => setRemoteOpen(true),
                }
              : undefined
          }
        />
      )}
    </>
  )
}

export function ChannelTop({ model }: { model: AppModel }) {
  return (
    <div className="channel-header">
      <TitleBar model={model} />
      {model.notificationsOpen && <NotificationsPanel model={model} />}
    </div>
  )
}

function TitleBar({ model }: { model: AppModel }) {
  const {
    store,
    t,
    setRightTab,
    setView,
    setOverview,
    supportsGit,
    showPanel,
    newTerminal,
    openView,
    channel,
    shows,
    talking,
    feed,
    shownTabs,
    lastRoom,
    fromWork,
    openChannels,
    filter,
    setFilter,
    layout,
  } = model
  const workspace = !talking && (feed || shownTabs.some((tab) => tab.kind !== 'room'))
  // Without a work location, name the pane in front.
  const open = feed ? undefined : shownTabs.find((tab) => tab.id === model.activeTabId)
  const back =
    fromWork === shows
      ? { label: t('work.title'), title: t('work.title'), go: () => openView('work') }
      : lastRoom && { label: tabTitle(lastRoom), title: t('room.back'), go: () => store.activate(lastRoom.id) }
  return (
    <div className="ch-top titlebar">
      {workspace && (
        <div className="ch-context">
          {back && (
            <button title={back.title} aria-label={`← ${back.label}`} onClick={back.go}>
              <BackIcon size={17} />
            </button>
          )}
          {model.advanced && (
            <button
              className="ch-title"
              onClick={() => {
                setView('threads')
                if (channel) setOverview(true)
                else openChannels()
              }}
              title={channel?.label ?? t('channel.channels')}
            >
              {channel?.name ?? (open ? tabTitle(open) : t('room.resources'))}
            </button>
          )}
          <SessionLinks model={model} />
        </div>
      )}
      <label className="field-box" data-fill="">
        <SearchIcon size={17} />
        <input
          type="search"
          aria-label={t('channel.search')}
          placeholder={t('channel.search')}
          value={filter}
          onFocus={(e) => {
            const input = e.currentTarget
            openChannels()
            if (layout.left === 'drawer') requestAnimationFrame(() => input.focus())
          }}
          onChange={(e) => {
            setFilter(e.target.value)
            openChannels()
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setFilter('')
          }}
        />
      </label>
      <div className="ch-actions">
        {model.advanced && workspace && channel && (
          <>
            {model.panelRef && (
              <button
                onClick={() => {
                  setRightTab('files')
                  showPanel('right')
                }}
                title={t('right.files')}
                aria-label={t('right.files')}
              >
                <FileIcon size={16} />
                <span>{t('right.files')}</span>
              </button>
            )}
            {supportsGit && (
              <button
                onClick={() => {
                  setRightTab('git')
                  showPanel('right')
                }}
                title={t('right.git')}
                aria-label={t('right.git')}
              >
                <BranchIcon size={16} />
                <span>{t('right.git')}</span>
              </button>
            )}
            <button onClick={newTerminal} title={t('menu.terminal')} aria-label={t('menu.terminal')}>
              <TerminalIcon size={16} />
              <span>{t('menu.terminal')}</span>
            </button>
          </>
        )}
        <NotificationBell
          buttonRef={model.notificationBell}
          count={model.needsYou}
          open={model.notificationsOpen}
          onClick={() => (model.notificationsOpen ? model.setNotificationsOpen(false) : model.showNotifications())}
        />
      </div>
    </div>
  )
}
