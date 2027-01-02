import { useLaunchSpace } from './useLaunchSpace.js'
import { useCallback, useEffect, useMemo } from 'react'
import type { AgentSummary } from '@pitter/protocol'
import { shownPane, worktreeOptions, type ViewName, type WorktreeRef } from '../../api/store.js'
import { browserErrorText } from '../../browser/AddressBar.js'
import { tabTarget, workspaceKey } from '../panel-routing.js'
import { isShowing } from '../../theme/exit.js'
import { VIEWS } from '../../views/view-look.js'
import { worktreeTitle } from './shared.js'
import { type PanelsModel } from './usePanels.js'

export function useOpening(model: PanelsModel) {
  const {
    store,
    t,
    hosts,
    trees,
    setView,
    setOverview,
    setFilter,
    usage,
    openSettings,
    setMenuOpen,
    openMove,
    showMenu,
    leaveOverview,
    closeDrawer,
  } = model
  const launch = useLaunchSpace(store, model.advanced)
  /** 패널에서 탭을 여는 동작. 서랍이면 가운데가 보이게 닫는다(이미 보던 탭을 다시 골라도). */
  const opening =
    <A extends unknown[]>(open: (...args: A) => void) =>
    (...args: A) => {
      open(...args)
      closeDrawer()
    }

  const activateTab = useCallback(
    (id: string) => {
      const at = tabTarget(store.get(), id)
      if (at && store.hasWorktree(at) && workspaceKey(at) !== workspaceKey(store.get().selectedWorktree))
        store.selectWorktree(at)
      store.activate(id)
    },
    [store],
  )

  /** 공유 워크트리를 골라 그 스레드 목록이나 채팅을 보인다. */
  const chooseChannel = (at: WorktreeRef, a?: AgentSummary) => {
    if (a) store.selectWorktree({ hostId: at.hostId, worktreeId: at.worktreeId })
    else launch.chooseLaunchSpace(at)
    setView('threads')
    setOverview(!a)
    if (a) store.attachAgent(a.hostId, a.sessionId)
    setFilter('')
    closeDrawer()
  }

  /** Open the location picker if the user has not chosen a launch target. */
  const newTerminal = () => {
    if (!model.advanced) return openSettings('general')
    const ref = launch.launchTarget()
    if (!ref) return showMenu()
    setMenuOpen(false)
    void store.openTerminal(ref, worktreeTitle(store, ref)).catch(store.notify)
  }

  const newBrowser = () => {
    setMenuOpen(false)
    void store.openBrowser().catch((e: unknown) => store.notify(new Error(browserErrorText(e, t))))
  }

  // 데스크톱 앱 메뉴 명령. ⌘W는 활성 탭을 닫고, 탭이 없으면 창을 닫는다(앱은 트레이에 남음).
  useEffect(() =>
    window.pitter?.onCommand?.((cmd) => {
      if (cmd === 'new-terminal') return newTerminal()
      if (cmd === 'new-browser') return newBrowser()
      if (cmd === 'reopen-tab')
        return void store.reopenBrowser().catch((e: unknown) => store.notify(new Error(browserErrorText(e, t))))
      if (cmd === 'settings') return openSettings()
      if (cmd === 'quick-move') return openMove()
      // 좁은 화면에서도 쓰므로 main.tsx가 맡는다.
      if (cmd !== 'close-tab') return
      if (leaveOverview()) return
      const active = store.get().activeTabId
      const tab = store.get().tabs.find((x) => x.id === active)
      // 나눈 터미널은 지금 칸부터 닫는다.
      const pane = tab?.kind === 'terminal' && tab.panes.length > 1 ? shownPane(tab) : undefined
      if (pane) store.leavePane(tab!.id, pane)
      else if (active) store.requestClose(active)
      else window.close()
    }),
  )

  const launchShortcut = async (requested?: string) => {
    if (!model.advanced) return openSettings('general')
    const ref = launch.launchTarget()
    if (!ref) return showMenu()
    const choices = await store.client.settings.launch(ref.hostId)
    const state = store.get()
    if (launch.launchTarget() !== ref || isShowing('[role="dialog"]:not(aside[data-region])')) return
    const agent = requested ?? choices.defaultAgent
    if (!agent || agent === 'blank') return showMenu()
    const row = choices.agents.find((a) => a.id === agent)
    if (!row?.enabled || !state.agentsAvailable[ref.hostId]?.includes(agent))
      return store.notify(new Error(t('settings.agentKeyUnavailable', { name: row?.name ?? agent })))
    setMenuOpen(false)
    await store.launchAgent(ref, agent, usage.settings)
  }
  const spaces = useMemo(
    () =>
      worktreeOptions(hosts, trees).map(({ hostId, worktreeId, host, repo, w }) => ({
        hostId,
        worktreeId,
        primary: w.isMain || !repo.worktrees.some((tree) => tree.isMain),
        name: repo.name === w.displayName ? repo.name : repo.name + ' / ' + w.displayName,
        host: host.name,
        location: `${repo.name} · ${w.displayName}`,
        label: `${host.name} · ${repo.name} · ${w.displayName}`,
      })),
    [hosts, trees],
  )
  /** 작업 화면을 탭으로 연다. 같은 화면이 열려 있으면 그 탭으로 간다. */
  const openView = opening((view: ViewName) => {
    setMenuOpen(false)
    store.openView(view, t(VIEWS[view].title))
  })

  return {
    ...model,
    ...launch,
    opening,
    activateTab,
    chooseChannel,
    newTerminal,
    newBrowser,
    launchShortcut,
    spaces,
    openView,
  }
}
export type OpeningModel = ReturnType<typeof useOpening>
