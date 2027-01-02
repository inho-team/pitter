import { PlusIcon } from '../../theme/icons.js'
import { PanelButton } from '../Header.js'
import { isShown } from '../tab-groups.js'
import { type OverviewModel } from './useOverview.js'

export function useHeader(model: OverviewModel) {
  const {
    store,
    t,
    tabs,
    activeTabId,
    groups,
    view,
    overview,
    setOverview,
    active,
    showMenu,
    docked,
    showPanel,
    hasRight,
  } = model
  /** 접힌 패널을 여는 단추. 그 쪽 끝에 닿는 탭 줄에만 둔다. */
  const panelOpener = (side: 'left' | 'right', atEnd: boolean) =>
    atEnd &&
    !docked(side) &&
    (side === 'left' || hasRight) && (
      <PanelButton
        side={side}
        label={t(side === 'left' ? 'panel.openLeft' : 'panel.openRight')}
        onClick={() => showPanel(side)}
      />
    )
  const talking = overview && view === 'room'
  const feed = overview || !active
  /** The focused channel tab, marked in the left list. */
  const activeRoom = !feed && active.kind === 'room' ? active : undefined
  const shownTabs = feed ? [] : tabs.filter((tab) => isShown(groups, activeTabId, tab.id))
  /** The last channel viewed, to go back to when no channel is on screen. */
  const lastRoom = shownTabs.some((tab) => tab.kind === 'room')
    ? undefined
    : store.recentTabs().find((tab) => tab.kind === 'room')
  /** Both ends of the title bar on the first screen, which has no tab row. */
  const headEnds = {
    start: panelOpener('left', true),
    end: (
      <>
        {tabs.length > 0 && (
          <button onClick={() => setOverview(false)}>{t('room.tabs', { count: tabs.length })}</button>
        )}
        <button data-new-tab title={t('tabs.new')} aria-label={t('tabs.newLabel')} onClick={showMenu}>
          <PlusIcon size={17} />
        </button>
        {panelOpener('right', true)}
      </>
    ),
  }

  return { ...model, panelOpener, talking, feed, activeRoom, shownTabs, lastRoom, headEnds }
}
export type HeaderModel = ReturnType<typeof useHeader>
