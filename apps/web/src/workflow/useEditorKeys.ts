import { useEffect } from 'react'
import type { Selection } from './Canvas.js'

export function useEditorKeys(
  disabled: boolean,
  selection: Selection,
  close: () => void,
  removeNode: (id: string) => void,
  removeEdge: (id: string) => void,
) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (disabled) return
      const typing = (e.target as HTMLElement | null)?.closest?.('input, textarea, select')
      if (e.key === 'Escape') close()
      else if ((e.key === 'Delete' || e.key === 'Backspace') && !typing && selection) {
        if ('node' in selection) removeNode(selection.node)
        else removeEdge(selection.edge)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
}
