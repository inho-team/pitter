import { ScopeSwitch } from '../../ticket/room-tickets.js'
import { FilePlus, FolderPlus } from 'lucide-react'
import { displayKeys } from '../../settings/bindings.js'
import { PlusIcon, SearchIcon } from '../../theme/icons.js'
import { RightToolBar } from '../RightToolBar.js'
import { RefreshIcon, DotsIcon } from '../../theme/icons.js'
import { headButton } from './shared.js'
import { type AppModel } from './model.js'

export function RightHeader({ model }: { model: AppModel }) {
  const {
    t,
    panelRef: selected,
    setRightTab,
    targetName,
    supportsGit,
    rightTab,
    offline,
    folders,
    showHidden,
    setShowHidden,
    showIgnored,
    setShowIgnored,
    git,
    setFinding,
    setFileTask,
    setFilesRev,
    currentFile,
    revealFile,
    gitBadge,
    setCtx,
    hidePanel,
    bindings,
    ticketScope,
    newRoomTicket,
  } = model
  const { rootPath, selectedFolder, store } = model
  const copyPath = async () => {
    if (!rootPath) return
    try {
      await navigator.clipboard.writeText(rootPath)
      store.notify(t('files.pathCopied'), 'info')
    } catch {
      store.notify(t('files.copyFailed'))
    }
  }
  return (
    <>
      <RightToolBar
        ticketsOnly={model.ticketsOnly}
        supportsGit={model.showGitTools}
        pathLine={
          rightTab === 'files' && rootPath ? (
            <button className="tool-path" title={rootPath} aria-label={t('files.copyPath')} onClick={copyPath}>
              <bdi dir="ltr">{rootPath}</bdi>
            </button>
          ) : null
        }
        active={rightTab}
        onPick={setRightTab}
        onClose={() => hidePanel('right')}
        gitBadge={gitBadge}
        tickets={ticketScope.tickets.filter((k) => k.status !== 'done').length}
        title={
          rightTab === 'tickets' || rightTab === 'history'
            ? t(`right.${rightTab}`)
            : targetName || t(`right.${rightTab}`)
        }
      >
        {rightTab === 'tickets' ? (
          <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <ScopeSwitch scope={ticketScope} />
            <button
              aria-label={t('ticket.new')}
              title={t('ticket.new')}
              onClick={newRoomTicket}
              style={{
                width: 28,
                height: 26,
                borderRadius: 8,
                border: '1px solid var(--ui-line)',
                color: 'var(--text3)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <PlusIcon size={15} />
            </button>
          </span>
        ) : rightTab === 'files' ? (
          <span style={{ display: 'flex', alignItems: 'center' }}>
            <button
              title={t('panel.collapse')}
              aria-label={t('panel.collapse')}
              disabled={!selected || offline || !folders[0].size}
              onClick={() => folders[1](new Set())}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                aria-hidden
              >
                <path d="M2 3l2 2 2-2M2 13l2-2 2 2M8 4h6M8 12h6M2 8h12" />
              </svg>
            </button>
            <button
              title={t('panel.refresh')}
              aria-label={t('panel.refresh')}
              disabled={!selected || offline}
              onClick={() => setFilesRev((n) => n + 1)}
            >
              <RefreshIcon size={14} />
            </button>
            <button
              aria-label={t('find.title')}
              title={[
                t('settings.findFile'),
                displayKeys(bindings.findFile),
                t('settings.findText'),
                displayKeys(bindings.findText),
              ]
                .filter(Boolean)
                .join(' · ')}
              disabled={!selected || offline}
              onClick={() => setFinding('name')}
              style={headButton}
            >
              <SearchIcon size={14} />
            </button>
            <button
              aria-label={t('files.new')}
              title={t('files.new')}
              disabled={!selected || offline}
              onClick={() =>
                selected && setFileTask({ at: selected, task: { op: 'new', path: selectedFolder, folder: true } })
              }
              style={headButton}
            >
              <FilePlus size={15} aria-hidden />
            </button>
            <button
              aria-label={t('files.newFolder')}
              title={t('files.newFolder')}
              disabled={!selected || offline}
              onClick={() =>
                selected && setFileTask({ at: selected, task: { op: 'newFolder', path: selectedFolder, folder: true } })
              }
              style={headButton}
            >
              <FolderPlus size={15} aria-hidden />
            </button>
            <button
              title={t('panel.fileMore')}
              aria-label={t('panel.fileMore')}
              disabled={!selected || offline}
              aria-haspopup="menu"
              onClick={(e) => {
                const b = e.currentTarget.getBoundingClientRect()
                setCtx({
                  x: b.right,
                  y: b.bottom,
                  items: [
                    ...(rootPath ? [{ label: t('files.copyPath'), run: copyPath }] : []),
                    {
                      label: (showHidden ? '✓ ' : '') + t('panel.hidden'),
                      run: () => setShowHidden(!showHidden),
                    },
                    ...(supportsGit
                      ? [
                          {
                            label: (showIgnored ? '✓ ' : '') + t('panel.ignored'),
                            run: () => setShowIgnored(!showIgnored),
                          },
                        ]
                      : []),
                    ...(selected && currentFile
                      ? [{ label: t('panel.revealFile'), run: () => revealFile(selected, currentFile) }]
                      : []),
                  ],
                })
              }}
            >
              <DotsIcon size={15} />
            </button>
          </span>
        ) : rightTab === 'checks' || rightTab === 'history' ? null : (
          <button
            aria-label={t('panel.refresh')}
            title={t('panel.refresh')}
            disabled={!selected || offline}
            onClick={git.refresh}
          >
            <RefreshIcon size={14} />
          </button>
        )}
      </RightToolBar>
    </>
  )
}
