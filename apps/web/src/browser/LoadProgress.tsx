// Historical Orca (MIT) loading indicator attribution is in packages/core-runtime/PORTS.md.
import { useEffect, useRef } from 'react'

export function LoadProgress({ loading, failed }: { loading: boolean; failed: boolean }) {
  const line = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = line.current
    if (!el) return
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (loading && !failed) {
      el.style.transition = 'none'
      el.style.opacity = '1'
      el.style.transform = 'scaleX(.06)'
      const id = requestAnimationFrame(() => {
        el.style.transition = reduced ? 'none' : 'transform 12s cubic-bezier(.08,.78,.19,.98)'
        el.style.transform = 'scaleX(.94)'
      })
      return () => cancelAnimationFrame(id)
    }
    if (!el.style.opacity) return
    el.style.transition =
      reduced || failed ? 'none' : 'transform var(--dur-fast) ease-out,opacity var(--dur-normal) var(--dur-fast)'
    el.style.transform = 'scaleX(1)'
    el.style.opacity = '0'
  }, [loading, failed])
  return (
    <div aria-hidden="true" className="browser-progress">
      <div ref={line} />
    </div>
  )
}
