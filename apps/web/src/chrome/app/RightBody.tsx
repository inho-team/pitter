import { type DiffSource } from '../../api/store.js'
import { PastSessionsPanel } from '../PastSessionsPanel.js'
import { workspaceKey } from '../panel-routing.js'
import { ConflictBar } from '../../git/ConflictBar.js'
import { FilesPanel } from '../../git/FilesPanel.js'
import { ReviewBar, ReviewTools } from '../../git/ReviewBar.js'
import { COMMIT_FIELD, GitPanel } from '../../git/GitPanel.js'
import { TicketsPanel } from '../../ticket/TicketsPanel.js'
import { type AppModel } from './model.js'

export function RightBody({ model }: { model: AppModel }) {
  const {
    store,
    t,
    panelRef: selected,
    agents,
    rightTab,
    offline,
    created,
    setCreated,
    folders,
    usage,
    showHidden,
    showIgnored,
    git,
    filesRev,
    fileMenu,
    currentFile,
    setCtx,
    closeDrawer,
    opening,
    browserSpaces,
    members,
    ticketScope,
    newRoomTicket,
    setTicketAt,
  } = model
  if (rightTab === 'history')
    return (
      <div className="tool-body">
        <PastSessionsPanel
          store={store}
          onOpen={() => {
            model.setView('threads')
            model.setOverview(false)
            closeDrawer()
          }}
        />
      </div>
    )
  return (
    <>
      <div className="tool-body" key={rightTab === 'tickets' ? rightTab : workspaceKey(selected) + rightTab}>
        {offline && rightTab !== 'tickets' ? (
          <div role="status" style={{ padding: 16 }}>
            {t('panel.offline')}
          </div>
        ) : rightTab === 'files' ? (
          <FilesPanel
            client={store.client}
            worktree={selected}
            changes={git.status?.changes ?? []}
            notify={store.notify}
            rev={filesRev}
            poll
            folders={folders}
            onFolder={model.setSelectedFolder}
            showHidden={showHidden}
            git={!!git.status}
            showIgnored={showIgnored}
            current={currentFile}
            created={created?.key === workspaceKey(selected) ? created.path : undefined}
            onRevealed={() => setCreated(undefined)}
            onMenu={(path, folder, x, y, keyboard = false) => setCtx({ items: fileMenu(path, folder), x, y, keyboard })}
            {...(usage.settings.editorPreviewTabsEnabled
              ? { onPreview: opening((path: string) => selected && store.previewFile(selected, path)) }
              : {})}
            onOpen={opening((path: string) => selected && store.openFile(selected, path))}
          />
        ) : git.error && rightTab !== 'tickets' ? (
          <div role="alert" style={{ padding: 12, overflowWrap: 'anywhere' }}>
            {git.error} <button onClick={git.refresh}>{t('compare.retry')}</button>
          </div>
        ) : rightTab === 'checks' ? (
          <div style={{ padding: 10 }}>
            {selected && git.status ? (
              <ReviewBar
                key={workspaceKey(selected)}
                store={store}
                worktree={selected}
                git={git}
                status={git.status}
                checksOnly
                commitField={COMMIT_FIELD}
                onOpened={closeDrawer}
              />
            ) : (
              t(selected ? 'git.loading' : 'git.noWorktree')
            )}
          </div>
        ) : rightTab === 'git' ? (
          <GitPanel
            client={store.client}
            onCheckout={store.refreshCheckedOutFiles}
            worktree={selected}
            view={git}
            review={
              selected &&
              ((view) => (
                <ReviewTools
                  store={store}
                  worktree={selected}
                  git={view}
                  commitField={COMMIT_FIELD}
                  onOpened={closeDrawer}
                />
              ))
            }
            conflict={
              selected && ((at) => <ConflictBar {...at} store={store} worktree={selected} onOpened={closeDrawer} />)
            }
            notify={store.notify}
            onOpenDiff={opening(
              (path: string, source: DiffSource) => selected && store.openFile(selected, path, source),
            )}
          />
        ) : (
          <TicketsPanel
            store={store}
            tickets={ticketScope.tickets}
            onNew={newRoomTicket}
            members={members}
            agents={agents}
            spaces={browserSpaces}
            onOpen={(id) => setTicketAt({ id })}
          />
        )}
      </div>
    </>
  )
}
