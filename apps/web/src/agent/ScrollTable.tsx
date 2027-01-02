import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'

/** Hiding less than the padding of a cell cuts off no text. */
const CELL_PADDING = 16

/** A table in an answer. Says that it scrolls sideways while some of its columns are out of view. */
export function ScrollTable({ children }: { children?: ReactNode }) {
  const { t } = useI18n()
  const box = useRef<HTMLDivElement>(null)
  const table = useRef<HTMLTableElement>(null)
  const [overflow, setOverflow] = useState(false)
  useEffect(() => {
    const outer = box.current
    if (!outer || !table.current || typeof ResizeObserver === 'undefined') return
    const measure = () => setOverflow(outer.scrollWidth > outer.clientWidth + CELL_PADDING)
    const observer = new ResizeObserver(measure)
    observer.observe(outer)
    // The table widens as an answer arrives while its box keeps the same width.
    observer.observe(table.current)
    measure()
    return () => observer.disconnect()
  }, [])
  return (
    <>
      {overflow && <div className="ui-hint md-table-hint">{t('agent.tableScroll')}</div>}
      <div ref={box} data-scroll-x className="md-table">
        <table ref={table}>{children}</table>
      </div>
    </>
  )
}
