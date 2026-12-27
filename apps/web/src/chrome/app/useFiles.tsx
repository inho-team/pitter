import { usePrimarySelection } from '../../settings/primary-selection.js'
import { useCallback, useState } from 'react'
import { canPreview } from '@pitter/protocol'
import { type WorktreeRef } from '../../api/store.js'
import { workspaceKey } from '../panel-routing.js'
import { useKept } from '../../git/kept.js'
import { type MenuItem } from '../tab-menu.js'
import { type FileTask } from '../../git/FileDialog.js'
import { type FindMode } from '../../git/FindDialog.js'
import { useGit } from '../../git/useGit.js'
import { usePitterSettings } from '../../settings/SettingsProvider.js'
import { type WorkspaceModel } from './useWorkspace.js'

export function useFiles(model: WorkspaceModel) {
  const { store, t, tabs, activeTabId, panelRef: selected, supportsGit, hosts } = model
  const offline =
    selected && (store.get().disconnected || hosts.find((h) => h.id === selected.hostId)?.state !== 'connected')
  const [selectedFolder, setSelectedFolder] = useState('')
  const [created, setCreated] = useState<{ key: string; path: string }>()
  const folders = useKept<ReadonlySet<string>>(store.client, selected, 'folders', new Set<string>())
  const usage = usePitterSettings()
  usePrimarySelection(usage.settings.primarySelectionMiddleClickPaste)
  const [showHidden, setShowHidden] = useKept(store.client, selected, 'hidden', true)
  const [showIgnored, setShowIgnored] = useKept(store.client, selected, 'ignored', usage.settings.showGitIgnoredFiles)
  const git = useGit(store.client, offline || !supportsGit ? undefined : selected, {
    full: true,
    onError: store.notify,
    onGone: async (ref) => {
      await store.refreshTree(ref.hostId)
      if (!store.hasWorktree(ref)) store.unselectWorktree(ref)
    },
  })
  const [finding, setFinding] = useState<FindMode>()
  const [findTarget, setFindTarget] = useState(workspaceKey(selected))
  if (findTarget !== workspaceKey(selected) || (offline && finding)) {
    setFindTarget(workspaceKey(selected))
    setFinding(undefined)
  }
  const closeFind = useCallback(() => setFinding(undefined), [])
  const [fileTask, setFileTask] = useState<{ at: WorktreeRef; task: FileTask }>()
  if (fileTask && (offline || workspaceKey(fileTask.at) !== workspaceKey(selected))) setFileTask(undefined)
  const closeFileTask = () => setFileTask((current) => (current === fileTask ? undefined : current))
  /** 화면에서 파일을 만들거나 지울 때마다 늘어난다. */
  const [filesRev, setFilesRev] = useState(0)
  const fileMenu = (path: string, folder: boolean): MenuItem[] => {
    const pick = (op: FileTask['op']) => () => selected && setFileTask({ at: selected, task: { op, path, folder } })
    return [
      ...(folder ? [{ label: t('files.newIn'), run: pick('new') }] : []),
      ...(!folder && window.pitter?.browser && canPreview(path)
        ? [
            {
              label: t('files.preview'),
              run: () => void (selected && store.openDoc(selected, path).catch(store.notify)),
            },
          ]
        : []),
      { label: t('files.renameItem'), run: pick('rename') },
      { label: t('files.deleteItem'), danger: true, run: pick('delete') },
    ]
  }
  const active = tabs.find((tab) => tab.id === activeTabId)
  const currentFile =
    active?.kind === 'file' && workspaceKey(active) === workspaceKey(selected) ? active.path : undefined
  /** 위 폴더를 펼치고 트리에서 그 파일로 간다. 걸러져 있으면 그 필터만 다시 켠다. */
  const revealFile = (at: WorktreeRef, path: string, folder = false) => {
    const next = new Set(folders[0])
    if (folder) next.add(path)
    const parts = path.split('/')
    for (let i = 1; i < parts.length; i++) next.add(parts.slice(0, i).join('/'))
    folders[1](next)
    if (parts.some((part) => part.startsWith('.'))) setShowHidden(true)
    if (!showIgnored && git.status)
      store.client.git
        .ignored(at.hostId, at.worktreeId, [path])
        .then((found) => found.length > 0 && setShowIgnored(true))
        .catch(store.notify)
    setCreated({ key: workspaceKey(at), path })
  }
  const gitBadge = git.status
    ? [git.status.changes.length || undefined, git.status.ahead ? `↑${git.status.ahead}` : undefined]
        .filter(Boolean)
        .join(' · ') || undefined
    : undefined

  return {
    ...model,
    selectedFolder,
    setSelectedFolder,
    created,
    setCreated,
    folders,
    usage,
    showHidden,
    setShowHidden,
    showIgnored,
    setShowIgnored,
    git,
    finding,
    setFinding,
    closeFind,
    fileTask,
    setFileTask,
    closeFileTask,
    filesRev,
    setFilesRev,
    fileMenu,
    active,
    currentFile,
    revealFile,
    gitBadge,
  }
}
export type FilesModel = ReturnType<typeof useFiles>
