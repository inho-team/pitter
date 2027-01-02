import { cancelExit, dismissAfterExit } from '../../theme/exit.js'
import { useCallback, useEffect, useRef, useState } from 'react'
import { type WorktreeRef } from '../../api/store.js'
import { useKeyboardInset } from '../../theme/keyboard-inset.js'
import { workspaceKey } from '../panel-routing.js'
import { usePanelLayout } from '../panel-layout.js'
import { usePanelWidths } from '../panel-widths.js'
import { PanelGrip } from '../PanelGrip.js'
import { type DialogsModel } from './useDialogs.js'

export function usePanels(model: DialogsModel) {
  const { store, t, collapsed, fold, hasRight } = model

  const inset = useKeyboardInset()
  const layout = usePanelLayout()
  const panels = usePanelWidths(collapsed)
  const docked = (side: 'left' | 'right') => layout[side] === 'docked' && !collapsed[side]
  const grip = (side: 'left' | 'right') =>
    docked(side) && (
      <PanelGrip
        side={side}
        label={t(side === 'left' ? 'panel.resizeLeft' : 'panel.resizeRight')}
        width={panels.widths[side]}
        max={panels.max[side]}
        onResize={(w) => panels.resize(side, w)}
      />
    )
  /** 열린 서랍. 폭이 넓어져 패널이 고정되면 닫아, 다시 좁아져도 저절로 열리지 않는다. */
  const [drawer, setDrawer] = useState<'left' | 'right'>()
  const closeDrawer = useCallback(() => setDrawer(undefined), [])
  if (drawer && (layout[drawer] === 'docked' || (drawer === 'right' && !hasRight))) setDrawer(undefined)

  const caller = useRef<HTMLElement | null>(null)
  const panelFor = (side: 'left' | 'right') => document.querySelector<HTMLElement>(`aside[data-region="${side}"]`)
  const showPanel = (side: 'left' | 'right') => {
    cancelExit(panelFor(side))
    if (layout[side] === 'drawer') {
      caller.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      setDrawer(side)
    } else {
      fold(side, false)
      closeDrawer()
    }
  }
  const hidePanel = (side: 'left' | 'right') => {
    dismissAfterExit(panelFor(side), () => finishHide(side))
  }
  const finishHide = (side: 'left' | 'right') => {
    if (layout[side] === 'drawer') closeDrawer()
    else fold(side, true)
    const opener = layout[side] === 'drawer' ? caller.current : null
    requestAnimationFrame(() => {
      if (opener?.isConnected && opener !== document.body) opener.focus()
      else document.querySelector<HTMLButtonElement>(`[data-opener="${side}"]`)?.focus()
    })
  }
  const selectTarget = useCallback(
    (at?: WorktreeRef) => {
      if (at && store.hasWorktree(at) && workspaceKey(at) !== workspaceKey(store.get().selectedWorktree))
        store.selectWorktree(at)
    },
    [store],
  )
  useEffect(() => store.start(), [store])

  return { ...model, inset, layout, panels, docked, grip, drawer, closeDrawer, showPanel, hidePanel, selectTarget }
}
export type PanelsModel = ReturnType<typeof usePanels>
