import { demoFrame } from '../../demo/session.js'
import { type ReviewPlugin } from '../../settings/plugin-suggestions.js'
import { useCallback, useLayoutEffect, useState } from 'react'
import { usePitter } from '../../api/store.js'
import { type MenuItem } from '../tab-menu.js'
import { type SettingsSection } from '../../settings/SettingsDialog.js'
import { type RepoAt } from '../../worktree/NewWorktreeDialog.js'
import { type WorktreeAt } from '../../worktree/RemoveWorktreeDialog.js'
import { type FilesModel } from './useFiles.js'

export function useDialogs(model: FilesModel) {
  const { store, t, hosts, setView, overview, setOverview, usage, active } = model
  const [adding, setAdding] = useState(false)
  const [remoteOpen, setRemoteOpen] = useState(false)
  const [pluginReview, setPluginReview] = useState<ReviewPlugin>()
  const [settingsAt, setSettingsAt] = useState<SettingsSection | undefined>(() =>
    demoFrame && new URLSearchParams(location.search).get('scenario') === 'projects' ? 'projects' : undefined,
  )
  const [focusAgentMenu, setFocusAgentMenu] = useState(false)
  const openSettings = (section: SettingsSection = 'general', agentMenu = false) => {
    setFocusAgentMenu(agentMenu)
    setSettingsAt(section)
  }
  const changeSection = (section?: SettingsSection) => {
    setFocusAgentMenu(false)
    setPluginReview(undefined)
    setSettingsAt(section)
  }
  const { editorEndOfLine, editorInsertFinalNewline, editorFormatOnSave } = usage.settings
  useLayoutEffect(() => {
    store.configureEditorSave({
      editorEndOfLine,
      editorInsertFinalNewline,
      editorFormatOnSave,
      onFormatFailed: (path) => store.notify(new Error(t('file.formatFailed', { path }))),
    })
  }, [store, editorEndOfLine, editorInsertFinalNewline, editorFormatOnSave, t])
  const [menuOpen, setMenuOpen] = useState(false)
  /** 이름을 고치는 탭. */
  const [renaming, setRenaming] = useState<string>()
  const bells = usePitter(store, (s) => s.bells)
  const [newIn, setNewIn] = useState<RepoAt>()
  const [removing, setRemoving] = useState<WorktreeAt>()
  const [pickingDevice, setPickingDevice] = useState<'auto' | 'manual'>()
  const localId = hosts.find((h) => h.isLocal && h.state === 'connected')?.id
  const emulator = localId ? (usage.settings.emulatorByHost[localId] ?? {}) : {}
  const simulatorEnabled = emulator.enabled !== false
  function launchSimulator(mode: 'auto' | 'manual') {
    if (!simulatorEnabled) return
    setMenuOpen(false)
    setPickingDevice(mode)
  }

  const [moving, setMoving] = useState(false)
  const closeMove = useCallback(() => setMoving(false), [])
  /** 다른 창이 떠 있으면 그 위에 겹쳐 열지 않는다. */
  const openMove = () => !document.querySelector('[role=dialog]') && setMoving(true)
  const closeMenu = useCallback(() => setMenuOpen(false), [])
  /** The new tab menu hangs off the tab row. Screens without one leave for the worktree screen. */
  const showMenu = () => {
    setView('threads')
    setMenuOpen(true)
  }
  /** 탭을 덮은 화면에서 한 단계 물러난다. 덮은 화면이 없으면 false. */
  const leaveOverview = () => {
    if (!overview && active?.kind === 'room' && active.thread) store.showThread(active.id, undefined)
    else if (overview && active) setOverview(false)
    else return false
    return true
  }
  const [ctx, setCtx] = useState<{ items: MenuItem[]; x: number; y: number; keyboard?: boolean; tab?: string } | null>(
    null,
  )

  return {
    ...model,
    launchSimulator,
    adding,
    setAdding,
    remoteOpen,
    setRemoteOpen,
    pluginReview,
    setPluginReview,
    settingsAt,
    focusAgentMenu,
    openSettings,
    changeSection,
    menuOpen,
    setMenuOpen,
    renaming,
    setRenaming,
    bells,
    newIn,
    setNewIn,
    removing,
    setRemoving,
    pickingDevice,
    setPickingDevice,
    emulator,
    simulatorEnabled,
    moving,
    setMoving,
    closeMove,
    openMove,
    closeMenu,
    showMenu,
    leaveOverview,
    ctx,
    setCtx,
  }
}
export type DialogsModel = ReturnType<typeof useDialogs>
