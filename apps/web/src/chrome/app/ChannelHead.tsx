import { RoomView } from '../RoomView.js'
import { BranchIcon, TerminalIcon, FileIcon } from '../../theme/icons.js'
import { TabKeys } from '../TabKeys.js'
import { tabTitle } from '../TabRow.js'
import { type AppModel } from './model.js'

export function ChannelHead({ model }: { model: AppModel }) {
  const {
    store,
    who,
    t,
    hosts,
    setRightTab,
    rooms,
    setView,
    setOverview,
    supportsGit,
    setRemoteOpen,
    showPanel,
    activateTab,
    newTerminal,
    openView,
    tickets,
    setTicketAt,
    channel,
    shows,
    talking,
    feed,
    shownTabs,
    lastRoom,
    headEnds,
    fromWork,
    roomProps,
    openChannels,
    connectLocal,
  } = model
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
            who?.kind !== 'device' && !hosts.length && !tickets.length && rooms.loaded && !rooms.data.rooms.length
              ? {
                  connect: () => void connectLocal(),
                  ticket: () => setTicketAt({}),
                  phone: () => setRemoteOpen(true),
                }
              : undefined
          }
        />
      )}
      {!talking && (feed || shownTabs.some((tab) => tab.kind !== 'room')) && (
        <div className="ch-head">
          {fromWork === shows ? (
            <button onClick={() => openView('work')}>← {t('work.title')}</button>
          ) : (
            lastRoom && (
              <button title={t('room.back')} onClick={() => store.activate(lastRoom.id)}>
                ← {tabTitle(lastRoom)}
              </button>
            )
          )}
          <button
            className="ch-title"
            onClick={() => {
              setView('threads')
              if (channel) setOverview(true)
              else openChannels()
            }}
            title={channel?.label ?? t('channel.channels')}
          >
            {channel?.name ?? t('room.resources')}
          </button>
          {channel && (
            <>
              <button
                onClick={() => {
                  setRightTab('files')
                  showPanel('right')
                }}
                title={t('right.files')}
              >
                <FileIcon size={16} />
                <span>{t('right.files')}</span>
              </button>
              {supportsGit && (
                <button
                  onClick={() => {
                    setRightTab('git')
                    showPanel('right')
                  }}
                  title="Git"
                >
                  <BranchIcon size={16} />
                  <span>Git</span>
                </button>
              )}
              <button onClick={newTerminal} title={t('menu.terminal')}>
                <TerminalIcon size={16} />
                <span>{t('menu.terminal')}</span>
              </button>
            </>
          )}
        </div>
      )}
    </>
  )
}
