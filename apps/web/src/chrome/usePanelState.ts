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
  /** With nothing to show, the right panel takes no space. The saved choice stays for when there is. */
  hasRight = !!selected,
) {
  const { settings } = usePitterSettings()
  const [saved, setCollapsed] = useState(read)
  const collapsed = {
    left: saved.left ?? false,
    right: !hasRight || (saved.right ?? !settings.rightSidebarOpenByDefault),
  }
  const [history, setHistory] = useState(false)
  const [preferred, remember] = useKept<Tool>(owner, selected, 'tool', 'files')
  const rightTab = history ? 'history' : preferred
  function pick(tool: Tool) {
    setHistory(tool === 'history')
    if (tool !== 'history') remember(tool)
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
