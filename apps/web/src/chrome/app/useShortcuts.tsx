import {
  scopeOf,
  quickMoveKey,
  useBindings,
  chord,
  actions,
  matchesKey,
  isAgentKey,
  localOnly,
  agentId,
} from '../../settings/bindings.js'
import { useEffect } from 'react'
import { browserErrorText } from '../../browser/AddressBar.js'
import { isShowing } from '../../theme/exit.js'
import { tabTarget, workspaceKey } from '../panel-routing.js'
import { type OpeningModel } from './useOpening.js'

export function useShortcuts(model: OpeningModel) {
  const {
    launchSimulator,
    store,
    t,
    hosts,
    tabs,
    activeTabId,
    selected,
    setLeftTab,
    setRightTab,
    offline,
    setFinding,
    active,
    openSettings,
    menuOpen,
    setMenuOpen,
    openMove,
    showMenu,
    leaveOverview,
    docked,
    drawer,
    showPanel,
    hidePanel,
    selectTarget,
    chooseChannel,
    newTerminal,
    newBrowser,
    launchShortcut,
    spaces,
    openView,
  } = model
  const bindings = useBindings()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (skip(model, e)) return
      const pressed = chord(e)
      if (!pressed) return
      if (pressed === quickMoveKey()) {
        if (active?.kind === 'screen' && (e.target as Element)?.closest?.('main')) return
        e.preventDefault()
        e.stopPropagation()
        if (!e.repeat) openMove()
        return
      }
      const action = actions.find((k) => scopeOf(k) === 'global' && matchesKey(k, bindings[k] ?? '', pressed))
      if (!action || unavailable(model, action) || editing(model, e, action, pressed)) return
      e.preventDefault()
      e.stopPropagation()
      if (e.repeat) return
      const current = tabs.find((tab) => tab.id === activeTabId)
      if (isAgentKey(action) || action === 'agentDefaultTab') {
        void launchShortcut(isAgentKey(action) ? agentId(action) : undefined).catch(store.notify)
        return
      }
      const activate = (id: string) => {
        selectTarget(tabTarget(store.get(), id))
        store.activate(id)
      }
      return open(action)
      function open(action: Action) {
        switch (action) {
          case 'quickMove':
            return openMove()
          case 'taskBoard':
            return openView('board')
          case 'pluginSettings':
            return openSettings('plugins')
          case 'browserTab':
            return newBrowser()
          case 'browserSplit':
            setMenuOpen(false)
            void store
              .openBrowser('about:blank', { background: false, split: true })
              .catch((e: unknown) => store.notify(new Error(browserErrorText(e, t))))
            return
          case 'moveTabLeft':
          case 'moveTabRight': {
            if (!current) return
            const right = action === 'moveTabRight'
            const other = tabs[tabs.indexOf(current) + (right ? 1 : -1)]
            if (other) store.moveTab(current.id, other.id, right)
            return
          }
          case 'tabIndex': {
            const tab = tabs[Number(e.code.slice(-1)) - 1]
            if (tab) activate(tab.id)
            return
          }
          default:
            return space(action)
        }
      }
      function space(action: Action) {
        switch (action) {
          case 'spaceUp':
          case 'spaceDown':
          case 'spaceIndex': {
            const list = spaces.filter((s) => hosts.some((h) => h.id === s.hostId && h.state === 'connected'))
            if (!list.length) return
            const i = list.findIndex((s) => workspaceKey(s) === workspaceKey(selected))
            const index =
              action === 'spaceIndex'
                ? Number(e.code.slice(-1)) - 1
                : action === 'spaceDown'
                  ? (i + 1) % list.length
                  : ((i < 0 ? 0 : i) + list.length - 1) % list.length
            const at = list[index]
            if (at) chooseChannel(at)
            return
          }
          default:
            return terminal(action)
        }
      }
      function terminal(action: Action) {
        switch (action) {
          case 'newTerm':
            return newTerminal()
          case 'openSettings':
            return openSettings()
          case 'newMenu':
            return menuOpen ? setMenuOpen(false) : showMenu()
          case 'newSimulator':
            return launchSimulator('auto')
          case 'closeTab':
            if (!leaveOverview() && current) store.requestClose(current.id)
            return
          case 'splitRight':
            if (current?.kind === 'terminal') void store.splitRight(current.id)
            return
          case 'equalize':
            if (current?.kind === 'terminal')
              store.resizePanes(
                current.id,
                current.panes.map(() => 1 / current.panes.length),
              )
            return
          default:
            return panel(action)
        }
      }
      function panel(action: Action) {
        switch (action) {
          case 'findFile':
          case 'findText':
            if (offline) store.notify(new Error(t('panel.offline')))
            else if (store.get().selectedWorktree) setFinding(action === 'findFile' ? 'name' : 'text')
            else store.notify(new Error(t('menu.noWorktree')))
            return
          case 'agents':
          case 'spaces':
          case 'tickets':
            setLeftTab(action)
            showPanel('left')
            return
          case 'toggleLeft':
          case 'toggleRight': {
            const side = action === 'toggleLeft' ? 'left' : 'right'
            if (docked(side) || drawer === side) hidePanel(side)
            else showPanel(side)
            return
          }
          case 'checks':
          case 'git':
          case 'files':
            setRightTab(action)
            showPanel('right')
            return
          default:
            return cycle(action)
        }
      }
      function cycle(action: Action) {
        const list = action.endsWith('Terminal')
          ? tabs.filter((tab) => tab.kind === 'terminal')
          : action.endsWith('Kind')
            ? tabs.filter((tab) => tab.kind === current?.kind)
            : tabs
        const index = list.findIndex((tab) => tab.id === activeTabId)
        const next = action.startsWith('next')
        const tab =
          list[index < 0 ? (next ? 0 : list.length - 1) : (index + (next ? 1 : -1) + list.length) % list.length]
        if (tab) activate(tab.id)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  return { ...model, bindings }
}
export type ShortcutsModel = ReturnType<typeof useShortcuts>

const skip = ({ settingsAt }: OpeningModel, e: KeyboardEvent) => {
  if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || settingsAt) return true
  if (e.shiftKey && (e.code === 'KeyG' || e.code === 'KeyF')) {
    const el = e.target as Element
    const pane = el.closest?.('[data-terminal-pane]')
    if (pane && !el.closest('.terminal-chat') && (e.code === 'KeyF' || pane.querySelector('[data-terminal-search]')))
      return true
  }

  return false
}
type Action = (typeof actions)[number]
const isAdvanced = (model: OpeningModel) => model.advanced
const hasGit = (model: OpeningModel) => model.supportsGit
const hasBrowser = () => !!window.pitter?.browser
/** When an action can run. An action that is not listed always can. */
const available: Partial<Record<Action, (model: OpeningModel) => boolean>> = {
  spaceUp: isAdvanced,
  spaceDown: isAdvanced,
  spaceIndex: isAdvanced,
  findFile: isAdvanced,
  findText: isAdvanced,
  files: ({ panelRef }) => !!panelRef,
  git: hasGit,
  checks: hasGit,
  toggleRight: ({ hasRight }) => hasRight,
  browserTab: hasBrowser,
  browserSplit: ({ active }) => hasBrowser() && !!active && ['terminal', 'file', 'agent'].includes(active.kind),
  newSimulator: ({ simulatorEnabled }) => simulatorEnabled,
}
const unavailable = (model: OpeningModel, action: Action) =>
  (model.who?.kind === 'device' && localOnly(action)) || available[action]?.(model) === false
const editing = ({ usage }: OpeningModel, e: KeyboardEvent, action: Action, pressed: string) => {
  const target = e.target instanceof Element ? e.target : null
  if (target?.closest('[data-screen-pane]') || isShowing('[role="dialog"]:not(aside[data-region])')) return true
  if (
    target?.closest('.xterm') &&
    usage.settings.terminalShortcutPolicy === 'terminal-first' &&
    !['prevTerminal', 'nextTerminal', 'equalize'].includes(action)
  )
    return true
  if (
    !navigator.platform.startsWith('Mac') &&
    ['Control+KeyP', 'Control+KeyB', 'Control+KeyL'].includes(pressed) &&
    (target?.closest('.xterm') || (usage.settings.editorKeybindings === 'vim' && target?.closest('.cm-editor')))
  )
    return true

  return false
}
