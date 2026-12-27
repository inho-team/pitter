import { useVirtualizer } from '@tanstack/react-virtual'
import { useRef, useState } from 'react'
import { useI18n } from '../i18n/index.js'
import type { PreviewProps } from './types.js'
import { useOffice } from './office.js'
import { sheets, type Sheet } from './sheets.js'

export default function SheetPreview(props: PreviewProps) {
  const { t } = useI18n()
  const book = useOffice(props, sheets)
  const [index, set] = useState(0)
  if (!book) return <p>{t('preview.loading')}</p>
  return (
    <>
      <nav>
        {book.map((s, i) => (
          <button key={i} aria-pressed={index === i} onClick={() => set(i)}>
            {s.name}
          </button>
        ))}
      </nav>
      {book[index]?.partial && <small>{t('preview.partial')}</small>}
      <Grid key={index} sheet={book[index]!} />
    </>
  )
}

function Grid({ sheet }: { sheet: Sheet }) {
  const ref = useRef<HTMLDivElement>(null)
  // oxlint-disable-next-line react/incompatible-library
  const rows = useVirtualizer({
    count: sheet.rows.length,
    getScrollElement: () => ref.current,
    estimateSize: () => 26,
    overscan: 4,
  })
  return (
    <div
      ref={ref}
      className="preview-sheet"
      role="table"
      tabIndex={0}
      aria-label={sheet.name}
      aria-rowcount={sheet.rows.length}
    >
      <div style={{ height: rows.getTotalSize(), width: 154 * sheet.columns }}>
        {rows.getVirtualItems().map(({ index, start }) => (
          <div key={index} role="row" aria-rowindex={index + 1} style={{ transform: 'translateY(' + start + 'px)' }}>
            {Array.from({ length: sheet.columns }, (_, i) => (
              <span key={i} role="cell" title={sheet.rows[index]?.[i]}>
                {sheet.rows[index]?.[i]}
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}
