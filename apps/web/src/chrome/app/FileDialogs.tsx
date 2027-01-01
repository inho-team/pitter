import { Notices } from '../Notices.js'
import { workspaceKey } from '../panel-routing.js'
import { RemoteDialog } from '../RemoteDialog.js'
import { ContextMenu } from '../ContextMenu.js'
import { tabsIn } from '../tab-groups.js'
import { ExtensionPrompts } from '../../browser/extensions/ExtensionPromptDialog.js'
import { FileDialog } from '../../git/FileDialog.js'
import { FindDialog } from '../../git/FindDialog.js'
import { DevicePicker } from '../../device/DevicePicker.js'
import { RemoveWorktreeDialog } from '../../worktree/RemoveWorktreeDialog.js'
import { type AppModel } from './model.js'

/** Closes everything this group can open, so a render failure here does not block the next dialog. */
export function closeFileDialogs(model: AppModel) {
  model.closeFind()
  model.closeFileTask()
  model.setRemoving(undefined)
  model.setPickingDevice(undefined)
  model.setRemoteOpen(false)
  model.setCtx(null)
}

export function FileDialogs({ model }: { model: AppModel }) {
  const {
    store,
    who,
    tabs,
    groups,
    selected,
    notices,
    offline,
    git,
    finding,
    setFinding,
    closeFind,
    fileTask,
    closeFileTask,
    setFilesRev,
    revealFile,
    remoteOpen,
    setRemoteOpen,
    removing,
    setRemoving,
    pickingDevice,
    setPickingDevice,
    simulatorEnabled,
    ctx,
    setCtx,
    closeDrawer,
    opening,
  } = model
  return (
    <>
      {finding && selected && (
        <FindDialog
          client={store.client}
          worktree={selected}
          mode={finding}
          onMode={setFinding}
          onOpen={opening((path: string, line?: number) => {
            closeFind()
            store.openFile(selected, path, undefined, line)
          })}
          onClose={closeFind}
        />
      )}
      {fileTask && !offline && workspaceKey(fileTask.at) === workspaceKey(selected) && (
        <FileDialog
          store={store}
          worktree={fileTask.at}
          task={fileTask.task}
          stillSelected={() =>
            workspaceKey(store.get().selectedWorktree) === workspaceKey(fileTask.at) &&
            !store.get().disconnected &&
            store.get().hosts.some((h) => h.id === fileTask.at.hostId && h.state === 'connected')
          }
          onChanged={(path) => {
            if (workspaceKey(store.get().selectedWorktree) !== workspaceKey(fileTask.at)) return
            if (path) {
              revealFile(fileTask.at, path, fileTask.task.op === 'newFolder')
              if (fileTask.task.op !== 'newFolder') closeDrawer()
            }
            setFilesRev((n) => n + 1)
            git.refresh()
          }}
          onClose={closeFileTask}
        />
      )}
      <ExtensionPrompts api={window.pitter?.extensions} />
      {removing && <RemoveWorktreeDialog store={store} at={removing} onClose={() => setRemoving(undefined)} />}
      {pickingDevice && simulatorEnabled && (
        <DevicePicker manual={pickingDevice === 'manual'} store={store} onClose={() => setPickingDevice(undefined)} />
      )}
      {remoteOpen && (
        <RemoteDialog client={store.client} local={who?.kind !== 'device'} onClose={() => setRemoteOpen(false)} />
      )}
      {ctx && (
        <ContextMenu
          x={ctx.x}
          y={ctx.y}
          items={ctx.items}
          keyboard={ctx.keyboard}
          color={
            ctx.tab
              ? {
                  value: tabs.find((x) => x.id === ctx.tab)?.color,
                  pick: (color) => store.colorTab(ctx.tab!, color),
                }
              : undefined
          }
          onSplit={
            ctx.tab && tabsIn(groups, tabs, groups.of[ctx.tab] ?? '').length > 1
              ? (edge) => store.splitTab(ctx.tab!, edge)
              : undefined
          }
          onPicked={() => setCtx(null)}
          onDismiss={() => setCtx(null)}
        />
      )}
      <Notices notices={notices} onDismiss={store.dismissNotice} />
    </>
  )
}
