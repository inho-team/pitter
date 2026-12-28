import { usePitterSettings } from '../settings/SettingsProvider.js'
import { useState } from 'react'
import type { WorktreeRef } from '../api/store.js'
import { useKept } from '../git/kept.js'
import type { Side } from './panel-widths.js'
import type { Tool } from './panel-routing.js'

const key = 'pitter.panels.v1'
function read(): Partial<Record<Side, boolean>> {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? '{}') as Record<Side, unknown>
    return { left: value.left === true, ...(typeof value.right === 'boolean' ? { right: value.right } : {}) }
  } catch {
    return {}
  }
}

export function usePanelState(
  owner: object,
  selected: WorktreeRef | undefined,
  ticketsOnly = !selected,
  /** Without advanced mode the right panel only holds tickets, so it stays closed until the person opens it. */
  advanced = true,
) {
  const { settings } = usePitterSettings()
  const [saved, setCollapsed] = useState(read)
  const collapsed = {
    left: saved.left ?? false,
    right: saved.right ?? !(advanced && settings.rightSidebarOpenByDefault),
  }
  const [global, setGlobal] = useState<'tickets' | 'history'>()
  const [preferred, remember] = useKept<Tool>(owner, selected, 'tool', selected ? 'files' : 'tickets')
  const rightTab = ticketsOnly ? 'tickets' : (global ?? preferred)
  function pick(tool: Tool) {
    if (ticketsOnly) return
    if (tool === 'tickets' || tool === 'history') return setGlobal(tool)
    setGlobal(undefined)
    remember(tool)
  }
  function fold(side: Side, value: boolean) {
    const next = { ...saved, [side]: value }
    setCollapsed(next)
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {
      /* Works in the current window even when saving is blocked. */
    }
  }
  return { rightTab, pick, collapsed, fold }
}
