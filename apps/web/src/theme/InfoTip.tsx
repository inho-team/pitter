import { Info } from 'lucide-react'
import './info-tip.css'

/** A detail most people do not need. It opens on hover, keyboard focus or a tap. */
export function InfoTip({ text }: { text: string }) {
  return (
    <span className="info-tip" tabIndex={0} role="note" aria-label={text} data-tip={text}>
      <Info size={14} aria-hidden="true" />
    </span>
  )
}
